import type { BundleSelection } from "../shared/messages.js";
import type { OriginalVersion, StoredEvent, StoredResource } from "../shared/types.js";

export interface SelectableCollection {
  resources: StoredResource[];
  events: StoredEvent[];
  originals: OriginalVersion[];
}

function hostOf(url: string | undefined, fallback: string): string {
  try {
    return new URL(url ?? fallback).hostname;
  } catch {
    return "";
  }
}

function matchDomain(resource: StoredResource, domains: Set<string>): boolean {
  return domains.has(hostOf(resource.sourceUrl, resource.pageUrl));
}

/** Projects a collection to the selected resources, events and originals while keeping referential integrity. */
export function selectCollection(input: SelectableCollection, selection?: BundleSelection): SelectableCollection {
  if (!selection ||
      (!selection.resourceIds?.length && !selection.eventIds?.length && !selection.versionIds?.length &&
       !selection.sourceDomains?.length && !selection.detectionMethods?.length)) {
    return input;
  }
  const domains = new Set((selection.sourceDomains ?? []).map((domain) => domain.toLowerCase()));
  const methods = new Set(selection.detectionMethods ?? []);
  const ids = new Set(selection.resourceIds ?? []);
  let resources = input.resources.filter((resource) =>
    (!ids.size || ids.has(resource.id)) &&
    (!domains.size || matchDomain(resource, domains)) &&
    (!methods.size || methods.has(resource.detectionMethod)));
  const eventIds = new Set(selection.eventIds ?? []);
  const byEvent = eventIds.size > 0;
  const resourceById = new Map(resources.map((resource) => [resource.id, resource]));
  const events: StoredEvent[] = [];
  for (const event of input.events) {
    const wanted = byEvent ? eventIds.has(event.id) : resourceById.has(event.resourceId);
    if (!wanted) continue;
    if (!resourceById.has(event.resourceId)) {
      const extra = input.resources.find((resource) => resource.id === event.resourceId);
      if (!extra) throw new Error("INVALID_EVENT_REFERENCE");
      resourceById.set(extra.id, extra);
      resources.push(extra);
    }
    events.push(event);
  }
  if (byEvent) resources = resources.filter((resource) => events.some((event) => event.resourceId === resource.id));
  const finalResourceById = new Map(resources.map((resource) => [resource.id, resource]));
  const versionIds = new Set(selection.versionIds ?? []);
  const originals = input.originals.filter((original) =>
    finalResourceById.has(original.resourceId) && (!versionIds.size || versionIds.has(original.id)));
  return { resources, events, originals };
}