import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(resolve(root, "src/manifest.json"), "utf8"));
const results = [];

function check(name, pass, detail) {
  results.push({ name, status: pass ? "PASS" : "FAIL", detail });
}

const versionSource = readFileSync(resolve(root, "src/shared/version.ts"), "utf8");
const version = /VERSION\s*=\s*"([^"]+)"/.exec(versionSource)?.[1];
check("manifest-version-matches-version.ts", manifest.version === version, `manifest ${manifest.version} vs source ${version}`);

check("manifest-v3", manifest.manifest_version === 3, String(manifest.manifest_version));

const allowedPermissions = new Set(["activeTab", "scripting", "storage", "sidePanel"]);
const permissions = manifest.permissions ?? [];
check(
  "minimal-permissions",
  permissions.every((permission) => allowedPermissions.has(permission)),
  permissions.join(","),
);
check("no-host-permissions", (manifest.host_permissions ?? []).length === 0, JSON.stringify(manifest.host_permissions ?? []));
check("no-optional-api-permissions", !manifest.optional_permissions, "no optional API permissions");
const optional = manifest.optional_host_permissions ?? [];
check(
  "optional-host-permissions-schema-origins",
  Array.isArray(manifest.optional_host_permissions) && optional.length === 2 && optional.includes("http://*/*") && optional.includes("https://*/*"),
  JSON.stringify(optional),
);
check("no-all-urls-pattern", !JSON.stringify(manifest).includes("<all_urls>"), JSON.stringify(manifest).includes("<all_urls>") ? "found <all_urls>" : "absent");
check("no-content-scripts", manifest.content_scripts === undefined, String(manifest.content_scripts));
check("no-web-accessible-resources", manifest.web_accessible_resources === undefined, String(manifest.web_accessible_resources));
check("no-externally-connectable", manifest.externally_connectable === undefined, String(manifest.externally_connectable));

const csp = manifest.content_security_policy?.extension_pages ?? "";
check("csp-no-remote-script", !/https?:/.test(csp), csp);
check("csp-no-unsafe-eval", !/unsafe-eval/.test(csp), csp);
check("csp-self-only-scripts", /script-src 'self'/.test(csp), csp);

check("background-module-worker", manifest.background?.type === "module" && typeof manifest.background?.service_worker === "string", JSON.stringify(manifest.background));

for (const [size, path] of Object.entries(manifest.icons ?? {})) {
  check(`icon-${size}-exists`, existsSync(resolve(root, "src", path)), path);
}
check("action-popup", manifest.action?.default_popup === "popup.html", String(manifest.action?.default_popup));
check("side-panel", manifest.side_panel?.default_path === "sidepanel.html", String(manifest.side_panel?.default_path));

const failed = results.filter((result) => result.status === "FAIL");
const output = { generatedAt: new Date().toISOString(), manifest, checks: results, verdict: failed.length === 0 ? "PASS" : "FAIL" };
const dir = resolve(root, "test-results");
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, "manifest-validation.json"), `${JSON.stringify(output, null, 2)}\n`);
for (const result of results) console.log(`${result.status} ${result.name} — ${result.detail}`);
if (failed.length > 0) process.exit(1);
