import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createZip } from "./zip.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");const node = process.execPath;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", cwd: root, ...options });
  if (result.status !== 0) {
    console.error(`command failed: ${command} ${args.join(" ")}`);
    process.exit(1);
  }
}

run(node, [resolve(root, "tools/check-version.mjs")]);
run(node, [resolve(root, "tools/build.mjs")]);

const version = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version;
const manifest = JSON.parse(readFileSync(resolve(root, "dist/extension/manifest.json"), "utf8"));
if (manifest.version !== version) {
  console.error(`FAIL built manifest version ${manifest.version} does not match ${version}`);
  process.exit(1);
}
if ((manifest.host_permissions ?? []).length !== 0) {
  console.error("FAIL release build must have zero host permissions");
  process.exit(1);
}

const releaseDir = resolve(root, "release");
mkdirSync(releaseDir, { recursive: true });
const extensionZip = resolve(releaseDir, `purqiek-extension-v${version}.zip`);
const websiteZip = resolve(releaseDir, `purqiek-website-v${version}.zip`);
for (const file of [extensionZip, websiteZip]) rmSync(file, { force: true });

function listZip(file) {
  const script = [
    "Add-Type -AssemblyName System.IO.Compression.FileSystem",
    `$zip = [System.IO.Compression.ZipFile]::OpenRead('${file.replaceAll("'", "''")}')`,
    "$zip.Entries | ForEach-Object { $_.FullName }",
    "$zip.Dispose()",
  ].join("; ");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) {
    console.error(`FAIL cannot list ${file}: ${result.stderr}`);
    process.exit(1);
  }
  return result.stdout.split(/\r?\n/).filter(Boolean);
}

createZip(resolve(root, "dist/extension"), extensionZip);
createZip(resolve(root, "site"), websiteZip);

const extensionEntries = listZip(extensionZip);
const websiteEntries = listZip(websiteZip);
const checks = [];
function entryCheck(name, entries, required) {
  const missing = required.filter((entry) => !entries.includes(entry));
  checks.push({ name, status: missing.length === 0 ? "PASS" : "FAIL", detail: missing.length === 0 ? `${entries.length} entries` : `missing: ${missing.join(", ")}` });
}

entryCheck("extension-contents", extensionEntries, [
  "manifest.json",
  "background.js",
  "popup.html",
  "popup.js",
  "sidepanel.html",
  "sidepanel.js",
  "content/inject.js",
  "assets/icon-16.png",
  "assets/icon-32.png",
  "assets/icon-48.png",
  "assets/icon-128.png",
]);
entryCheck("website-contents", websiteEntries, ["index.html", "privacy.html", "styles.css", "assets/icon-128.png"]);

const artifacts = [extensionZip, websiteZip].map((file) => {
  const bytes = readFileSync(file);
  return {
    file: file.slice(releaseDir.length + 1),
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
});
artifacts.sort((a, b) => a.file.localeCompare(b.file));
const sums = artifacts.map((artifact) => `${artifact.sha256}  ${artifact.file}`).join("\n") + "\n";
writeFileSync(resolve(releaseDir, "SHA256SUMS.txt"), sums, "utf8");

const failed = checks.filter((check) => check.status === "FAIL");
const output = {
  generatedAt: new Date().toISOString(),
  version,
  artifacts,
  extensionEntries,
  websiteEntries,
  checks,
  verdict: failed.length === 0 ? "PASS" : "FAIL",
};
mkdirSync(resolve(root, "test-results"), { recursive: true });
writeFileSync(resolve(root, "test-results/release-package.json"), `${JSON.stringify(output, null, 2)}\n`);
for (const check of checks) console.log(`${check.status} ${check.name} — ${check.detail}`);
for (const artifact of artifacts) console.log(`sha256 ${artifact.sha256}  ${artifact.file} (${artifact.bytes} bytes)`);
if (failed.length > 0) process.exit(1);
