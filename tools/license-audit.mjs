import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const lockPath = resolve(root, "package-lock.json");
if (!existsSync(lockPath)) {
  console.error("FAIL package-lock.json is missing; run npm install first.");
  process.exit(1);
}
const lock = JSON.parse(readFileSync(lockPath, "utf8"));
const allowed = new Set([
  "0BSD",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "BlueOak-1.0.0",
  "CC0-1.0",
  "ISC",
  "MIT",
  "MIT-0",
  "MPL-2.0",
  "Python-2.0",
  "Unlicense",
]);

const packages = [];
for (const [path, info] of Object.entries(lock.packages ?? {})) {
  if (path === "") continue;
  const name = path.replace(/^.*?node_modules\//, "");
  const license = info.license ?? "UNKNOWN";
  packages.push({ name, version: info.version ?? "", license, dev: Boolean(info.dev) });
}
const disallowed = packages.filter((entry) => !allowed.has(entry.license));
const counts = {};
for (const entry of packages) counts[entry.license] = (counts[entry.license] ?? 0) + 1;

const output = {
  generatedAt: new Date().toISOString(),
  packagesScanned: packages.length,
  allowedLicenses: [...allowed].sort(),
  licenseCounts: counts,
  disallowed,
  verdict: disallowed.length === 0 ? "PASS" : "FAIL",
};
const dir = resolve(root, "test-results");
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, "license-audit.json"), `${JSON.stringify(output, null, 2)}\n`);
console.log(`${output.verdict}: ${packages.length} packages, ${disallowed.length} disallowed`);
for (const entry of disallowed) console.log(`  ${entry.name}@${entry.version} — ${entry.license}`);
if (disallowed.length > 0) process.exit(1);
