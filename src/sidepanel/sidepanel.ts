import { VERSION, DISCOVERY_SCHEMA } from "../shared/version.js";
import type { CollectionSummary, ExtensionResponse, FilePayload, ScanSummary } from "../shared/messages.js";
import type { OriginalRecord, StoredEvent, StoredResource } from "../shared/types.js";
import { loadCollection, loadOriginals } from "../storage/db.js";
import { buildEventsIcs } from "../export/event-ics.js";
import { buildFeedList } from "../export/feed-list.js";
import { buildDiscoveryBundle } from "../export/discovery-bundle.js";

const view = document.getElementById("view") as HTMLElement;
const scanButton = document.getElementById("scan") as HTMLButtonElement;
const clearButton = document.getElementById("clear") as HTMLButtonElement;
const tabs = {
  resources: document.getElementById("tab-resources") as HTMLButtonElement,
  events: document.getElementById("tab-events") as HTMLButtonElement,
  exports: document.getElementById("tab-exports") as HTMLButtonElement,
};

document.getElementById("version")!.textContent = `v${VERSION} · ${DISCOVERY_SCHEMA}`;

type Tab = keyof typeof tabs;
let activeTab: Tab = "resources";
let statusMessage: { text: string; error: boolean } | null = null;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: { className?: string; text?: string; attrs?: Record<string, string> } = {},
  children: Node[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  for (const [name, value] of Object.entries(options.attrs ?? {})) node.setAttribute(name, value);
  for (const child of children) node.append(child);
  return node;
}

function badge(text: string, kind?: "ok" | "warn" | "bad"): HTMLSpanElement {
  return element("span", { className: kind ? `badge ${kind}` : "badge", text });
}

function notice(text: string, kind?: "warn" | "bad"): HTMLDivElement {
  return element("div", { className: kind ? `notice ${kind}` : "notice", text });
}

function empty(text: string): HTMLDivElement {
  return element("div", { className: "empty", text });
}

function table(headers: string[], rows: HTMLTableRowElement[]): HTMLTableElement {
  const thead = element("thead", {}, [element("tr", {}, headers.map((label) => element("th", { text: label })))]);
  return element("table", {}, [thead, element("tbody", {}, rows)]);
}

function row(cells: Array<string | Node>, className?: string): HTMLTableRowElement {
  const tr = element("tr", className ? { className } : {});
  for (const cell of cells) {
    const td = element("td");
    if (typeof cell === "string") td.textContent = cell;
    else td.append(cell);
    tr.append(td);
  }
  return tr;
}

async function send<T>(message: unknown): Promise<ExtensionResponse<T>> {
  return (await chrome.runtime.sendMessage(message)) as ExtensionResponse<T>;
}

function setStatus(text: string, error = false): void {
  statusMessage = { text, error };
  render();
}

function savePayload(payload: FilePayload): void {
  const binary = atob(payload.base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const url = URL.createObjectURL(new Blob([bytes], { type: payload.mime }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = payload.filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function exportRequest(type: "export-bundle" | "export-events" | "export-feeds" | "export-original", resourceId?: string): Promise<void> {
  try {
    const response = await send<FilePayload>(type === "export-original" ? { type, resourceId: resourceId! } : { type });
    if (!response.ok) {
      setStatus(response.error, true);
      return;
    }
    savePayload(response.data);
    setStatus(`Saved ${response.data.filename}`);
  } catch (error) {
    setStatus(String((error as { message?: unknown }).message ?? error), true);
  }
}

function resourceRows(resources: StoredResource[], originals: Map<string, OriginalRecord>): HTMLTableRowElement[] {
  return resources.map((resource) => {
    const title = element("div", {}, [
      element("div", { text: resource.title ?? "(untitled resource)" }),
      element("div", { className: "muted", text: `${resource.resourceType} · ${resource.detectionMethod}` }),
    ]);
    const access = element("div", {}, [badge(resource.contentAccess, resource.contentAccess === "parsed" ? "ok" : resource.contentAccess === "inaccessible" || resource.contentAccess === "error" ? "bad" : undefined)]);
    if (resource.sensitiveUrl) access.append(badge("sensitive URL", "warn"));
    if (resource.sha256) access.append(element("div", { className: "mono muted", text: `sha256 ${resource.sha256.slice(0, 16)}…` }));
    const source = element("div", { className: "url" });
    if (resource.sourceUrl) {
      source.append(element("a", { text: resource.sourceUrl, attrs: { href: resource.sourceUrl, target: "_blank", rel: "noopener noreferrer" } }));
    } else {
      source.append(element("span", { className: "muted", text: resource.pageUrl }));
    }
    const coverage = resource.coverageRecord
      ? element("div", { className: "muted", text: `${resource.coverageRecord.scope} — ${resource.coverageRecord.basis}` })
      : element("span", { className: "muted", text: "unknown" });
    source.append(coverage);
    if (resource.diagnosticCodes?.length) {
      source.append(element("ul", { className: "list" }, resource.diagnosticCodes.map((code) => element("li", { text: code }))));
    }
    const actions = element("div", { className: "row" });
    if (originals.has(resource.id)) {
      const button = element("button", { className: "small", text: "Original ICS" });
      button.addEventListener("click", () => void exportRequest("export-original", resource.id));
      actions.append(button);
    } else {
      actions.append(element("span", { className: "muted", text: "no stored bytes" }));
    }
    return row([title, access, source, actions]);
  });
}

function eventRows(events: StoredEvent[]): HTMLTableRowElement[] {
  return events.map((event) => {
    const title = element("div", {}, [
      element("div", { text: event.title ?? "(untitled event)" }),
      element("div", { className: "muted mono", text: event.uid ? `UID ${event.uid}` : "no UID in source" }),
    ]);
    const start = event.start
      ? element("div", {}, [
          element("div", { className: "mono", text: event.start.value }),
          element("div", { className: "muted", text: `${event.start.kind} · ${event.timeSemantics}${event.start.timezone ? ` · ${event.start.timezone}` : ""}` }),
        ])
      : element("span", { className: "muted", text: "no start" });
    const status = element("div", {}, [badge(event.status, event.status === "cancelled" ? "bad" : undefined)]);
    if (event.conflict) status.append(badge("conflict preserved", "warn"));
    if (event.recurrenceId) status.append(element("div", { className: "muted mono", text: `RID ${event.recurrenceId}` }));
    const source = element("div", {}, [
      element("div", { text: event.pageTitle ?? event.sources[0] ?? "" }),
      element("div", { className: "muted mono", text: event.sources[0] ?? "" }),
    ]);
    if (event.warnings.length > 0) {
      const list = element("ul", { className: "list" }, event.warnings.map((warning) => element("li", { text: warning })));
      source.append(list);
    }
    return row([title, start, status, source], event.conflict ? "conflict" : undefined);
  });
}

function exportView(resources: StoredResource[], events: StoredEvent[], originals: OriginalRecord[]): HTMLElement {
  const bundle = buildDiscoveryBundle({ resources, events, originals, createdAt: new Date().toISOString() });
  const ics = buildEventsIcs(events, { now: new Date().toISOString() });
  const feeds = buildFeedList(resources);
  const cards: HTMLElement[] = [];

  const bundleCard = element("section", { className: "card" }, [
    element("h3", { text: "Discovery Bundle" }),
    element("p", {
      text: `${DISCOVERY_SCHEMA} · ${bundle.resources.length} resources · ${bundle.eventCandidates.length} event candidates · ${bundle.evidence.length} evidence items · ${bundle.originals.length} originals.`,
    }),
  ]);
  if (bundle.originals.length === 0) {
    bundleCard.append(element("p", { className: "muted", text: "No original bytes are stored yet; the bundle contains discovered links and structured-data candidates only." }));
  }
  const bundleButton = element("button", { className: "primary", text: "Download bundle JSON" });
  bundleButton.addEventListener("click", () => void exportRequest("export-bundle"));
  bundleCard.append(element("div", { className: "row" }, [bundleButton]));

  const icsCard = element("section", { className: "card" }, [
    element("h3", { text: "Collected events (ICS)" }),
    element("p", { text: `${ics.included.length} event${ics.included.length === 1 ? "" : "s"} exportable · ${ics.excluded.length} excluded with reasons.` }),
  ]);
  if (ics.excluded.length > 0) {
    icsCard.append(
      element(
        "ul",
        { className: "list" },
        ics.excluded.slice(0, 12).map((item) => element("li", { text: `${item.code}: ${item.reason}` })),
      ),
    );
  }
  const icsButton = element("button", { text: "Download events ICS" });
  icsButton.addEventListener("click", () => void exportRequest("export-events"));
  icsCard.append(element("div", { className: "row" }, [icsButton]));

  const feedCard = element("section", { className: "card" }, [
    element("h3", { text: "Feed list" }),
    element("p", { text: `${feeds.count} discovered calendar link${feeds.count === 1 ? "" : "s"}. Links only; contents are not fetched for this list.` }),
  ]);
  const feedButton = element("button", { text: "Download feed list" });
  feedButton.addEventListener("click", () => void exportRequest("export-feeds"));
  feedCard.append(element("div", { className: "row" }, [feedButton]));

  cards.push(bundleCard, icsCard, feedCard);
  if (statusMessage) cards.unshift(notice(statusMessage.text, statusMessage.error ? "bad" : undefined));
  return element("div", { className: "export-grid" }, cards);
}

function setActive(tab: Tab): void {
  activeTab = tab;
  for (const [name, button] of Object.entries(tabs)) button.setAttribute("aria-selected", String(name === tab));
  void render();
}

async function render(): Promise<void> {
  let resources: StoredResource[] = [];
  let events: StoredEvent[] = [];
  let originals: OriginalRecord[] = [];
  try {
    const collection = await loadCollection();
    resources = collection.resources;
    events = collection.events;
    originals = await loadOriginals();
  } catch (error) {
    view.replaceChildren(notice(`Collection could not be opened: ${String((error as { message?: unknown }).message ?? error)}`, "bad"));
    return;
  }
  const originalByResource = new Map(originals.map((original) => [original.resourceId, original]));
  const nodes: Node[] = [];
  if (statusMessage && activeTab !== "exports") nodes.push(notice(statusMessage.text, statusMessage.error ? "bad" : undefined));
  if (resources.length === 0 && events.length === 0) {
    nodes.push(empty("Nothing collected yet. Open a public page with an event listing and use “Scan this page”."));
  } else if (activeTab === "resources") {
    nodes.push(notice(`${resources.length} resources across ${new Set(resources.map((resource) => resource.pageUrl)).size} pages. Links marked not-read were discovered but not downloaded.`));
    nodes.push(table(["Resource", "Access", "Source & coverage", "Actions"], resourceRows(resources, originalByResource)));
  } else if (activeTab === "events") {
    const conflicts = events.filter((event) => event.conflict).length;
    nodes.push(notice(`${events.length} event candidates.${conflicts > 0 ? ` ${conflicts} preserved conflict versions.` : ""} Times are shown exactly as found; nothing is normalized to UTC.`));
    nodes.push(table(["Event", "Start", "Status", "Source"], eventRows(events)));
  } else {
    nodes.push(exportView(resources, events, originals));
  }
  view.replaceChildren(...nodes);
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
    setStatus(
      `Scanned ${summary.pageUrl}: ${summary.resources} resources, ${summary.candidates} candidates, ${summary.conflicts} conflicts preserved.`,
    );
  } catch (error) {
    setStatus(String((error as { message?: unknown }).message ?? error), true);
  } finally {
    scanButton.disabled = false;
  }
});

clearButton.addEventListener("click", async () => {
  const collection = await loadCollection();
  const total = collection.resources.length + collection.events.length;
  if (total === 0) {
    setStatus("The collection is already empty.");
    return;
  }
  if (!confirm(`Delete ${collection.resources.length} resources, ${collection.events.length} events and all stored originals? This cannot be undone.`)) return;
  const response = await send<CollectionSummary>({ type: "clear" });
  setStatus(response.ok ? "Collection cleared." : response.error, !response.ok);
});

tabs.resources.addEventListener("click", () => setActive("resources"));
tabs.events.addEventListener("click", () => setActive("events"));
tabs.exports.addEventListener("click", () => setActive("exports"));

chrome.runtime.onMessage.addListener((message: { type?: string }) => {
  if (message.type === "collection-changed") void render();
});

void render();
