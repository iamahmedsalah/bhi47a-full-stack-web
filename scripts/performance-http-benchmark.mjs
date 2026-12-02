// Controlled read-only HTTP samples. No credentials, response documents or URLs are printed.
import { performance } from "node:perf_hooks";

const target = process.env.PERF_BASE_URL;
if (!target || !process.env.PERF_COOKIE)
  throw new Error("Supply PERF_BASE_URL and PERF_COOKIE explicitly.");
const base = new URL(target);
if (
  !["http:", "https:"].includes(base.protocol) ||
  base.username ||
  base.password ||
  base.search ||
  base.hash
)
  throw new Error("Invalid benchmark base URL");
if (
  !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname) &&
  process.env.PERF_ENVIRONMENT !== "staging"
) {
  throw new Error(
    "Remote benchmarks require an explicitly identified staging target. Do not use this script against production.",
  );
}
const samples = Number(process.env.PERF_SAMPLES ?? 30);
if (!Number.isInteger(samples) || samples < 5 || samples > 200)
  throw new Error("PERF_SAMPLES must be between 5 and 200");
const complaintCases = [
  ["complaints.page20", "/admin/complaints?page=1&limit=20"],
  ["complaints.page100", "/admin/complaints?page=1&limit=100"],
  ["complaints.open", "/admin/complaints?page=1&limit=20&status=open"],
];
const cases =
  process.env.PERF_SCENARIO === "student-reads"
    ? [
        ["student.results", "/students/me/results"],
        ["student.syllabi", "/students/me/syllabi"],
      ]
    : complaintCases;
const concurrency = Number(process.env.PERF_CONCURRENCY ?? 1);
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 32) {
  throw new Error("PERF_CONCURRENCY must be between 1 and 32");
}
const timeoutMs = Number(process.env.PERF_TIMEOUT_MS ?? 120000);
if (!Number.isInteger(timeoutMs) || timeoutMs <= 10000 || timeoutMs > 120000) {
  throw new Error("PERF_TIMEOUT_MS must be between 10001 and 120000");
}
const warmups = 3;
const root = base.href.replace(/\/$/, "");
const results = new Map(cases.map(([name]) => [name, []]));

async function read(path) {
  const start = performance.now();
  try {
    const response = await fetch(root + path, {
      headers: { Cookie: process.env.PERF_COOKIE },
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const bytes = (await response.arrayBuffer()).byteLength;
    return { ms: performance.now() - start, status: response.status, bytes };
  } catch (error) {
    const status =
      error?.name === "TimeoutError" ? "timeout" : "transport_error";
    return { ms: performance.now() - start, status, bytes: 0 };
  }
}

for (let i = 0; i < warmups; i++) {
  for (const [name, path] of cases) {
    const result = await read(path);
    if (result.status !== 200)
      throw new Error(name + " warmup returned " + result.status);
  }
}

let next = 0;
const start = performance.now();
await Promise.all(
  Array.from({ length: concurrency }, async () => {
    while (next < samples * cases.length) {
      const [name, path] = cases[next++ % cases.length];
      results.get(name).push(await read(path));
    }
  }),
);
const elapsedMs = performance.now() - start;

const summary = [...results].map(([name, calls]) => {
  const durations = calls.map(({ ms }) => ms).sort((a, b) => a - b);
  const percentile = (q) =>
    Math.round(durations[Math.ceil(q * durations.length) - 1] * 10) / 10;
  const statuses = {};
  for (const { status } of calls)
    statuses[status] = (statuses[status] ?? 0) + 1;
  return {
    name,
    samples: calls.length,
    statuses,
    errorRate: 1 - (statuses[200] ?? 0) / calls.length,
    overTenSeconds: durations.filter((ms) => ms > 10000).length,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
    meanBytes: Math.round(
      calls.reduce((sum, call) => sum + call.bytes, 0) / calls.length,
    ),
  };
});

console.log(
  JSON.stringify(
    {
      capturedAt: new Date().toISOString(),
      warmupPerCase: warmups,
      concurrency,
      timeoutMs,
      elapsedMs,
      requestsPerSecond: (samples * cases.length * 1000) / elapsedMs,
      results: summary,
      note: "Client times include transport and timed-out requests. Collect pool, event-loop, CPU and database metrics over the same run.",
    },
    null,
    2,
  ),
);
if (summary.some(({ errorRate }) => errorRate)) process.exitCode = 1;
