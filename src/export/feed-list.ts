import type { StoredResource } from "../shared/types.js";

export interface FeedListResult {
  text: string;
  count: number;
}

function labelFor(resource: StoredResource): string {
  return resource.title?.trim() || resource.sourceUrl || resource.pageUrl;
}

/** Lists discovered calendar links/feeds only. Nothing is fetched and no event is implied. */
export function buildFeedList(resources: StoredResource[]): FeedListResult {
  const feeds = resources.filter((resource) => resource.sourceUrl && resource.sourceKind === "url");
  const sorted = [...feeds].sort((a, b) => (a.sourceUrl ?? "").localeCompare(b.sourceUrl ?? ""));
  const lines: string[] = [
    "# Purqiek discovered calendar feeds",
    "# Links only; feed contents were not fetched for this list.",
    "",
    "title\tdetection\taccess\turl",
  ];
  for (const resource of sorted) {
    const detection = resource.detectionMethod;
    lines.push(`${labelFor(resource)}\t${detection}\t${resource.contentAccess}\t${resource.sourceUrl}`);
  }
  return { text: `${lines.join("\n")}\n`, count: sorted.length };
}
