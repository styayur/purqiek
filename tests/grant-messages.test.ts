import { expect, it } from "vitest";
import { permittedRequest } from "../src/shared/messages.js";

it.each(["grant-origin", "revoke-origin"])("limits %s to exact origins from the top-level side panel", type => {
  const id = "fixture";
  const panel = { id, frameId: 0, url: "chrome-extension://fixture/sidepanel.html" };
  const message = { type, pattern: "https://calendar.example.org/*" };
  expect(permittedRequest(message, panel, id)).toBe(true);
  for (const sender of [{ ...panel, frameId: 1 }, { ...panel, id: "other" },
    { ...panel, url: "chrome-extension://fixture/popup.html" }]) {
    expect(permittedRequest(message, sender, id)).toBe(false);
  }
  expect(permittedRequest({ ...message, pattern: "https://*.example.org/*" }, panel, id)).toBe(false);
  expect(permittedRequest({ ...message, extra: true }, panel, id)).toBe(false);
});
