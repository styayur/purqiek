import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import type { DiscoveryBundle } from "../src/shared/types.js";
import type { ExtensionResponse, FilePayload } from "../src/shared/messages.js";
import { E2E_DIR, RELEASE_DIR, SITE_DIR, launchExtension, openSidePanel, sendMessage } from "./helpers.js";

const feed = readFileSync(join(SITE_DIR, "site-feed.ics"));
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const revised = Buffer.from(feed.toString("utf8").replace("Fixture feed event one", "Updated event one"));

test("release worker migrates a populated v1 database, verifies original bytes and rejects an altered capture", async () => {
  const { context, extensionId } = await launchExtension(RELEASE_DIR);
  try {
    const setup = await context.newPage();
    await setup.goto("chrome-extension://" + extensionId + "/manifest.json");
    await setup.evaluate(async ({ data, size, sha256 }) => {
      const id = "res_00000001";
      const now = "2026-01-01T00:00:00.000Z";
      const pageUrl = "https://example.org/?sessionid=legacy-secret";
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("purqiek", 1);
        open.onupgradeneeded = () => {
          const db = open.result;
          const resources = db.createObjectStore("resources", { keyPath: "identityKey" });
          const events = db.createObjectStore("events", { keyPath: "identityKey" });
          const originals = db.createObjectStore("originals", { keyPath: "resourceId" });
          const meta = db.createObjectStore("meta", { keyPath: "key" });
          meta.add({ key: "lastScan", value: { pageUrl } });
          resources.add({
            id, identityKey: "url|https://example.org/feed.ics", pageUrl, sources: [pageUrl],
            sourceUrl: "https://example.org/feed.ics", resourceType: "calendar-file", detectionMethod: "link",
            sourceKind: "url", contentAccess: "parsed", coverageId: "cov_00000001", fetchedAt: now,
            coverageRecord: { id: "cov_00000001", resourceId: id, scope: "unknown", basis: "legacy" },
            firstSeen: now, lastSeen: now, sha256, size,
          });
          events.add({
            identityKey: "uid|site-feed-1", id: "evt_00000001", resourceId: id, uid: "site-feed-1",
            evidenceId: "evd_00000001", conflict: false, timeSemantics: "utc", firstSeen: now, lastSeen: now,
            start: { kind: "date-time", value: "2026-09-20T16:00:00Z" }, sources: [pageUrl],
            status: "confirmed", detector: { name: "purqiek", version: "0.1.0" }, warnings: [],
            evidenceItem: { id: "evd_00000001", resourceId: id, candidateId: "evt_00000001", pageUrl, sourceKind: "link" },
          });
          originals.add({ id: "org_00000001", resourceId: id, encoding: "base64", data, size, sha256, contentType: "text/calendar" });
        };
        open.onsuccess = () => { open.result.close(); resolve(); };
        open.onerror = () => reject(open.error);
      });
    }, { data: feed.toString("base64"), size: feed.length, sha256: digest(feed) });
    const panel = await openSidePanel(context, extensionId);
    await expect(panel.getByRole("button", { name: /Download HTTP response/ })).toBeVisible();
    const summary = await sendMessage(panel, { type: "get-collection" });
    expect(summary).toMatchObject({ ok: true, data: { resources: 1, events: 1, originals: 1 } });
    expect(JSON.stringify(summary)).not.toContain("legacy-secret");
    const request = { type: "export-bundle", includeOriginals: true };
    const exported = await sendMessage<ExtensionResponse<FilePayload>>(panel, request);
    if (!exported.ok) throw new Error(exported.error);
    const text = Buffer.from(exported.data.base64, "base64").toString("utf8");
    expect(text).not.toContain("legacy-secret");
    const bundle = JSON.parse(text) as DiscoveryBundle;
    const resource = bundle.resources[0]!;
    expect(bundle.originals[0]).toMatchObject({ sha256: digest(feed), data: feed.toString("base64"), resourceId: resource.id, captureKind: "http-response" });
    expect(bundle.evidence[0]).toMatchObject({ candidateId: bundle.eventCandidates[0]!.id, resourceId: resource.id });
    expect(bundle.coverage[0]).toMatchObject({ id: resource.coverageId, resourceId: resource.id });
    await panel.evaluate(async (id) => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("purqiek", 2);
      open.onsuccess = () => {
        const tx = open.result.transaction("bytes", "readwrite");
        tx.objectStore("bytes").put({ id, data: "YWJj" });
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    }), bundle.originals[0]!.id);
    expect(await sendMessage(panel, request)).toMatchObject({ ok: false, error: expect.stringContaining("Integrity") });
  } finally {
    await context.close();
  }
});

test("HTTP history, mutually exclusive scan and clear, quota rollback, restart and verified downloads", async () => {
  let current = feed;
  let block = true;
  let notify!: () => void;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { notify = resolve; });
  const held = new Promise<void>((resolve) => { release = resolve; });
  const server = createServer(async (request, response) => {
    if (request.url === "/site-feed.ics") {
      if (block) { notify(); await held; }
      response.writeHead(200, { "content-type": "text/calendar" }).end(current);
    } else {
      response.writeHead(200, { "content-type": "text/html" }).end(readFileSync(join(SITE_DIR, "index.html")));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture server unavailable");
  let extension = await launchExtension(E2E_DIR);
  try {
    let panel = await openSidePanel(extension.context, extension.extensionId);
    const page = await extension.context.newPage();
    await page.goto("http://127.0.0.1:" + address.port + "/?sessionid=page-secret#fragment");
    await page.bringToFront();
    const scan = () => sendMessage(panel, { type: "scan" });
    const counts = () => sendMessage(panel, { type: "get-collection" });
    const cdp = await extension.context.newCDPSession(panel);
    const origin = "chrome-extension://" + extension.extensionId;
    try {
      // Exercise the very first write, before Chromium reserves growth for this database.
      block = false;
      current = Buffer.from(feed.toString("utf8").replace("VERSION:2.0", "VERSION:2.0\r\nX-PAD:" + "x".repeat(256 * 1024)));
      await cdp.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 1 });
      expect(await cdp.send("Storage.getUsageAndQuota", { origin })).toMatchObject({ quota: 1, overrideActive: true });
      expect(await scan()).toMatchObject({ ok: false, error: expect.stringContaining("quota") });
      expect(await counts()).toMatchObject({ data: { originals: 0, events: 0, resources: 0 } });
    } finally {
      await cdp.send("Storage.overrideQuotaForOrigin", { origin });
      await cdp.detach();
      block = true;
      current = feed;
    }
    const pending = scan();
    await waiting;
    expect(await sendMessage(panel, { type: "clear" })).toMatchObject({ ok: false });
    expect(await scan()).toMatchObject({ ok: false });
    block = false;
    release();
    const first = await pending;
    expect(first).toMatchObject({ ok: true, data: { fetched: 1 } });
    expect(JSON.stringify(first)).not.toMatch(/page-secret|fragment/);
    expect(await counts()).toMatchObject({ data: { originals: 2, events: 10 } });
    current = revised;
    await extension.worker.evaluate(() => {
      // Also force a mid-transaction abort after resources and events are queued.
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
        if (this.name === "versions") {
          IDBObjectStore.prototype.put = put;
          this.transaction.abort();
          throw new DOMException("cancelled", "AbortError");
        }
        return put.apply(this, args);
      };
    });
    expect(await scan()).toMatchObject({ ok: false });
    expect(await counts()).toMatchObject({ data: { originals: 2, events: 10 } });
    expect(await scan()).toMatchObject({ ok: true, data: { conflicts: 1, addedEvents: 1 } });
    expect(await scan()).toMatchObject({ ok: true, data: { conflicts: 0, addedEvents: 0 } });
    expect(await counts()).toMatchObject({ data: { originals: 3, events: 11 } });
    await extension.context.close();
    extension = await launchExtension(E2E_DIR, extension.userDataDir);
    panel = await openSidePanel(extension.context, extension.extensionId);
    expect(await counts()).toMatchObject({ data: { originals: 3, events: 11 } });
    const buttons = panel.getByRole("button", { name: /Download HTTP response/ });
    await expect(buttons).toHaveCount(2);
    await expect(panel.getByRole("button", { name: /Download DOM text snapshot/ })).toHaveCount(1);
    const hashes: string[] = [];
    for (const button of await buttons.all()) {
      panel.once("dialog", async (dialog) => {
        expect(dialog.message()).toContain("credentials");
        await dialog.accept();
      });
      const [file] = await Promise.all([panel.waitForEvent("download"), button.click()]);
      hashes.push(digest(readFileSync(await file.path())));
    }
    expect(hashes.sort()).toEqual([digest(feed), digest(revised)].sort());
    const exported = await sendMessage<ExtensionResponse<FilePayload>>(panel, { type: "export-bundle", includeOriginals: true });
    if (!exported.ok) throw new Error(exported.error);
    const bundle = JSON.parse(Buffer.from(exported.data.base64, "base64").toString("utf8")) as DiscoveryBundle;
    expect(bundle.originals).toHaveLength(2);
    expect(bundle.originals.some((version) => version.sha256 === digest(revised))).toBe(true);
    expect(bundle.originals.some((version) => version.sha256 === digest(feed))).toBe(false);
    expect(JSON.stringify(bundle)).not.toContain("page-secret");
    expect(await sendMessage(panel, { type: "clear" })).toMatchObject({ data: { originals: 0, events: 0, resources: 0 } });
    expect(await sendMessage(panel, { type: "export-events" })).toMatchObject({ ok: false, error: expect.stringContaining("exclusions") });
  } finally {
    release();
    await extension.context.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
