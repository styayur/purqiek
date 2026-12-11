import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { JSDOM } from "jsdom";
import { detectDocument } from "../src/detectors/detect.js";
import type { DetectionResult } from "../src/detectors/detect.js";

export const ROOT = process.cwd();
export const FIXED_TIME = "2026-01-01T00:00:00.000Z";
export const PAGE_URL = "https://events.example.com/pages/full-event.html";

export function fixture(path: string): string {
  return readFileSync(resolve(ROOT, "fixtures", path), "utf8");
}

export function loadPage(name: string): Document {
  const url = `https://events.example.com/pages/${name}`;
  return new JSDOM(fixture(`html/${name}`), { url }).window.document;
}

export function detectFixture(name: string): { result: DetectionResult; payload: DetectionResult["payload"]; pageUrl: string; pageTitle: string } {
  const pageUrl = `https://events.example.com/pages/${name}`;
  const pageTitle = `Fixture ${name}`;
  const result = detectDocument(loadPage(name), { pageUrl, pageTitle, scannedAt: FIXED_TIME });
  return { result, payload: result.payload, pageUrl, pageTitle };
}
