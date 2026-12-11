import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { launchExtension, openSidePanel } from "./helpers.js";

const releaseDir = resolve(process.cwd(), "release");

function extract(zip: string) {
  const destination = mkdtempSync(join(tmpdir(), "purqiek-zip-"));
  execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${destination}' -Force`],
    { stdio: "pipe" },
  );
  return destination;
}

function files(directory: string, base = directory): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const full = join(directory, entry);
    return statSync(full).isDirectory()
      ? files(full, base)
      : [relative(base, full).split(sep).join("/")];
  });
}

function digest(file: string) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

test("release ZIPs extract with correct paths and the extension loads unpacked", async () => {
  const extensionZip = join(releaseDir, "purqiek-extension-v0.1.0.zip");
  const websiteZip = join(releaseDir, "purqiek-website-v0.1.0.zip");
  expect(existsSync(extensionZip)).toBe(true);
  expect(existsSync(websiteZip)).toBe(true);

  const extensionDir = extract(extensionZip);
  const expected = files(resolve(process.cwd(), "dist/extension")).sort();
  expect(files(extensionDir).sort()).toEqual(expected);
  for (const file of expected) {
    expect(digest(join(extensionDir, file)), file).toBe(digest(resolve(process.cwd(), "dist/extension", file)));
  }

  const manifest = JSON.parse(readFileSync(join(extensionDir, "manifest.json"), "utf8"));
  expect(manifest.version).toBe("0.1.0");
  expect(manifest.host_permissions).toEqual([]);

  const websiteDir = extract(websiteZip);
  expect(files(websiteDir).sort()).toEqual(["assets/icon-128.png", "assets/icon-16.png", "assets/icon-48.png", "index.html", "privacy.html", "styles.css"]);
  expect(readFileSync(join(websiteDir, "index.html"), "utf8")).toContain('data-version="0.1.0"');

  const { context, extensionId } = await launchExtension(extensionDir);
  try {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator("body")).toContainText("0.1.0");
    const panel = await openSidePanel(context, extensionId);
    await expect(panel.locator("body")).toContainText("Purqiek");
  } finally {
    await context.close();
  }
});
