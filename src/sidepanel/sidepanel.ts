import { VERSION, DISCOVERY_SCHEMA } from "../shared/version.js";
import type { ArchiveOutcomeResult, ArchiveStatsResult, BundleSelection, CollectionSummary, ExtensionResponse, FetchResourceResult, FilePayload, GrantResult, RestoreResult, RevokeResult, ScanSummary, WebcalOpenResult } from "../shared/messages.js";
import type { DetectionMethod, GrantRecord, RestoreRecord, VersionInfo, StoredEvent, StoredResource } from "../shared/types.js";
import { loadSnapshot } from "../storage/db.js";
import { buildEventsIcs } from "../export/event-ics.js";
import { buildFeedList } from "../export/feed-list.js";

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
const selectedDomains = new Set<string>();
const selectedMethods = new Set<DetectionMethod>();
const selectedForDeletion = new Set<string>();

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

async function exportRequest(
  type: "export-bundle" | "export-events" | "export-feeds" | "export-original",
  versionId?: string, includeOriginals = false, selection?: BundleSelection,
): Promise<void> {
  try {
    if (type === "export-original" && !confirm("This unredacted capture may contain credentials and personal information. Download these bytes?")) return;
    const request = type === "export-original" ? { type, versionId, confirmed: true }
      : type === "export-bundle" ? (selection ? { type, includeOriginals, selection } : { type, includeOriginals }) : { type };
    const response = await send<FilePayload>(request);
    if (!response.ok) {
      setStatus(response.error, true);
      return;
    }
    savePayload(response.data);
    setStatus(`Saved ${response.data.filename}`);
  } catch {
    setStatus("Download failed. Try again from the collection.", true);
  }
}

async function restoreVersionTo(resource: StoredResource, version: VersionInfo): Promise<void> {
  if (!confirm(`Mark "${resource.title ?? "resource"}" as captured by the selected version (SHA-256 ${version.sha256.slice(0, 16)}…)? History is kept and nothing is deleted.`)) return;
  const response = await send<RestoreResult>({ type: "restore-version", resourceId: resource.id, versionId: version.id });
  setStatus(response.ok
    ? `Restored. Current capture is now SHA-256 ${response.data.restore.after.slice(0, 16)}…`
    : response.error, !response.ok);
}

function versionButton(resource: StoredResource | undefined, version: VersionInfo, current: boolean): HTMLElement {
  const label = version.captureKind === "http-response" ? "HTTP response" :
    version.captureKind === "dom-text" ? "DOM text snapshot" : "Legacy bytes";
  const download = element("button", { className: "small", text: `Download ${label}${current ? " (current)" : ""}` });
  download.addEventListener("click", () => void exportRequest("export-original", version.id));
  const controls = element("div", { className: "row" }, [download]);
  if (resource && !current) {
    const restore = element("button", { className: "small", text: "Restore as current" });
    restore.addEventListener("click", () => void restoreVersionTo(resource, version));
    controls.append(restore);
  }
  return element("div", {}, [
    controls,
    element("div", { className: "muted", text: `${version.capturedAt ?? "Capture time unknown"} · ${version.size} bytes` }),
    element("div", { className: "muted mono", text: `SHA-256 ${version.sha256}` }),
  ]);
}

type WebcalState = "discovered" | "can-open" | "can-read" | "archived";

function webcalState(resource: StoredResource): WebcalState {
  if (resource.currentVersionId) return "archived";
  if (resource.contentAccess === "read" || resource.contentAccess === "parsed") return "can-read";
  return resource.webcalState ?? "discovered";
}

function webcalOpenLink(resource: StoredResource): HTMLElement | null {
  if (resource.detectionMethod !== "webcal-link") return null;
  if (!resource.sourceUrl || resource.sensitiveUrl || !resource.sourceUrl.startsWith("webcal:")) return null;
  const link = element("a", {
    className: "small", text: "Open in calendar app",
    attrs: { href: resource.sourceUrl, target: "_blank", rel: "noopener noreferrer" },
  });
  link.addEventListener("click", () => {
    void send<WebcalOpenResult>({ type: "open-webcal", resourceId: resource.id }).then((response) => {
      setStatus(response.ok ? "Opening is delegated to your system. Archived copies stay in the collection." : response.error, !response.ok);
    });
  });
  return link;
}

async function grantAndFetch(resource: StoredResource, pattern: string): Promise<void> {
  setStatus(`Requesting access to ${pattern.slice(0, -2)}…`);
  let granted = false;
  try {
    granted = await chrome.permissions.request({ origins: [pattern] });
  } catch {
    setStatus("The permission prompt is unavailable.", true);
    return;
  }
  if (!granted) {
    setStatus(`Access to ${pattern.slice(0, -2)} was not granted.`, true);
    return;
  }
  const response = await send<GrantResult>({ type: "grant-origin", pattern });
  if (!response.ok) {
    setStatus(response.error, true);
    return;
  }
  await fetchResource(resource);
}

async function fetchResource(resource: StoredResource): Promise<void> {
  const response = await send<FetchResourceResult>({ type: "fetch-resource", resourceId: resource.id });
  if (!response.ok) {
    setStatus(response.error, true);
    return;
  }
  const sha = response.data.sha256?.slice(0, 16);
  setStatus(`Archived "${resource.title ?? "resource"}": ${response.data.size} bytes${sha ? ` · sha256 ${sha}…` : ""}.`);
}

async function revokeAccess(pattern: string): Promise<void> {
  const response = await send<RevokeResult>({ type: "revoke-origin", pattern });
  setStatus(response.ok ? "Origin access revoked. Archived copies stay in the collection." : response.error, !response.ok);
}

async function deleteSelectedResources(): Promise<void> {
  if (selectedForDeletion.size === 0) return;
  if (!confirm(`Delete ${selectedForDeletion.size} resource(s), their events and all stored originals? This cannot be undone.`)) return;
  const response = await send<ArchiveOutcomeResult>({ type: "delete-resources", resourceIds: [...selectedForDeletion] });
  if (!response.ok) {
    setStatus(response.error, true);
    return;
  }
  const { removed, stats } = response.data;
  selectedForDeletion.clear();
  setStatus(`Deleted ${removed.resources} resources, ${removed.events} events, ${removed.versions} versions. ${stats.resources} resources remain.`);
}

function usageLine(stats: ArchiveStatsResult): string {
  const orphans = stats.orphanEvents + stats.orphanVersions + stats.orphanRestores;
  return `${stats.resources} resources · ${stats.events} events · ${stats.versions} versions · ${stats.bytes} bytes stored` +
    (orphans ? ` · ${orphans} orphaned record(s)` : "");
}

function grantControls(resource: StoredResource, grantedOrigins: Set<string>): HTMLElement | null {
  const source = resource.sourceUrl;
  if (!source || resource.sensitiveUrl || !/^https?:\/\//i.test(source)) return null;
  if (!["not-read", "error", "inaccessible", "awaiting-permission"].includes(resource.contentAccess)) return null;
  let origin: string;
  try {
    origin = new URL(source).origin;
  } catch {
    return null;
  }
  let pageOrigin: string | null = null;
  try {
    pageOrigin = new URL(resource.pageUrl).origin;
  } catch {
    pageOrigin = null;
  }
  const pattern = `${origin}/*`;
  const granted = grantedOrigins.has(origin);
  const controls = element("div", { className: "row" });
  if (granted || pageOrigin === origin) {
    const fetchNow = element("button", { className: "small", text: "Fetch now", attrs: { type: "button" } });
    fetchNow.addEventListener("click", () => void fetchResource(resource));
    controls.append(fetchNow);
  }
  if (granted) {
    const revoke = element("button", { className: "small danger", text: "Revoke access", attrs: { type: "button" } });
    revoke.addEventListener("click", () => void revokeAccess(pattern));
    controls.append(revoke);
  } else if (pageOrigin !== origin) {
    const grant = element("button", { className: "small", text: "Grant access", attrs: { type: "button" } });
    grant.addEventListener("click", () => void grantAndFetch(resource, pattern));
    controls.append(grant);
  }
  return controls;
}

function resourceRows(resources: StoredResource[], originals: Map<string, VersionInfo[]>, grantedOrigins: Set<string>): HTMLTableRowElement[] {
  return resources.map((resource) => {
    const select = element("input", { attrs: { type: "checkbox", "aria-label": "Select for deletion", ...(selectedForDeletion.has(resource.id) ? { checked: "" } : {}) } });
    select.addEventListener("change", () => {
      if (selectedForDeletion.has(resource.id)) selectedForDeletion.delete(resource.id);
      else selectedForDeletion.add(resource.id);
    });
    let domain = "";
    try {
      domain = new URL(resource.sourceUrl ?? resource.pageUrl).hostname;
    } catch {
      domain = "";
    }
    const title = element("div", {}, [
      element("div", { text: resource.title ?? "(untitled resource)" }),
      element("div", { className: "muted", text: `${resource.resourceType} · ${resource.detectionMethod}${domain ? " · " + domain : ""}` }),
    ]);
    const access = element("div", {}, [badge(resource.contentAccess, resource.contentAccess === "parsed" ? "ok" : resource.contentAccess === "inaccessible" || resource.contentAccess === "error" ? "bad" : undefined)]);
    if (resource.sensitiveUrl) access.append(badge("sensitive URL", "warn"));
    if (resource.detectionMethod === "webcal-link") access.append(badge(`webcal ${webcalState(resource)}`, webcalState(resource) === "can-open" ? "ok" : undefined));
    if (resource.contentChangedAt) access.append(element("div", { className: "muted", text: `content changed ${resource.contentChangedAt}` }));
    if (resource.lastFailure) {
      const code = resource.lastFailure.httpStatus ? `${resource.lastFailure.code} (${resource.lastFailure.httpStatus})` : resource.lastFailure.code;
      access.append(badge(code, resource.lastFailure.retryable ? "warn" : "bad"));
    }
    if (resource.sha256) access.append(element("div", { className: "mono muted", text: `sha256 ${resource.sha256.slice(0, 16)}…` }));
    const source = element("div", { className: "url" });
    if (resource.sourceUrl && !resource.sensitiveUrl && /^(?:https?|webcal):\/\//i.test(resource.sourceUrl)) {
      source.append(element("a", { text: resource.sourceUrl, attrs: { href: resource.sourceUrl, target: "_blank", rel: "noopener noreferrer" } }));
    } else {
      source.append(element("span", { className: "muted", text: resource.sourceUrl ?? resource.pageUrl }));
    }
    const coverage = resource.coverageRecord
      ? element("div", { className: "muted", text: `${resource.coverageRecord.scope} — ${resource.coverageRecord.basis}` })
      : element("span", { className: "muted", text: "unknown" });
    source.append(coverage);
    const versionCount = originals.get(resource.id)?.length ?? 0;
    source.append(element("div", { className: "muted", text: `${versionCount} version${versionCount === 1 ? "" : "s"} · first ${resource.firstSeen} · last ${resource.lastSeen}` }));
    if (resource.diagnosticCodes?.length) {
      source.append(element("ul", { className: "list" }, resource.diagnosticCodes.map((code) => element("li", { text: code }))));
    }
    const actions = element("div", { className: "row" });
    const versions = originals.get(resource.id);
    if (versions?.length) {
      for (const version of versions) actions.append(versionButton(resource, version, version.id === resource.currentVersionId));
    } else {
      actions.append(element("span", { className: "muted", text: "no stored bytes" }));
    }
    const controls = grantControls(resource, grantedOrigins);
    const openWebcal = webcalOpenLink(resource);
    if (openWebcal) actions.append(openWebcal);
    if (controls) actions.append(controls);
    return row([select, title, access, source, actions]);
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

function filterBox(options: Array<{ value: string; label: string; selected: boolean }>, onToggle: (value: string) => void): HTMLElement {
  const box = element("div", { className: "filters" });
  for (const option of options) {
    const input = element("input", { attrs: { type: "checkbox", ...(option.selected ? { checked: "" } : {}) } });
    input.addEventListener("change", () => onToggle(option.value));
    box.append(element("label", {}, [input, document.createTextNode(` ${option.label}`)]));
  }
  return box;
}

function exportView(resources: StoredResource[], events: StoredEvent[]): HTMLElement {
  const available = resources.filter((resource) => resource.currentVersionId).length;
  const ics = buildEventsIcs(events, { now: new Date().toISOString() });
  const feeds = buildFeedList(resources);
  const cards: HTMLElement[] = [];

  const domains = [...new Set(resources.map((resource) => {
    try {
      return new URL(resource.sourceUrl ?? resource.pageUrl).hostname;
    } catch {
      return "";
    }
  }).filter(Boolean))].sort();
  const methods = [...new Set(resources.map((resource) => resource.detectionMethod))].sort();
  const domainFilters = filterBox(
    domains.map((domain) => ({ value: domain, label: domain, selected: selectedDomains.has(domain) })),
    (value) => selectedDomains.has(value) ? selectedDomains.delete(value) : selectedDomains.add(value),
  );
  const methodFilters = filterBox(
    methods.map((method) => ({ value: method, label: method, selected: selectedMethods.has(method) })),
    (value) => {
      const method = value as DetectionMethod;
      if (selectedMethods.has(method)) selectedMethods.delete(method);
      else selectedMethods.add(method);
    },
  );

  const bundleCard = element("section", { className: "card" }, [
    element("h3", { text: "Discovery Bundle" }),
    element("p", {
      text: `${DISCOVERY_SCHEMA} · ${resources.length} resources · ${events.length} event candidates. Original bytes are excluded by default.`,
    }),
  ]);
  if (domains.length) {
    bundleCard.append(element("p", { className: "muted", text: "Include only these source domains:" }), domainFilters);
  }
  if (methods.length) {
    bundleCard.append(element("p", { className: "muted", text: "Include only these detection methods:" }), methodFilters);
  }
  const include = element("input", { attrs: { type: "checkbox" } });
  if (available) {
    bundleCard.append(element("label", {}, [
      include, document.createTextNode(` Include unredacted current captures (${available}). These may contain credentials and personal information.`),
    ]));
  }
  const bundleButton = element("button", { className: "primary", text: "Download bundle JSON" });
  bundleButton.addEventListener("click", () => {
    const selection: BundleSelection = {};
    if (selectedDomains.size) selection.sourceDomains = [...selectedDomains];
    if (selectedMethods.size) selection.detectionMethods = [...selectedMethods];
    void exportRequest("export-bundle", undefined, include.checked, Object.keys(selection).length ? selection : undefined);
  });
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
        ics.excluded.map((item) => element("li", { text: `${item.id} — ${item.code} — ${item.reason}` })),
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

  const archiveCard = element("section", { className: "card" }, [
    element("h3", { text: "Batch archive management" }),
    element("p", { className: "muted", text: "Storage covers resources, events, archived versions and restore records." }),
  ]);
  const usage = element("p", { className: "muted", text: "Storage usage not loaded." });
  const usageButton = element("button", { text: "Show storage usage" });
  usageButton.addEventListener("click", () => {
    void send<ArchiveStatsResult>({ type: "storage-usage" }).then((response) => {
      if (!response.ok) usage.textContent = response.error;
      else usage.textContent = usageLine(response.data);
    });
  });
  const orphanButton = element("button", { text: "Remove orphaned records" });
  orphanButton.addEventListener("click", () => {
    if (!confirm("Remove records whose resource no longer exists? This cannot be undone.")) return;
    void send<ArchiveOutcomeResult>({ type: "cleanup-orphans" }).then((response) => {
      if (!response.ok) setStatus(response.error, true);
      else {
        const { removed, stats } = response.data;
        setStatus(`Removed ${removed.events} orphan events, ${removed.versions} orphan versions, ${removed.restores} orphan restore records.`);
        usage.textContent = usageLine(stats);
      }
    });
  });
  archiveCard.append(usage, element("div", { className: "row" }, [usageButton, orphanButton]));

  cards.push(bundleCard, icsCard, feedCard, archiveCard);
  if (statusMessage) cards.unshift(notice(statusMessage.text, statusMessage.error ? "bad" : undefined));
  return element("div", { className: "export-grid" }, cards);
}

function setActive(tab: Tab): void {
  activeTab = tab;
  for (const [name, button] of Object.entries(tabs)) button.setAttribute("aria-selected", String(name === tab));
  void render();
}

let revision = 0;
async function render(): Promise<void> {
  const requested = ++revision;
  let resources: StoredResource[] = [];
  let events: StoredEvent[] = [];
  let originals: VersionInfo[] = [];
  let unlinked = 0;
  let grants: GrantRecord[] = [];
  let restores: RestoreRecord[] = [];
  try {
    const collection = await loadSnapshot();
    if (requested !== revision) return;
    resources = collection.resources;
    events = collection.events;
    originals = collection.versions;
    unlinked = collection.unlinked;
    grants = collection.grants;
    restores = [...collection.restores].sort((a, b) => b.at.localeCompare(a.at));
  } catch {
    if (requested === revision) view.replaceChildren(notice("Collection unavailable. Close other Purqiek views and retry.", "bad"));
    return;
  }
  const originalByResource = new Map<string, VersionInfo[]>();
  const nodes: Node[] = [];
  if (unlinked) nodes.push(notice(`${unlinked} legacy events had ambiguous references. They remain local and are excluded from exports.`, "warn"));
  for (const version of originals) {
    if (version.captureKind === "legacy-unknown") {
      nodes.push(notice("Unlinked legacy capture. Its source could not be verified.", "warn"), versionButton(undefined, version, false));
      continue;
    }
    const group = originalByResource.get(version.resourceId) ?? [];
    group.push(version);
    originalByResource.set(version.resourceId, group);
  }
  if (statusMessage && activeTab !== "exports") nodes.push(notice(statusMessage.text, statusMessage.error ? "bad" : undefined));
  if (activeTab === "resources") {
    for (const grant of grants) {
      const button = element("button", { text: "Revoke access to " + grant.origin, attrs: { type: "button" } });
      button.addEventListener("click", () => void revokeAccess(grant.origin + "/*"));
      nodes.push(button);
    }
  }
  if (resources.length === 0 && events.length === 0) {
    nodes.push(empty("Nothing collected yet. Open a public page with an event listing and use “Scan this page”."));
  } else if (activeTab === "resources") {
    nodes.push(notice(`${resources.length} resources across ${new Set(resources.map((resource) => resource.pageUrl)).size} pages. Links marked not-read were discovered but not downloaded.`));
    if (selectedForDeletion.size) {
      const deleteButton = element("button", { className: "danger", text: `Delete selected (${selectedForDeletion.size})` });
      deleteButton.addEventListener("click", () => void deleteSelectedResources());
      nodes.push(element("div", { className: "row" }, [deleteButton]));
    }
    nodes.push(table(["", "Resource", "Access", "Source & coverage", "Actions"], resourceRows(resources, originalByResource, new Set(grants.map((grant) => grant.origin)))));
    if (restores.length) {
      const titleByResource = new Map(resources.map((resource) => [resource.id, resource.title ?? "(untitled resource)"]));
      nodes.push(notice(`${restores.length} restore record${restores.length === 1 ? "" : "s"}. Restores keep history and never delete bytes.`));
      nodes.push(
        element(
          "ul",
          { className: "list" },
          restores.map((restore) => element("li", {
            text: `${restore.at} — ${titleByResource.get(restore.resourceId) ?? restore.resourceId} — ${restore.before?.slice(0, 16) ?? "(no prior)"}… → ${restore.after.slice(0, 16)}…`,
          })),
        ),
      );
    }
  } else if (activeTab === "events") {
    const conflicts = events.filter((event) => event.conflict).length;
    nodes.push(notice(`${events.length} event candidates.${conflicts > 0 ? ` ${conflicts} preserved conflict versions.` : ""} Times are shown exactly as found; nothing is normalized to UTC.`));
    const search = element("input", { attrs: { type: "search", placeholder: "Title, UID or date", "aria-label": "Find events" } });
    const conflictsOnly = element("input", { attrs: { type: "checkbox" } });
    const count = element("span", { className: "muted" });
    const results = element("div");
    const more = element("button", { text: "Show more" });
    let limit = 40;
    function update(): void {
      const query = search.value.trim().toLowerCase();
      const matches = events.filter(event => (!conflictsOnly.checked || event.conflict) &&
        (!query || [event.title, event.uid, event.start?.value].some(value => value?.toLowerCase().includes(query))));
      count.textContent = Math.min(matches.length, limit) + " of " + matches.length + " events";
      results.replaceChildren(matches.length ? table(["Event", "Start", "Status", "Source"], eventRows(matches.slice(0, limit))) : empty("No matching events"));
      more.hidden = matches.length <= limit;
    }
    more.addEventListener("click", () => { limit += 40; update(); });
    for (const field of [search, conflictsOnly]) field.addEventListener("input", () => { limit = 40; update(); });
    nodes.push(element("div", { className: "event-search" }, [search, element("label", {}, [conflictsOnly, document.createTextNode(" Conflicts only")]), count]), results, more);
    update();
  } else {
    nodes.push(exportView(resources, events));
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
  } catch {
    setStatus("Scan failed. Reopen the extension and try again.", true);
  } finally {
    scanButton.disabled = false;
  }
});

clearButton.addEventListener("click", async () => {
  const collection = await loadSnapshot();
  const total = collection.resources.length + collection.events.length + collection.versions.length + collection.unlinked;
  if (total === 0) {
    setStatus("The collection is already empty.");
    return;
  }
  if (!confirm(`Delete ${collection.resources.length} resources, ${collection.events.length + collection.unlinked} events and all stored originals? This cannot be undone.`)) return;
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
