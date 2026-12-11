import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "./helpers.js";

const read = (file: string) => readFileSync(resolve(ROOT, "site", file), "utf8");

describe("static site", () => {
  it("declares the current version on every page", () => {
    const source = readFileSync(resolve(ROOT, "src/shared/version.ts"), "utf8");
    const version = /VERSION\s*=\s*"([^"]+)"/.exec(source)?.[1];
    for (const file of ["index.html", "privacy.html"]) {
      expect(read(file)).toContain(`data-version="${version}"`);
    }
  });

  it("loads only local assets and no scripts", () => {
    for (const file of ["index.html", "privacy.html"]) {
      const html = read(file);
      expect(html).not.toMatch(/<script\b/i);
      const assetRefs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
        .map((match) => match[1])
        .filter((ref): ref is string => typeof ref === "string");
      for (const ref of assetRefs) {
        if (ref.startsWith("#") || ref.startsWith("https://github.com/styayur/")) continue;
        expect(ref).not.toMatch(/^(?:https?:)?\/\//);
      }
    }
  });

  it("publishes install steps, limits, and a privacy page", () => {
    const index = read("index.html");
    expect(index).toContain("Load unpacked");
    expect(index).toContain("Known limits in v0.1.0");
    expect(index).toContain("privacy.html");
    expect(read("privacy.html")).toContain("No background scanning of other tabs or history.");
  });
});
