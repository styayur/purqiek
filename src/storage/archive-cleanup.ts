import type { RestoreRecord, StoredEvent, StoredResource, VersionInfo } from "../shared/types.js";

export interface ArchivePlan {
  resourceKeys: string[];
  eventKeys: string[];
  versionIds: string[];
  restoreIds: string[];
}

export function planArchiveDeletion(
  resources: StoredResource[], events: StoredEvent[], versions: VersionInfo[], restores: RestoreRecord[],
  targetIds: string[],
): ArchivePlan {
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  const targets = new Set(targetIds);
  for (const id of targets) {
    if (!byId.has(id)) throw new Error("INVALID_DELETE_TARGET");
  }
  return {
    resourceKeys: resources.filter((resource) => targets.has(resource.id)).map((resource) => resource.identityKey),
    eventKeys: events.filter((event) => targets.has(event.resourceId)).map((event) => event.identityKey),
    versionIds: versions.filter((version) => targets.has(version.resourceId)).map((version) => version.id),
    restoreIds: restores.filter((restore) => targets.has(restore.resourceId)).map((restore) => restore.id),
  };
}

export function planOrphanCleanup(
  resources: StoredResource[], events: StoredEvent[], versions: VersionInfo[], restores: RestoreRecord[],
): ArchivePlan {
  const known = new Set(resources.map((resource) => resource.id));
  return {
    resourceKeys: [],
    eventKeys: events.filter((event) => !known.has(event.resourceId)).map((event) => event.identityKey),
    versionIds: versions.filter((version) => !known.has(version.resourceId)).map((version) => version.id),
    restoreIds: restores.filter((restore) => !known.has(restore.resourceId)).map((restore) => restore.id),
  };
}