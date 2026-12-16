import { expect, test } from "@playwright/test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { E2E_DIR, RELEASE_DIR, launchExtension, openSidePanel, sendMessage, startFixtureServer } from "./helpers.js";
import type { DiscoveryBundle } from "../src/shared/types.js";

const schema = JSON.parse(readFileSync(resolve(process.cwd(), "src/contract/purqiek-discovery-1.schema.json"), "utf8")) as object;

function expectValidBundle(bundle: unknown): void {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  const ok = validate(bundle);
  expect(validate.errors ?? []).toEqual([]);
  expect(ok).toBe(true);
}

test("release build loads in Chromium with zero host permissions and makes no network requests", async () => {
  const { context, extensionId } = await launchExtension(RELEASE_DIR);
  try {
    const manifest = JSON.parse(readFileSync(resolve(RELEASE_DIR, "manifest.json"), "utf8")) as { host_permissions?: string[] };
    expect(manifest.host_permissions ?? []).toEqual([]);

    const requests: string[] = [];
    context.on("request", (request) => {
      if (/^https?:\/\//.test(request.url())) requests.push(request.url());
    });

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator("h1")).toContainText("Purqiek");
    await expect(popup.locator("#status")).toContainText("Ready");

    const panel = await openSidePanel(context, extensionId);
    await expect(panel.getByText("Nothing collected yet.")).toBeVisible();

    const scan = await sendMessage<{ ok: boolean; error?: string }>(panel, { type: "scan" });
    expect(scan.ok).toBe(false);
    expect(scan.error).toContain("cannot be scanned");

    await popup.waitForTimeout(800);
    expect(requests).toEqual([]);
  } finally {
    await context.close();
  }
});

test("scan, collect, dedupe, export, survive worker and browser restart", async () => {
  const server = await startFixtureServer(4180);
  const remote = await startFixtureServer(4181);
  const profile = mkdtempSync(join(tmpdir(), "purqiek-profile-"));
  const downloads = mkdtempSync(join(tmpdir(), "purqiek-downloads-"));
  let launched = await launchExtension(E2E_DIR, profile);
  try {
    let { context, extensionId } = launched;
    let driver = await openSidePanel(context, extensionId);
    const page = await context.newPage();
    await page.goto(server.origin);
    await page.bringToFront();

    const scanStart = performance.now();
    const scan = await sendMessage<{ ok: boolean; data?: Record<string, unknown>; error?: string }>(driver, { type: "scan" });
    const scanMs = Math.round(performance.now() - scanStart);
    if (!scan.ok) throw new Error(scan.error);
    console.log("phase: scanned", JSON.stringify(scan.data));
    expect(scan.data).toMatchObject({ resources: 7, candidates: 10, fetched: 1, addedEvents: 10, storedEvents: 10, conflicts: 0 });

    await expect(driver.getByText(/7 resources across 1 pages/)).toBeVisible();
    const table = driver.locator("table");
    await expect(table).toContainText("Fixture ICS feed");
    await expect(table).toContainText("SENSITIVE_URL_NOT_FETCHED");
    await expect(table).toContainText("CROSS_ORIGIN_NOT_FETCHED");
    await expect(table).toContainText("parsed");
    await expect(table).toContainText("not-read");

    expect(server.requests.filter((request) => request.startsWith("/site-feed.ics"))).toEqual(["/site-feed.ics"]);
    expect(server.requests.some((request) => request.includes("token"))).toBe(false);
    expect(remote.requests).toEqual([]);

    await driver.getByRole("tab", { name: "Events" }).click();
    await expect(driver.getByText(/10 event candidates/)).toBeVisible();
    await expect(driver.locator("table")).toContainText("Embedded fixture all-day");
    await expect(driver.locator("table")).toContainText("Fixture feed event one");
    await expect(driver.locator("table")).toContainText("JSON-LD fixture event");

    const cdp = await context.newCDPSession(driver);
    await cdp.send("ServiceWorker.enable");
    await cdp.send("ServiceWorker.stopAllWorkers");
    await cdp.detach();
    const afterWorkerRestart = await sendMessage<{ ok: boolean; data?: { resources: number; events: number; originals: number } }>(driver, {
      type: "get-collection",
    });
    expect(afterWorkerRestart.data).toMatchObject({ resources: 7, events: 10, originals: 2 });
    console.log("phase: worker restart persisted");

    await driver.getByRole("tab", { name: "Exports" }).click();
    await expect(driver.getByRole("heading", { name: "Discovery Bundle" })).toBeVisible();
    await expect(driver.getByText(/2 excluded with reasons/)).toBeVisible();

    const bundlePath = join(downloads, "bundle.json");
    const defaultBundle = await sendMessage<{ ok: boolean; data: { base64: string } }>(driver, { type: "export-bundle" });
    expect(defaultBundle.ok).toBe(true);
    expect(JSON.parse(Buffer.from(defaultBundle.data.base64, "base64").toString("utf8")).originals).toEqual([]);
    const include = driver.getByRole("checkbox", { name: /Include unredacted current captures/ });
    await expect(include).not.toBeChecked();
    await include.check();
    const bundleStart = performance.now();
    const [bundleDownload] = await Promise.all([
      driver.waitForEvent("download"),
      driver.getByRole("button", { name: "Download bundle JSON" }).click(),
    ]);
    await bundleDownload.saveAs(bundlePath);
    const bundleMs = Math.round(performance.now() - bundleStart);
    mkdirSync(resolve(process.cwd(), "test-results/joint"), { recursive: true });
    copyFileSync(bundlePath, resolve(process.cwd(), "test-results/joint/purqiek-bundle.json"));
    const bundle = JSON.parse(readFileSync(bundlePath, "utf8")) as DiscoveryBundle;
    expectValidBundle(bundle);
    expect(bundle.schema).toBe("purqiek-discovery/1");
    expect(bundle.resources).toHaveLength(7);
    expect(bundle.eventCandidates).toHaveLength(10);
    expect(bundle.originals).toHaveLength(2);
    const uids = bundle.eventCandidates.map((candidate) => candidate.uid);
    expect(uids).toEqual(expect.arrayContaining(["site-feed-1", "site-feed-2", "site-feed-3", "site-feed-4", "e2e-embedded-1", "e2e-micro-1", "e2e-h-event-1"]));
    expect(JSON.stringify(bundle)).not.toContain("SECRET123");
    expect(bundle.warnings.some((warning) => warning.code === "SENSITIVE_URL_REDACTED")).toBe(true);
    expect(bundle.resources.some((resource) => resource.sourceUrl?.includes("token=redacted"))).toBe(true);
    console.log("phase: bundle downloaded");

    const icsPath = join(downloads, "events.ics");
    const [icsDownload] = await Promise.all([
      driver.waitForEvent("download"),
      driver.getByRole("button", { name: "Download events ICS" }).click(),
    ]);
    await icsDownload.saveAs(icsPath);
    copyFileSync(icsPath, resolve(process.cwd(), "test-results/joint/purqiek-events.ics"));
    const ics = readFileSync(icsPath, "utf8");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(8);
    expect(ics).toContain("DTSTART;VALUE=DATE:20260921");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261224");
    expect(ics).toContain("DTSTART:20260912T183000Z");
    expect(ics).toContain("STATUS:CANCELLED");
    expect(ics).toContain("DTSTART;TZID=Custom/Office:20260923T090000");
    expect(ics).not.toContain("SECRET123");
    console.log("phase: ics downloaded");

    const feedsPath = join(downloads, "feeds.txt");
    const [feedsDownload] = await Promise.all([
      driver.waitForEvent("download"),
      driver.getByRole("button", { name: "Download feed list" }).click(),
    ]);
    await feedsDownload.saveAs(feedsPath);
    copyFileSync(feedsPath, resolve(process.cwd(), "test-results/joint/purqiek-feeds.txt"));
    const feeds = readFileSync(feedsPath, "utf8");
    expect(feeds).toContain("http://127.0.0.1:4180/site-feed.ics?token=redacted");
    expect(feeds).toContain("http://127.0.0.1:4181/other-feed.ics");
    expect(feeds).not.toContain("SECRET123");
    console.log("phase: feeds downloaded");

    await context.close();
    launched = await launchExtension(E2E_DIR, profile);
    ({ context, extensionId } = launched);
    driver = await openSidePanel(context, extensionId);
    const afterRestart = await sendMessage<{ ok: boolean; data?: { resources: number; events: number; originals: number } }>(driver, {
      type: "get-collection",
    });
    expect(afterRestart.data).toMatchObject({ resources: 7, events: 10, originals: 2 });
    await expect(driver.locator("table")).toContainText("Fixture ICS feed");

    writeFileSync(
      resolve(process.cwd(), "test-results/performance-raw.json"),
      `${JSON.stringify({
        measuredAt: new Date().toISOString(),
        userAgent: await driver.evaluate(() => navigator.userAgent),
        fixture: { resources: 7, candidates: 10, fetchedFiles: 1, originals: 2 },
        scanMs,
        bundleExportMs: bundleMs,
        bundleBytes: readFileSync(bundlePath).length,
        icsBytes: readFileSync(icsPath).length,
        feedsBytes: readFileSync(feedsPath).length,
      }, null, 2)}\n`,
    );

    const cleared = await sendMessage<{ ok: boolean; data?: { resources: number; events: number; originals: number } }>(driver, { type: "clear" });
    expect(cleared.data).toMatchObject({ resources: 0, events: 0, originals: 0 });
  } finally {
    await launched.context.close().catch(() => undefined);
    await server.close();
    await remote.close();
  }
});
