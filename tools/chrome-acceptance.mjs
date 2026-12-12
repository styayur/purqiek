#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, relative, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const read = (file) => readFileSync(file, "utf8");
const results = resolve("test-results");
mkdirSync(results, { recursive: true });
const root = mkdtempSync(join(results, "chrome-session-"));
const extension = join(root, "extension");
const report = {
  platform: process.platform, browser: "Google Chrome", channel: "chrome", headless: true,
  action: "Extensions.triggerAction on a Chrome tab followed by CDP pointer input on the action popup",
  collection: "Production sidepanel.html opened in a tab to observe browser downloads",
  manualAcceptance: "NOT_TESTED", started: new Date().toISOString(), session: relative(results, root),
  checks: [], downloads: [], requests: { calendar: 0, sensitive: 0, crossOrigin: 0 },
};
let context;
let stage = "production manifest";
function checkpoint(name, data = {}) {
  report.checks.push({ name, ...data });
  console.log(name, JSON.stringify(data));
}

function digests(directory) {
  const names = readdirSync(directory, { recursive: true, withFileTypes: true }).filter((d) => d.isFile())
    .map((d) => relative(directory, join(d.parentPath, d.name)).replaceAll("\\", "/")).sort();
  return Object.fromEntries(names.map((name) => [name, hash(readFileSync(join(directory, name)))]));
}

async function until(test, description, timeout = 30_000) {
  const end = performance.now() + timeout;
  do {
    const result = await test();
    if (result) return result;
    await delay(100);
  } while (performance.now() < end);
  throw new Error("Timed out waiting for " + description);
}

// Action popups are Chrome UI targets. They do not appear in Playwright's list of page tabs.
async function attach(cdp, targetId) {
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: false });
  let sequence = 0;
  return async (method, params = {}) => {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error("CDP timeout " + method)); }, 10_000);
      function cleanup() {
        clearTimeout(timer);
        cdp.off("Target.receivedMessageFromTarget", listener);
      }
      function listener(event) {
        if (event.sessionId !== sessionId) return;
        const response = JSON.parse(event.message);
        if (response.id !== id) return;
        cleanup();
        if (response.error) reject(new Error(response.error.message));
        else resolve(response.result);
      }
      cdp.on("Target.receivedMessageFromTarget", listener);
      const message = JSON.stringify({ id, method, params });
      cdp.send("Target.sendMessageToTarget", { sessionId, message }).catch((error) => { cleanup(); reject(error); });
    });
  };
}

async function openChrome() {
  context = await chromium.launchPersistentContext(join(root, "profile"), {
    channel: "chrome", headless: true, acceptDownloads: true,
    ignoreDefaultArgs: ["--disable-extensions"], args: ["--enable-unsafe-extension-debugging"],
    timeout: 120_000,
  });
  context.setDefaultTimeout(30_000);
  const browser = context.browser();
  report.version = browser.version();
  const cdp = await browser.newBrowserCDPSession();
  const installed = (await cdp.send("Extensions.getExtensions")).extensions.find((e) => e.path === extension && e.enabled);
  const { id } = installed ?? await cdp.send("Extensions.loadUnpacked", { path: extension });
  const panel = await context.newPage();
  const base = "chrome-extension://" + id + "/";
  await panel.goto(base + "sidepanel.html");
  const manifest = await panel.evaluate(() => chrome.runtime.getManifest());
  assert.deepEqual(manifest.host_permissions ?? [], []);
  assert.deepEqual(manifest.permissions, report.manifest.permissions);
  return { base, id, panel, cdp, reloaded: !installed };
}

async function popup({ cdp, base, id }, url) {
  const targets = async (type) => (await cdp.send("Target.getTargets", { filter: [{ type }] })).targetInfos;
  const tab = await until(async () => (await targets("tab")).find((t) => t.url === url && t.embedderData?.tabActive), "active fixture tab");
  await cdp.send("Extensions.triggerAction", { id, targetId: tab.targetId });
  const action = await until(async () => (await targets("page")).find((t) => t.url === base + "popup.html"), "action popup");
  const send = await attach(cdp, action.targetId);
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result.value;
  await until(() => evaluate('document.querySelector("#status")?.textContent === "Ready."'), "popup initialization");
  return async (label) => {
    const { x, y } = await evaluate('(() => { const r = document.querySelector("#scan").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
    const start = performance.now();
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { x, y, type, button: "left", clickCount: 1 });
    }
    const status = await until(() => evaluate('!document.querySelector("#scan").disabled && document.querySelector("#status").textContent'), "scan result");
    const screenshot = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(root, label + ".png"), Buffer.from(screenshot.data, "base64"));
    assert.match(status, /resource.*candidate/);
    checkpoint(label, { status, elapsedMs: Math.round(performance.now() - start) });
  };
}

async function request(panel, type) {
  return panel.evaluate((name) => chrome.runtime.sendMessage({ type: name }), type);
}

async function denied(panel, reason) {
  const response = await request(panel, "scan");
  assert.equal(response.ok, false);
  assert.match(response.error, /cannot be scanned/i);
  checkpoint(reason);
}

async function download(panel, button, file, warning) {
  let confirmed = false;
  if (warning) panel.once("dialog", async (dialog) => {
    confirmed = warning.test(dialog.message());
    await (confirmed ? dialog.accept() : dialog.dismiss());
  });
  const [download] = await Promise.all([
    panel.waitForEvent("download"), panel.getByRole("button", { name: button, exact: true }).click(),
  ]);
  if (warning) assert.ok(confirmed);
  const path = join(root, file);
  await download.saveAs(path);
  const bytes = readFileSync(path);
  report.downloads.push({ file, bytes: bytes.length, sha256: hash(bytes) });
  return bytes;
}

async function origin(server) {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return "http://127.0.0.1:" + server.address().port;
}

const remote = createServer((_, res) => {
  report.requests.crossOrigin++;
  res.writeHead(404).end();
});
const remoteOrigin = await origin(remote);
const html = read("fixtures/site/index.html").replace("http://127.0.0.1:4181", remoteOrigin);
const original = readFileSync("fixtures/site/site-feed.ics");
const revised = Buffer.from(original.toString().replace("E2E Fixture", "Revised Fixture"));
assert.notEqual(hash(original), hash(revised));
let body = original;
const local = createServer((req, res) => {
  if (req.url?.includes("?")) report.requests.sensitive++;
  if (req.url === "/site-feed.ics") {
    report.requests.calendar++;
    res.writeHead(200, { "content-type": "text/calendar; charset=utf-8", "cache-control": "no-store" }).end(body);
  } else if (req.url === "/" || req.url === "/second") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  } else res.writeHead(404).end();
});
const url = await origin(local) + "/";
try {
  const dist = resolve("dist/extension");
  cpSync(dist, extension, { recursive: true, errorOnExist: true });
  report.files = digests(extension);
  assert.deepEqual(report.files, digests(dist));
  const manifest = JSON.parse(read(join(extension, "manifest.json")));
  assert.deepEqual(manifest.host_permissions, []);
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "storage", "sidePanel"]);
  report.manifest = { version: manifest.version, permissions: manifest.permissions, host_permissions: manifest.host_permissions };
  stage = "install Google Chrome production build";
  const first = await openChrome();
  checkpoint(stage, { version: report.version });
  const { panel, cdp } = first;
  const grant = () => panel.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const own = await chrome.windows.getCurrent();
    return { sameWindow: tab?.windowId === own.id, url: tab?.url, active: tab?.active };
  });
  const fixture = context.pages()[0];
  stage = "restricted page";
  await fixture.goto("chrome://version/");
  await fixture.bringToFront();
  await denied(panel, stage);
  stage = "before action";
  await fixture.goto(url);
  await fixture.bringToFront();
  await denied(panel, stage);
  assert.equal((await grant()).url, undefined);
  assert.equal(report.requests.calendar, 0);
  stage = "multi-window isolation";
  const secondUrl = url + "second";
  const target = await cdp.send("Target.createTarget", { url: secondUrl, newWindow: true });
  const otherPage = await until(() => context.pages().find(page => page.url() === secondUrl), "second document");
  await otherPage.waitForLoadState("load");
  assert.equal(otherPage.url(), secondUrl);
  const main = await until(async () => (await cdp.send("Target.getTargets")).targetInfos.find((t) => t.url === url), "main window");
  const other = await cdp.send("Browser.getWindowForTarget", { targetId: target.targetId });
  const active = await cdp.send("Browser.getWindowForTarget", { targetId: main.targetId });
  assert.notEqual(other.windowId, active.windowId);
  await cdp.send("Target.activateTarget", { targetId: target.targetId });
  await until(async () => !(await grant()).sameWindow, "second window focus");
  await denied(panel, stage);
  stage = "activeTab popup";
  const scan = await popup(first, secondUrl);
  const granted = await until(async () => {
    const tab = await grant();
    return tab.url && tab;
  }, "Chrome activeTab grant");
  assert.equal(granted.active, true);
  assert.equal(granted.sameWindow, false);
  assert.equal(granted.url, secondUrl);
  checkpoint("Chrome grant", granted);
  assert.equal((await grant()).url, secondUrl);
  await denied(panel, "request from unfocused window after grant");
  await scan("initial-scan");
  const initial = (await request(panel, "get-collection")).data;
  assert.equal(initial.lastScan.pageUrl, secondUrl);
  assert.equal(initial.lastScan.fetched, 1);
  assert.equal(initial.originals, 2);
  stage = "repeat capture";
  await scan("repeat-scan");
  assert.equal((await request(panel, "get-collection")).data.originals, 2);
  body = revised;
  await scan("changed-scan");
  const updated = (await request(panel, "get-collection")).data;
  assert.equal(updated.originals, 3);
  assert.equal(updated.events, initial.events);
  assert.deepEqual(report.requests, { calendar: 3, sensitive: 0, crossOrigin: 0 });
  checkpoint("capture history", { events: updated.events, versions: updated.originals });
  stage = "browser restart";
  await context.close();
  context = undefined;
  const second = await openChrome();
  assert.equal(second.id, first.id);
  const collection = second.panel;
  assert.deepEqual((await request(collection, "get-collection")).data, updated);
  checkpoint(stage, { sameId: true, reloaded: second.reloaded });
  stage = "original downloads";
  for (const [label, name, expected] of [
    ["Download HTTP response", "response-v1.ics", original],
    ["Download HTTP response (current)", "response-v2.ics", revised],
  ]) {
    const data = await download(collection, label, name, /credentials and personal information/);
    assert.equal(hash(data), hash(expected));
  }
  checkpoint(stage);
  stage = "events and exports";
  await collection.locator("#tab-events").click();
  for (const name of ["h-event fixture", "JSON-LD fixture event", "Microdata fixture event", "Embedded fixture all-day", "Fixture feed cancelled"]) {
    await collection.getByText(name, { exact: true }).first().waitFor();
  }
  await collection.screenshot({ path: join(root, "events.png"), fullPage: true });
  await collection.locator("#tab-exports").click();
  const checkbox = collection.getByRole("checkbox", { name: /Include unredacted current captures/ });
  assert.equal(await checkbox.isChecked(), false);
  const metadata = await download(collection, "Download bundle JSON", "metadata.json");
  assert.deepEqual(JSON.parse(metadata.toString()).originals, []);
  assert.ok(!metadata.toString().includes("SECRET123"));
  await checkbox.check();
  const bundle = JSON.parse((await download(collection, "Download bundle JSON", "bundle.json")).toString());
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  assert.ok(ajv.validate(JSON.parse(read("src/contract/purqiek-discovery-1.schema.json")), bundle), ajv.errorsText());
  assert.ok(bundle.originals.some((o) => o.sha256 === hash(revised) && hash(Buffer.from(o.data, "base64")) === hash(revised)));
  assert.equal(bundle.originals.length, 2);
  const ics = (await download(collection, "Download events ICS", "events.ics")).toString();
  assert.match(ics, /BEGIN:VEVENT/);
  assert.match(ics, /STATUS:CANCELLED/);
  assert.match(ics, /BEGIN:VTIMEZONE/);
  const feeds = await download(collection, "Download feed list", "feeds.txt");
  assert.ok(!feeds.toString().includes("SECRET123"));
  checkpoint(stage, { resources: bundle.resources.length, candidates: bundle.eventCandidates.length });
  stage = "clear isolated test data";
  collection.once("dialog", (dialog) => dialog.accept());
  await collection.locator("#clear").click();
  await collection.getByText(/Nothing collected yet/).waitFor();
  const cleared = (await request(collection, "get-collection")).data;
  for (const key of ["resources", "events", "originals"]) assert.equal(cleared[key], 0);
  checkpoint(stage);
  report.result = "PASS";
} catch (error) {
  report.result = "FAILED";
  report.stage = stage;
  throw error;
} finally {
  local.close();
  remote.close();
  await context?.close();
  report.completed = new Date().toISOString();
  const evidence = JSON.stringify(report, null, 2) + "\n";
  writeFileSync(join(root, "report.json"), evidence);
  writeFileSync(join(results, "chrome-acceptance.json"), evidence);
  console.log(report.session, report.result, report.stage ?? "");
}
