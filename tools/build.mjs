import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const e2e = process.argv.includes("--e2e");
const out = resolve(root, "dist", e2e ? "extension-e2e" : "extension");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const shared = {
  bundle: true,
  sourcemap: false,
  target: "chrome120",
  platform: "browser",
  logLevel: "warning",
};

await Promise.all([
  build({
    ...shared,
    entryPoints: [resolve(root, "src/background/background.ts")],
    outfile: resolve(out, "background.js"),
    format: "esm",
  }),
  build({
    ...shared,
    entryPoints: [resolve(root, "src/content/inject.ts")],
    outfile: resolve(out, "content/inject.js"),
    format: "iife",
  }),
  build({
    ...shared,
    entryPoints: [resolve(root, "src/popup/popup.ts")],
    outfile: resolve(out, "popup.js"),
    format: "iife",
  }),
  build({
    ...shared,
    entryPoints: [resolve(root, "src/sidepanel/sidepanel.ts")],
    outfile: resolve(out, "sidepanel.js"),
    format: "iife",
  }),
]);

cpSync(resolve(root, "src/manifest.json"), resolve(out, "manifest.json"));
cpSync(resolve(root, "src/popup/popup.html"), resolve(out, "popup.html"));
cpSync(resolve(root, "src/popup/popup.css"), resolve(out, "popup.css"));
cpSync(resolve(root, "src/sidepanel/sidepanel.html"), resolve(out, "sidepanel.html"));
cpSync(resolve(root, "src/assets"), resolve(out, "assets"), { recursive: true });

const manifest = JSON.parse(readFileSync(resolve(out, "manifest.json"), "utf8"));
if (e2e) {
  // Test harness only: loopback host access lets automation exercise the same scan pipeline.
  // The shipped manifest keeps zero host permissions (asserted by validate-manifest and tests).
  manifest.host_permissions = ["http://127.0.0.1/*"];
  writeFileSync(resolve(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log("E2E build adds loopback host permission; this manifest is not a release artifact.");
}
console.log(`built Purqiek ${manifest.version} extension into ${out}`);
