import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { inflateRawSync } from "node:zlib";
import { launchExtension, openSidePanel } from "./helpers.js";

const releaseDir = resolve(process.cwd(), process.env.PURQIEK_CANDIDATE === "1" ? "release/candidate" : "release");

function extract(zip: string) {
  const destination = mkdtempSync(join(tmpdir(), "purqiek-zip-"));
  const buffer = readFileSync(zip);
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error(`ZIP end-of-central-directory not found: ${zip}`);
  const count = buffer.readUInt16LE(eocd + 10);
  let central = buffer.readUInt32LE(eocd + 16);
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(central) !== 0x02014b50) throw new Error(`Invalid central directory: ${zip}`);
    const method = buffer.readUInt16LE(central + 10);
    const compressedSize = buffer.readUInt32LE(central + 20);
    const nameLength = buffer.readUInt16LE(central + 28);
    const extraLength = buffer.readUInt16LE(central + 30);
    const commentLength = buffer.readUInt16LE(central + 32);
    const localOffset = buffer.readUInt32LE(central + 42);
    const name = buffer.subarray(central + 46, central + 46 + nameLength).toString("utf8");
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    if (/[\\:\x00-\x1f]/.test(name) || name.split("/").some(part => !part || /[. ]$/.test(part))) throw new Error("Unsafe ZIP entry");
    if (name !== buffer.subarray(localOffset + 30, localOffset + 30 + localNameLength).toString("utf8")) throw new Error("Mismatched ZIP name");
    const target = resolve(destination, name);
    if (!target.startsWith(destination + sep) || existsSync(target)) throw new Error("Unsafe extraction target");
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, method === 8 ? inflateRawSync(raw) : raw);
    central += 46 + nameLength + extraLength + commentLength;
  }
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
