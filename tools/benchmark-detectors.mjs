import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { build, version } from "esbuild";
import { JSDOM } from "jsdom";

if (!global.gc) {
  const report = execFileSync(process.execPath, [
    "--expose-gc", "--max-old-space-size=768", fileURLToPath(import.meta.url), ...process.argv.slice(2),
  ], { timeout: 180_000, windowsHide: true });
  process.stdout.write(report);
  process.exit(0);
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", windowsHide: true });
const sha256 = (source) => createHash("sha256").update(source).digest("hex");
const revisions = { baseline: git("rev-parse", process.argv.includes("--before-optimization") ? "a961f39" : "79017ee").trim(), candidate: git("rev-parse", "HEAD").trim() };
const now = "2026-01-01T00:00:00.000Z";
const seed = 20261212;
let state = seed;
function token() {
  state = (Math.imul(1664525, state) + 1013904223) >>> 0;
  return state.toString(16).padStart(8, "0");
}

// Resolve each revision directly from its Git tree. No checkout, generated
// scripts on disk, live URLs, persistent profiles or external runtime imports.
async function loadRevision(revision) {
  const sources = ["detectors/detect", "storage/merge", "export/discovery-bundle"];
  const entry = sources.map((name) => 'export * from "./src/' + name + '.js";').join("\n");
  const result = await build({
    bundle: true, platform: "browser", target: "es2022", format: "esm", write: false,
    stdin: { contents: entry, sourcefile: "bench-entry.ts" },
    plugins: [{
      name: "revision",
      setup(builder) {
        builder.onResolve({ filter: /^\./ }, ({ importer, path }) => {
          const target = posix.join(posix.dirname(importer), path).replace(/\.js$/, ".ts");
          assert.match(target, /^src\/[\w./-]+\.ts$/);
          return { path: target, namespace: "git" };
        });
        builder.onLoad({ filter: /.*/, namespace: "git" }, ({ path }) => ({
          contents: git("show", revision + ":" + path), loader: "ts",
        }));
      },
    }],
  });
  const output = result.outputFiles[0].contents;
  const api = await import("data:text/javascript;base64," + Buffer.from(output).toString("base64"));
  return { api, sha256: sha256(output) };
}

const builds = { baseline: await loadRevision(revisions.baseline), candidate: await loadRevision(revisions.candidate) };
const context = { pageUrl: "https://example.org/calendar", pageTitle: "Generated", scannedAt: now };
const round = (value) => Math.round(value * 100) / 100;
const median = (numbers) => [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)];
const pairs = 5;
function measure(fn) {
  global.gc();
  const before = process.memoryUsage().heapUsed;
  const cpu = process.cpuUsage();
  const start = performance.now();
  const result = fn();
  const elapsed = performance.now() - start;
  const { user, system } = process.cpuUsage(cpu);
  const after = process.memoryUsage().heapUsed;
  return { result, elapsed, cpuMs: (user + system) / 1000, heapDelta: after - before };
}

function compare(run, summarize) {
  const samples = { baseline: [], candidate: [] };
  const outputs = {};
  const runOne = (label) => run(builds[label].api);
  for (const label of Object.keys(samples)) outputs[label] = summarize(runOne(label));
  for (let i = 0; i < pairs; i++) {
    for (const label of i % 2 ? ["candidate", "baseline"] : ["baseline", "candidate"]) {
      const { result, ...measurement } = measure(() => runOne(label));
      assert.deepEqual(summarize(result), outputs[label], "Nonrepeatable workload " + label);
      samples[label].push(measurement);
    }
  }
  function stats(label) {
    const rows = samples[label];
    return {
      medianWallMs: round(median(rows.map((row) => row.elapsed))),
      maxWallMs: round(Math.max(...rows.map((row) => row.elapsed))),
      medianCpuMs: round(median(rows.map((row) => row.cpuMs))),
      medianHeapDeltaBytes: median(rows.map((row) => row.heapDelta)),
      output: outputs[label],
    };
  }
  const baseline = stats("baseline");
  const candidate = stats("candidate");
  return { baseline, candidate, candidateMinusBaselineMs: round(candidate.medianWallMs - baseline.medianWallMs) };
}

function scan(html, repetitions = 1) {
  const dom = new JSDOM(html, { url: context.pageUrl });
  const doc = dom.window.document;
  try {
    const result = compare((api) => {
      let collection = { resources: [], events: [] };
      let payload;
      for (let i = 0; i < repetitions; i++) {
        ({ payload } = api.detectDocument(doc, context));
        if (repetitions > 1) collection = api.mergeScan(payload, collection, now).collection;
      }
      return { payload, collection };
    }, ({ payload, collection }) => ({
      resources: payload.resources.length, candidates: payload.candidates.length,
      partial: payload.stats.limitReached, warnings: payload.warnings.map((warning) => warning.code),
      ...(repetitions > 1 ? { storedEvents: collection.events.length } : {}),
    }));
    return { htmlBytes: Buffer.byteLength(html), elements: doc.querySelectorAll("*").length,
      repetitions, inputSha256: sha256(html), ...result };
  } finally {
    dom.window.close();
  }
}

const rows = (count, make) => Array.from({ length: count }, (_, index) => make(index));
const largeDOM = scan(rows(12000, (i) => i % 100
  ? "<div><span>" + token() + "</span></div>"
  : '<div class="h-event"><span class="p-name">' + token() + '</span><time class="dt-start" datetime="2026-01-02"></time></div>').join(""));
const graph = JSON.stringify({ "@graph": rows(400, (i) => ({
  "@type": "Event", identifier: "id-" + i, name: "Event " + token(), startDate: "2026-02-12T08:00:00Z",
  description: token().repeat(132),
})) });
const json = (script) => '<script type="application/ld+json">' + script + "</script>";
const largeJSON = scan(json(graph));
const overBudgetJSON = scan(json(graph.padEnd(512 * 1024 + 1, " ")));
const manyLinks = scan(rows(5000, (i) => '<a href="/' + i + "-" + token() + '.ics">Calendar</a>').join(""));
const repeatedScans = scan(json(graph), 6);

function bundleInput() {
  const resources = rows(24, (i) => {
    const suffix = i.toString(16).padStart(8, "0");
    const id = "res_" + suffix;
    const coverageId = "cov_" + suffix;
    const pageUrl = "https://example.org/page/" + i;
    return {
      id, coverageId, pageUrl, resourceType: "structured-event-collection", detectionMethod: "json-ld",
      sourceKind: "page", contentAccess: "parsed", identityKey: id, firstSeen: now, lastSeen: now, sources: [pageUrl],
      coverageRecord: { id: coverageId, resourceId: id, scope: "complete", basis: "fixture" },
    };
  });
  const events = rows(5760, (i) => {
    const resource = resources[i % resources.length];
    const suffix = i.toString(16).padStart(8, "0");
    const id = "evt_" + suffix;
    const evidenceId = "evd_" + suffix;
    return {
      id, evidenceId, uid: "event-" + i, resourceId: resource.id, title: token().repeat(50),
      timeSemantics: "utc", start: { kind: "date-time", value: "2026-02-12T08:00:00Z" },
      detector: { name: "purqiek", version: "0.1.0" }, status: "confirmed", warnings: [],
      evidenceItem: { id: evidenceId, resourceId: resource.id, candidateId: id, pageUrl: resource.pageUrl, sourceKind: "json-ld" },
      identityKey: id, fingerprint: token(), conflict: false, firstSeen: now, lastSeen: now, sources: [resource.pageUrl],
    };
  });
  return { resources, events, originals: [], createdAt: now };
}

const input = bundleInput();
const largeBundle = {
  inputSha256: sha256(JSON.stringify(input)),
  ...compare((api) => JSON.stringify(api.buildDiscoveryBundle(input)), (text) => {
    const bundle = JSON.parse(text);
    assert.equal(bundle.eventCandidates.length, input.events.length);
    assert.equal(bundle.evidence.length, input.events.length);
    const version = bundle.generator.version;
    bundle.generator.version = "comparison";
    return { version, contentSha256: sha256(JSON.stringify(bundle)), resources: bundle.resources.length, candidates: bundle.eventCandidates.length, bytes: Buffer.byteLength(text), sha256: sha256(text) };
  }),
};
assert.equal(largeBundle.baseline.output.version, process.argv.includes("--before-optimization") ? "1.0.0" : "0.1.0");
assert.equal(largeBundle.candidate.output.version, "1.0.0");
assert.equal(largeBundle.baseline.output.contentSha256, largeBundle.candidate.output.contentSha256);
assert.equal(repeatedScans.candidate.output.storedEvents, 400);
assert.equal(largeDOM.candidate.output.candidates, 120);
assert.equal(manyLinks.candidate.output.resources, 200);
assert.equal(overBudgetJSON.candidate.output.candidates, 0);
assert.ok(overBudgetJSON.candidate.output.warnings.includes("JSON_LD_LIMIT"));
console.log(JSON.stringify({
  environment: { mode: "Node and jsdom, no browser", node: process.version, esbuild: version,
    jsdom: JSON.parse(readFileSync("node_modules/jsdom/package.json", "utf8")).version },
  revisions, buildSha256: { baseline: builds.baseline.sha256, candidate: builds.candidate.sha256 },
  seed, pairs,
  method: [
    "One warm-up per revision and workload. Five paired measurements with alternating order and garbage collection before each sample.",
    "Detector measurements exclude HTML parsing. Repeated scans include merging an initially empty collection. Bundle timing includes projection and JSON serialization of identical prebuilt input.",
    "CPU is Node process user plus system time. Heap delta is heapUsed immediately after minus before the operation, including its retained result. No peak measurement.",
    "Short samples can have a zero CPU delta at the platform timer resolution. Heap deltas depend on V8 garbage collection during each run.",
    "Both runs receive identical input. The candidate also retains JSON-LD descriptions, sanitizes metadata and computes SHA-256 identities.",
    "Synthetic data only. The oversized JSON case measures rejection and has different outputs by design. No network reads, browser action grant or IndexedDB persistence measured.",
  ],
  largeDOM, largeJSON, overBudgetJSON, manyLinks, repeatedScans, largeBundle,
}, null, 2));
