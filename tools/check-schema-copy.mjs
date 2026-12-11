import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const copyPath = resolve(root, "src/contract/purqiek-discovery-1.schema.json");
const hashPath = resolve(root, "src/contract/schema.sha256");
const reference = process.env.ZAKRUOR_SCHEMA ?? resolve(root, "..", "Zakruor", "schemas", "purqiek-discovery-1.schema.json");
const requireReference = process.argv.includes("--require-reference");

const copy = readFileSync(copyPath);
const sha = createHash("sha256").update(copy).digest("hex");
const recorded = readFileSync(hashPath, "utf8").trim();
const checks = [];
checks.push({ name: "recorded-sha-matches-copy", status: sha === recorded ? "PASS" : "FAIL", detail: `${recorded} vs ${sha}` });
let canonical = null;
if (existsSync(reference)) {
  canonical = readFileSync(reference);
  checks.push({ name: "byte-identical-to-zakruor", status: Buffer.compare(copy, canonical) === 0 ? "PASS" : "FAIL", detail: reference });
} else {
  checks.push({
    name: "byte-identical-to-zakruor",
    status: requireReference ? "FAIL" : "NOT_TESTED",
    detail: `reference not found: ${reference}`,
  });
}
const failed = checks.filter((check) => check.status === "FAIL");
const notTested = checks.filter((check) => check.status === "NOT_TESTED");
const output = {
  generatedAt: new Date().toISOString(),
  sha256: sha,
  recordedSha256: recorded,
  reference,
  referencePresent: canonical !== null,
  checks,
  verdict: failed.length > 0 ? "FAIL" : notTested.length > 0 ? "PASS_WITH_NOT_TESTED" : "PASS",
};
const dir = resolve(root, "test-results");
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, "schema-contract.json"), `${JSON.stringify(output, null, 2)}\n`);
for (const check of checks) console.log(`${check.status} ${check.name} — ${check.detail}`);
if (failed.length > 0) process.exit(1);
