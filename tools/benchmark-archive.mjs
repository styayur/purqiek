import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const extension = resolve("dist/extension-e2e");
const manifest = JSON.parse(readFileSync(resolve(extension, "manifest.json"), "utf8"));
assert.deepEqual(manifest.host_permissions, ["http://127.0.0.1/*"]);
const digest = (data) => createHash("sha256").update(data).digest("hex");
const source = readFileSync("fixtures/ics/archive-bench.ics", "utf8")
  .replace(/\r?\n/g, "\r\n")
  .replace("PLACEHOLDER", Array.from({ length: 2048 }, (_, i) => digest(String(i))).join("\r\n "));
const versions = 128;
const revision = (number) => Buffer.from(source.replace("NUMBER", String(number)));
let body = revision(0);
let responses = 0;
const server = createServer((request, response) => {
  if (request.url === "/archive.ics") {
    responses++;
    response.writeHead(200, { "content-type": "text/calendar" }).end(body);
  } else {
    response.writeHead(200, { "content-type": "text/html" }).end('<a href="/archive.ics">Archive</a>');
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
let context;
try {
  context = await chromium.launchPersistentContext("", {
    headless: true, channel: "chromium", args: [
      "--disable-extensions-except=" + extension, "--load-extension=" + extension,
    ],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker", { timeout: 30000 });
  const origin = "chrome-extension://" + new URL(worker.url()).host;
  const panel = await context.newPage();
  await panel.goto(origin + "/sidepanel.html");
  const page = await context.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port + "/");
  await page.bringToFront();
  const send = async (message) => {
    const response = await panel.evaluate((payload) => chrome.runtime.sendMessage(payload), message);
    assert.equal(response.ok, true, response.error);
    return response.data;
  };
  const usage = () => panel.evaluate(async () => (await navigator.storage.estimate()).usage);
  const before = await usage();
  const browser = context.browser();
  const browserSession = await browser.newBrowserCDPSession();
  const processes = async () => {
    const { processInfo } = await browserSession.send("SystemInfo.getProcessInfo");
    return new Map(processInfo.map((item) => [item.id, item.cpuTime]));
  };
  const devtools = await context.newCDPSession(panel);
  const heap = async () => (await devtools.send("Runtime.getHeapUsage")).usedSize;

  const expected = [];
  const timings = [];
  const storageSamples = [];
  let inputBytes = 0;
  const started = performance.now();
  const startCPU = await processes();
  for (let i = 0; i < versions; i++) {
    assert.ok(performance.now() - started < 240000, "Benchmark exceeded four minutes");
    body = revision(i);
    inputBytes += body.length;
    expected.push(digest(body));
    const begin = performance.now();
    const summary = await send({ type: "scan" });
    timings.push(performance.now() - begin);
    assert.equal(summary.fetched, 1);
    assert.equal(summary.storedEvents, i + 1);
    if (i === 0 || (i + 1) % 32 === 0) {
      storageSamples.push({ revisions: i + 1, estimatedOriginBytes: await usage(), panelHeapBytes: await heap() });
    }
  }
  const totalMs = Math.round(performance.now() - started);
  const endCPU = await processes();
  let cpuSeconds = 0;
  for (const [id, time] of endCPU) cpuSeconds += Math.max(0, time - (startCPU.get(id) ?? 0));
  assert.equal((await send({ type: "scan" })).addedEvents, 0);
  assert.equal(responses, versions + 1);
  const counts = await send({ type: "get-collection" });
  assert.equal(counts.originals, versions);
  assert.equal(counts.resources, 1);
  assert.equal(counts.events, versions);
  const db = await panel.evaluate(async () => new Promise((done, fail) => {
    const opening = indexedDB.open("purqiek", 2);
    opening.onerror = () => fail(opening.error);
    opening.onsuccess = () => {
      const database = opening.result;
      const tx = database.transaction(["versions", "bytes"], "readonly");
      const info = tx.objectStore("versions").getAll();
      const cursor = tx.objectStore("bytes").openCursor();
      const reads = [];
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        const bytes = Uint8Array.from(atob(row.value.data), (c) => c.charCodeAt(0));
        reads.push(crypto.subtle.digest("SHA-256", bytes).then((digest) =>
          [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, "0")).join("")));
        row.continue();
      };
      tx.oncomplete = async () => {
        database.close();
        done({ recorded: info.result.map((item) => item.sha256), digests: await Promise.all(reads) });
      };
      tx.onabort = () => fail(tx.error);
    };
  }));
  assert.deepEqual(db.recorded.sort(), [...expected].sort());
  assert.deepEqual(db.digests.sort(), [...expected].sort());
  const bundleStart = performance.now();
  const exported = await send({ type: "export-bundle", includeOriginals: true });
  const bundleMs = Math.round(performance.now() - bundleStart);
  const bundle = Buffer.from(exported.base64, "base64");
  const data = JSON.parse(bundle.toString("utf8"));
  assert.equal(data.originals.length, 1);
  assert.equal(digest(Buffer.from(data.originals[0].data, "base64")), expected.at(-1));
  assert.equal(new Set(data.eventCandidates.map((row) => row.id)).size, versions);
  assert.equal(new Set(data.evidence.map((row) => row.id)).size, versions);
  assert.equal((await send({ type: "clear" })).originals, 0);
  const sorted = [...timings].sort((a, b) => a - b);
  const percentile = (fraction) => Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(2));
  console.log(JSON.stringify({
    build: "extension-e2e with loopback grant", browser: "Playwright Chromium " + browser.version(),
    workerSha256: digest(readFileSync(resolve(extension, "background.js"))),
    detectorSha256: digest(readFileSync(resolve(extension, "content/inject.js"))),
    dataset: { resources: 1, distinctRevisions: versions, unchangedRescans: 1, successfulReads: responses, inputBytes },
    scans: { totalMs, p50Ms: percentile(0.5), p95Ms: percentile(0.95), maxMs: percentile(1) },
    browserCpuSecondsEstimate: Number(cpuSeconds.toFixed(3)),
    originBytesBeforeScans: before, storageSamples,
    currentBundle: { bytes: bundle.length, exportMs: bundleMs, originalCount: data.originals.length, candidates: data.eventCandidates.length },
    independentSha256Matches: db.digests.length, clearVerified: true,
    limits: "One bounded run. Origin usage is approximate. Heap samples cover the panel only. CPU excludes exited processes. No real Chrome action grant exercised.",
  }, null, 2));
} finally {
  await context?.close();
  await new Promise((done) => server.close(done));
}
