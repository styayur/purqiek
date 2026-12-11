import { chromium } from "@playwright/test";
import type { BrowserContext, Page, Worker } from "@playwright/test";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { tmpdir } from "node:os";

export const ROOT = process.cwd();
export const SITE_DIR = resolve(ROOT, "fixtures/site");
export const RELEASE_DIR = resolve(ROOT, "dist/extension");
export const E2E_DIR = resolve(ROOT, "dist/extension-e2e");

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".ics": "text/calendar; charset=utf-8",
};

export interface FixtureServer {
  origin: string;
  requests: string[];
  close(): Promise<void>;
}

export async function startFixtureServer(port: number): Promise<FixtureServer> {
  const requests: string[] = [];
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    requests.push(url.pathname + url.search);
    const file = join(SITE_DIR, url.pathname === "/" ? "index.html" : url.pathname);
    try {
      statSync(file);
      response.writeHead(200, { "content-type": CONTENT_TYPES[extname(file)] ?? "application/octet-stream" });
      response.end(readFileSync(file));
    } catch {
      response.writeHead(404).end("not found");
    }
  });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}

export interface ExtensionContext {
  context: BrowserContext;
  worker: Worker;
  extensionId: string;
  userDataDir: string;
}

export async function launchExtension(extensionDir: string, userDataDir?: string): Promise<ExtensionContext> {
  const profile = userDataDir ?? mkdtempSync(join(tmpdir(), "purqiek-e2e-"));
  const downloads = mkdtempSync(join(tmpdir(), "purqiek-downloads-"));
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    channel: "chromium",
    acceptDownloads: true,
    downloadsPath: downloads,
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent("serviceworker", { timeout: 30_000 });
  const extensionId = new URL(worker.url()).host;
  return { context, worker, extensionId, userDataDir: profile };
}

export async function openSidePanel(context: BrowserContext, extensionId: string) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  return page;
}

export async function sendMessage<T = unknown>(driver: Page, message: unknown): Promise<T> {
  return (await driver.evaluate((payload: unknown) => chrome.runtime.sendMessage(payload), message)) as T;
}
