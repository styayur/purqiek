import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { E2E_DIR, launchExtension, openSidePanel, sendMessage } from "./helpers.js";
import type { DiscoveryBundle } from "../src/shared/types.js";

const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const listen = (server: Server) => new Promise<number>((done) => server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture server unavailable");
  done(address.port);
}));

test("cross-origin links stay unread until granted and a complex recurrence flows through the bundle", async () => {
  const complex = readFileSync(resolve(process.cwd(), "fixtures/ics/rc2-complex.ics"));
  const plain = readFileSync(resolve(process.cwd(), "fixtures/ics/rc2-plain.ics"));

  let requests = 0;
  const crossServer = createServer((req, res) => {
    requests++;
    if (req.url === "/rc2-plain.ics") res.writeHead(200, { "content-type": "text/calendar" }).end(plain);
    else res.writeHead(404).end();
  });
  const crossPort = await listen(crossServer);
  const pageServer = createServer((req, res) => {
    if (req.url === "/") {
      res.writeHead(200, { "content-type": "text/html" }).end(
        `<a href="/rc2-complex.ics">RC2 series</a><a href="http://127.0.0.1:${crossPort}/rc2-plain.ics">Cross origin capture</a>`,
      );
    } else if (req.url === "/rc2-complex.ics") {
      res.writeHead(200, { "content-type": "text/calendar" }).end(complex);
    } else res.writeHead(404).end();
  });
  const pagePort = await listen(pageServer);

  const bundleOf = async (driver: import("@playwright/test").Page, includeOriginals: boolean) => {
    const message = await sendMessage<{ ok: boolean; data?: { base64: string }; error?: string }>(driver, {
      type: "export-bundle", ...(includeOriginals ? { includeOriginals } : {}),
    });
    if (!message.ok) throw new Error(message.error);
    return JSON.parse(Buffer.from(message.data!.base64, "base64").toString("utf8")) as DiscoveryBundle;
  };

  const launched = await launchExtension(E2E_DIR);
  try {
    const { context, extensionId } = launched;
    const driver = await openSidePanel(context, extensionId);
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${pagePort}/`);
    await page.bringToFront();

    const scan = await sendMessage<{ ok: boolean; data?: { fetched: number; resources: number; candidates: number }; error?: string }>(driver, { type: "scan" });
    if (!scan.ok) throw new Error(scan.error);
    expect(scan.data).toMatchObject({ fetched: 1, resources: 2 });

    await driver.setViewportSize({ width: 360, height: 720 });
    await driver.locator("#tab-events").click();
    await driver.getByRole("searchbox").fill("monthly monday");
    await expect(driver.locator("tbody tr")).toHaveCount(1);
    await expect(driver.locator("tbody")).toContainText("Monthly Monday");
    expect(await driver.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await driver.getByLabel("Conflicts only").check();
    await expect(driver.getByText("No matching events")).toBeVisible();

    const discovered = await bundleOf(driver, false);
    expect(discovered.resources).toHaveLength(2);
    const cross = discovered.resources.find((resource) => resource.sourceUrl?.includes(`127.0.0.1:${crossPort}`));
    expect(cross).toBeTruthy();
    expect(cross!.contentAccess).toBe("not-read");
    expect(cross!.diagnosticCodes).toContain("CROSS_ORIGIN_NOT_FETCHED");

    const fetched = await sendMessage<{ ok: boolean; data?: { fetched: boolean; sha256?: string; size?: number }; error?: string }>(driver, {
      type: "fetch-resource", resourceId: cross!.id,
    });
    expect(fetched.ok).toBe(false);
    expect(requests).toBe(0);

    const grant = await sendMessage<{ ok: boolean; data?: { granted: boolean }; error?: string }>(driver, {
      type: "grant-origin", pattern: `http://127.0.0.1:${crossPort}/*`,
    });
    if (!grant.ok) throw new Error(grant.error);
    expect(grant.data).toEqual({ granted: true });

    const permitted = await sendMessage<{ ok: boolean; data?: { fetched: boolean; sha256?: string; size?: number }; error?: string }>(driver, {
      type: "fetch-resource", resourceId: cross!.id,
    });
    if (!permitted.ok) throw new Error(permitted.error);
    expect(permitted.data).toMatchObject({ fetched: true, sha256: digest(plain), size: plain.length });

    expect(requests).toBe(1);
    await driver.locator("#tab-resources").click();
    await driver.getByRole("button", { name: "Revoke access to http://127.0.0.1:" + crossPort }).click();
    await expect(driver.getByText(/Origin access revoked|Local grant removed/)).toBeVisible();
    const denied = await sendMessage<{ ok: boolean }>(driver, {type: "fetch-resource", resourceId: cross!.id});
    expect(denied.ok).toBe(false);
    expect(requests).toBe(1);
    const captured = await bundleOf(driver, true);
    expect(captured.resources).toHaveLength(2);
    expect(captured.eventCandidates.filter((candidate) => candidate.start)).toHaveLength(2);
    expect(captured.originals).toHaveLength(2);
    expect(captured.originals.map((original) => original.sha256).sort()).toEqual([digest(complex), digest(plain)].sort());
    expect(captured.originals.every((original) => original.captureKind === "http-response")).toBe(true);
    const rules = captured.eventCandidates
      .filter((candidate) => candidate.start)
      .map((candidate) => {
        const props = candidate.fields?.icalProperties;
        const lines: string[] = Array.isArray(props) ? props : props ? [props] : [];
        return lines.find((line) => line.startsWith("RRULE:"));
      });
    expect(rules).toEqual(expect.arrayContaining(["RRULE:FREQ=MONTHLY;BYDAY=MO;COUNT=3", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=MO;COUNT=4"]));

    mkdirSync(resolve(process.cwd(), "test-results/joint"), { recursive: true });
    writeFileSync(resolve(process.cwd(), "test-results/joint/rc2-bundle.json"), JSON.stringify(captured, null, 2) + "\n");
  } finally {
    await launched.context.close().catch(() => undefined);
    await new Promise<void>((done) => pageServer.close(() => done()));
    await new Promise<void>((done) => crossServer.close(() => done()));
  }
});