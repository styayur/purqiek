import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "./helpers.js";

const manifest = JSON.parse(readFileSync(resolve(ROOT, "src/manifest.json"), "utf8")) as {
  manifest_version: number;
  version: string;
  permissions: string[];
  host_permissions?: string[];
  optional_host_permissions?: string[];
  content_scripts?: unknown;
  web_accessible_resources?: unknown;
  externally_connectable?: unknown;
  background: { service_worker: string; type: string };
  content_security_policy: { extension_pages: string };
  action: { default_popup: string };
  side_panel: { default_path: string };
};

describe("manifest invariants", () => {
  it("is MV3 with a module service worker and no content scripts", () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.background.type).toBe("module");
    expect(manifest.background.service_worker).toBe("background.js");
    expect(manifest.content_scripts).toBeUndefined();
  });

  it("requests only the five user-facing permissions and no hosts", () => {
    expect(manifest.permissions.sort()).toEqual(["activeTab", "scripting", "sidePanel", "storage"]);
    expect(manifest.host_permissions ?? []).toEqual([]);
    expect(manifest.optional_host_permissions).toEqual(["http://*/*", "https://*/*"]);
    expect(JSON.stringify(manifest)).not.toContain("<all_urls>");
    expect(manifest.web_accessible_resources).toBeUndefined();
    expect(manifest.externally_connectable).toBeUndefined();
  });

  it("keeps the extension pages CSP self-only", () => {
    expect(manifest.content_security_policy.extension_pages).toBe("script-src 'self'; object-src 'self'");
  });

  it("ships a popup and a side panel with matching version", () => {
    expect(manifest.action.default_popup).toBe("popup.html");
    expect(manifest.side_panel.default_path).toBe("sidepanel.html");
    const source = readFileSync(resolve(ROOT, "src/shared/version.ts"), "utf8");
    expect(source).toContain(`VERSION = "${manifest.version}"`);
  });
});
