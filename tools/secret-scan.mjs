import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const excluded = new Set(["node_modules", ".git", "dist", "test-results", "release", "playwright-report", ".venv", ".zakruor"]);
const patterns = [
  { name: "aws-access-key", re: /AKIA[0-9A-Z]{16}/ },
  { name: "github-token", re: /gh[pousr]_[A-Za-z0-9]{36,}/ },
  { name: "slack-token", re: /xox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: "google-api-key", re: /AIza[0-9A-Za-z_-]{35}/ },
  { name: "private-key-block", re: /-----BEGIN (?:RSA|EC|OPENSSH|DSA|PGP) PRIVATE KEY-----/ },
];

const files = [];
function walk(directory) {
  for (const entry of readdirSync(directory)) {
    if (excluded.has(entry)) continue;
    const full = join(directory, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) walk(full);
    else if (stats.isFile() && stats.size < 2 * 1024 * 1024) files.push(full);
  }
}
walk(root);

const findings = [];
for (const file of files) {
  const relativePath = relative(root, file);
  if (/\.(png|ico|zip|tgz|jpg|jpeg|gif|woff2?)$/i.test(relativePath)) continue;
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  for (const pattern of patterns) {
    const match = pattern.re.exec(text);
    if (match) findings.push({ file: relativePath, pattern: pattern.name, preview: match[0].slice(0, 8) + "…" });
  }
}

const output = {
  generatedAt: new Date().toISOString(),
  filesScanned: files.length,
  patterns: patterns.map((pattern) => pattern.name),
  findings,
  verdict: findings.length === 0 ? "PASS" : "FAIL",
};
const dir = resolve(root, "test-results");
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, "secret-scan.json"), `${JSON.stringify(output, null, 2)}\n`);
console.log(`${output.verdict}: scanned ${files.length} files, ${findings.length} findings`);
for (const finding of findings) console.log(`  ${finding.file} — ${finding.pattern}`);
if (findings.length > 0) process.exit(1);
