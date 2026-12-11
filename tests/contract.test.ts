import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "./helpers.js";

describe("normative discovery schema copy", () => {
  const copyPath = resolve(ROOT, "src/contract/purqiek-discovery-1.schema.json");
  const hashPath = resolve(ROOT, "src/contract/schema.sha256");
  const copy = readFileSync(copyPath);

  it("matches the recorded SHA-256", () => {
    const sha = createHash("sha256").update(copy).digest("hex");
    expect(readFileSync(hashPath, "utf8").trim()).toBe(sha);
  });

  it("is byte-identical to the Zakruor reference when available", () => {
    const reference = resolve(ROOT, "..", "Zakruor", "schemas", "purqiek-discovery-1.schema.json");
    if (!existsSync(reference)) {
      expect(existsSync(reference)).toBe(false);
      return;
    }
    expect(Buffer.compare(copy, readFileSync(reference))).toBe(0);
  });

  it("declares the expected schema id and required sections", () => {
    const schema = JSON.parse(copy.toString("utf8")) as {
      properties: { schema: { const?: string } };
      required?: string[];
    };
    expect(schema.properties.schema.const).toBe("purqiek-discovery/1");
    expect(schema.required).toEqual(
      expect.arrayContaining(["schema", "generator", "resources", "eventCandidates", "evidence", "coverage", "originals"]),
    );
    expect(schema.required).toHaveLength(7);
  });
});
