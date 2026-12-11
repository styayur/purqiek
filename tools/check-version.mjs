import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const versionFile = readFileSync(resolve(root, "src/shared/version.ts"), "utf8");
const sourceVersion = /VERSION\s*=\s*"([^"]+)"/.exec(versionFile)?.[1];
const codename = /CODENAME\s*=\s*"([^"]+)"/.exec(versionFile)?.[1];
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const manifest = JSON.parse(readFileSync(resolve(root, "src/manifest.json"), "utf8"));
const site = readFileSync(resolve(root, "site/index.html"), "utf8");
const siteVersion = /data-version="([^"]+)"/.exec(site)?.[1];

const tagIndex = process.argv.indexOf("--tag");
const tag = tagIndex !== -1 ? process.argv[tagIndex + 1] : undefined;
const checks = [
  { name: "package-vs-source", ok: pkg.version === sourceVersion, detail: `${pkg.version} / ${sourceVersion}` },
  { name: "manifest-vs-source", ok: manifest.version === sourceVersion, detail: `${manifest.version} / ${sourceVersion}` },
  { name: "site-vs-source", ok: siteVersion === sourceVersion, detail: `${siteVersion} / ${sourceVersion}` },
  { name: "codename", ok: codename === "Genesis", detail: String(codename) },
];
if (tag) checks.push({ name: "tag-vs-source", ok: tag === `v${sourceVersion}`, detail: `${tag} / v${sourceVersion}` });

const failed = checks.filter((check) => !check.ok);
const output = { generatedAt: new Date().toISOString(), version: sourceVersion, codename, tag: tag ?? null, checks, verdict: failed.length === 0 ? "PASS" : "FAIL" };
const dir = resolve(root, "test-results");
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, "version.json"), `${JSON.stringify(output, null, 2)}\n`);
for (const check of checks) console.log(`${check.ok ? "PASS" : "FAIL"} ${check.name} — ${check.detail}`);
if (failed.length > 0) process.exit(1);
