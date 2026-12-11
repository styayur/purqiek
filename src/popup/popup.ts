import { VERSION } from "../shared/version.js";
import type { CollectionSummary, ExtensionResponse, ScanSummary } from "../shared/messages.js";

const status = document.getElementById("status") as HTMLParagraphElement;
const scanButton = document.getElementById("scan") as HTMLButtonElement;
const panelButton = document.getElementById("open-panel") as HTMLButtonElement;
const counts = document.getElementById("counts") as HTMLDListElement;

document.getElementById("version")!.textContent = `v${VERSION}`;

function setStatus(message: string, error = false): void {
  status.textContent = message;
  status.classList.toggle("error", error);
}

async function send<T>(message: unknown): Promise<ExtensionResponse<T>> {
  return (await chrome.runtime.sendMessage(message)) as ExtensionResponse<T>;
}

function renderCounts(summary: CollectionSummary): void {
  counts.hidden = false;
  document.getElementById("count-resources")!.textContent = String(summary.resources);
  document.getElementById("count-events")!.textContent = String(summary.events);
  document.getElementById("count-originals")!.textContent = String(summary.originals);
}

async function refresh(): Promise<void> {
  try {
    const response = await send<CollectionSummary>({ type: "get-collection" });
    if (response.ok) renderCounts(response.data);
  } catch {
    setStatus("Collection is unavailable until the extension service worker wakes up.", true);
  }
}

scanButton.addEventListener("click", async () => {
  scanButton.disabled = true;
  setStatus("Scanning the active page…");
  try {
    const response = await send<ScanSummary>({ type: "scan" });
    if (!response.ok) {
      setStatus(response.error, true);
      return;
    }
    const summary = response.data;
    renderCounts({ resources: 0, events: summary.storedEvents, originals: 0, lastScan: summary });
    const bits = [
      `${summary.resources} resource${summary.resources === 1 ? "" : "s"}`,
      `${summary.candidates} candidate${summary.candidates === 1 ? "" : "s"}`,
      `${summary.addedEvents} new / ${summary.updatedEvents} updated`,
    ];
    if (summary.conflicts > 0) bits.push(`${summary.conflicts} conflict${summary.conflicts === 1 ? "" : "s"} preserved`);
    if (summary.warnings.length > 0) bits.push(`warnings: ${summary.warnings.join(", ")}`);
    setStatus(bits.join(" · "));
    await refresh();
  } catch (error) {
    setStatus(String((error as { message?: unknown }).message ?? error), true);
  } finally {
    scanButton.disabled = false;
  }
});

panelButton.addEventListener("click", async () => {
  const currentWindow = await chrome.windows.getCurrent();
  if (currentWindow.id !== undefined) {
    await chrome.sidePanel.open({ windowId: currentWindow.id });
    globalThis.close();
  }
});

void refresh();
