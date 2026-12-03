// Saved test runs for the "Testergebnisse" tab: tests/results/run1.json, run2.json, … (main set)
// and tests/results/run6-messy.json, … (messy set). Written by `npm run eval -- --out …`.
//
// A run file may carry "corrections": a later look found a result that was counted wrong (for example H-24 in run 5:
// "ready to send", but without greeting and signature). The saved rows stay as they were; the correction is applied
// here and shown with its note, so the numbers on the page are the corrected ones and the reason is visible.

import fs from "node:fs";
import path from "node:path";

export type TestRunRow = {
  id: string; topic: string; expected: string; actual: string; ok: boolean; fraud: boolean; ready: boolean; secs: number;
  note: string; claims_removed: number; correction?: string;
  /** Repeated run: what changed between the repeats ("sendefertig 2 von 3", "Route: Team, Team, Service-Partner"). */
  varied?: string;
  reply_check?: { label: string; ok: boolean; why: string[] };
  /** ready_to_send, needs_review or blocked (from the saved detail). */
  status?: string;
};
export type TestRun = {
  name: string;
  summary: {
    model: string; date: string; tickets: number; correct: number; accuracy: number; avg_seconds: number; median_seconds: number;
    max_seconds: number; slowest_id: string; ready_to_send: number; ready_to_send_automation: number; automation_tickets: number;
    /** Set when a correction changed the count: what the run itself reported. */
    reported_ready_to_send_automation?: number;
    corrections: { id: string; note: string }[];
  };
  rows: TestRunRow[];
  /** Run repeated (run8-r1.json, run8-r2.json, …): lowest / median / highest per metric over the repeats. */
  repeats?: {
    count: number;
    correct: Range; ready_to_send_automation: Range; median_seconds: Range; max_seconds: Range;
    slowest_ids: string[];
  };
};
/** [lowest, median, highest] */
export type Range = [number, number, number];

const STATUS_DE: Record<string, string> = { ready_to_send: "sendefertig", needs_review: "Prüfen", blocked: "blockiert" };

const range = (v: number[]): Range => [Math.min(...v), median(v), Math.max(...v)];

/**
 * Several repeats of one run as one run. Each metric becomes a range. Per ticket: correct and ready only if they were
 * in every repeat, time = median, and "varied" says what changed.
 */
export function combineRepeats(name: string, runs: TestRun[]): TestRun {
  const ids = [...new Set(runs.flatMap((r) => r.rows.map((x) => x.id)))];
  const rows: TestRunRow[] = ids.map((id) => {
    const cells = runs.map((r) => r.rows.find((x) => x.id === id)!).filter(Boolean);
    const first = cells[0];
    const routes = cells.map((c) => c.actual);
    const ready = cells.filter((c) => c.ready).length;
    const changes: string[] = [];
    if (new Set(routes).size > 1) changes.push(`Route: ${routes.join(", ")}`);
    if (ready > 0 && ready < cells.length) changes.push(`sendefertig ${ready} von ${cells.length}`);
    const statuses = cells.map((c) => STATUS_DE[c.status ?? ""] ?? c.status ?? "?");
    if (new Set(statuses).size > 1) changes.push(`Status: ${statuses.join(", ")}`);
    return {
      ...first,
      actual: routes.every((x) => x === routes[0]) ? routes[0] : [...routes].sort((a, b) => routes.filter((x) => x === b).length - routes.filter((x) => x === a).length)[0],
      ok: cells.every((c) => c.ok),
      ready: ready === cells.length,
      fraud: cells.some((c) => c.fraud),
      claims_removed: Math.max(...cells.map((c) => c.claims_removed)),
      secs: median(cells.map((c) => c.secs)),
      ...(changes.length ? { varied: changes.join("; ") } : {}),
    };
  });
  const s = runs.map((r) => r.summary);
  const auto = rows.filter((r) => r.expected === "Automatisierung");
  return {
    name,
    summary: {
      ...s[s.length - 1],
      tickets: rows.length,
      correct: median(s.map((x) => x.correct)),
      accuracy: median(s.map((x) => x.correct)) / (rows.length || 1),
      avg_seconds: median(s.map((x) => x.avg_seconds)),
      median_seconds: median(s.map((x) => x.median_seconds)),
      max_seconds: median(s.map((x) => x.max_seconds)),
      slowest_id: s.map((x) => x.slowest_id).join(", "),
      ready_to_send: median(s.map((x) => x.ready_to_send)),
      ready_to_send_automation: median(s.map((x) => x.ready_to_send_automation)),
      automation_tickets: auto.length,
      corrections: [],
    },
    rows,
    repeats: {
      count: runs.length,
      correct: range(s.map((x) => x.correct)),
      ready_to_send_automation: range(s.map((x) => x.ready_to_send_automation)),
      median_seconds: range(s.map((x) => x.median_seconds)),
      max_seconds: range(s.map((x) => x.max_seconds)),
      slowest_ids: s.map((x) => x.slowest_id),
    },
  };
}

type RawRow = Omit<TestRunRow, "ready" | "note" | "claims_removed"> & { claims_removed?: number; ready?: boolean; detail?: { status?: string } };
type Correction = { id: string; ready?: boolean; note: string };

/** Median of a list of numbers (0 for an empty list). */
export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  if (!s.length) return 0;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

/** Builds one run from a saved file: notes from the current ticket set, corrections applied, summary recomputed. */
export function buildRun(name: string, j: { summary: Record<string, unknown>; rows: RawRow[]; corrections?: Correction[] }, notes: Map<string, string>): TestRun {
  const corrections = j.corrections ?? [];
  const rows: TestRunRow[] = j.rows.map((r) => {
    const fix = corrections.find((c) => c.id === r.id);
    // Run 1 was saved before "ready" existed: derive it from the saved status.
    const ready = r.ready ?? r.detail?.status === "ready_to_send";
    return {
      id: r.id, topic: r.topic, expected: r.expected, actual: r.actual, ok: r.ok, fraud: r.fraud, secs: r.secs,
      ready: fix?.ready ?? ready,
      note: notes.get(r.id) ?? "",
      claims_removed: r.claims_removed ?? 0,
      ...(r.reply_check ? { reply_check: r.reply_check } : {}),
      ...(r.detail?.status ? { status: r.detail.status } : {}),
      ...(fix ? { correction: fix.note } : {}),
    };
  });
  const auto = rows.filter((r) => r.expected === "Automatisierung");
  const slow = rows.reduce((a, b) => (b.secs > a.secs ? b : a), rows[0]);
  const readyAuto = auto.filter((r) => r.ready).length;
  const reported = j.summary.ready_to_send_automation as number | undefined;
  return {
    name,
    summary: {
      ...(j.summary as unknown as TestRun["summary"]),
      tickets: rows.length,
      correct: rows.filter((r) => r.ok).length,
      accuracy: rows.filter((r) => r.ok).length / (rows.length || 1),
      median_seconds: median(rows.map((r) => r.secs)),
      max_seconds: slow?.secs ?? 0,
      slowest_id: slow?.id ?? "",
      ready_to_send: rows.filter((r) => r.ready).length,
      ready_to_send_automation: readyAuto,
      automation_tickets: auto.length,
      ...(corrections.length && reported !== undefined && reported !== readyAuto ? { reported_ready_to_send_automation: reported } : {}),
      corrections: corrections.map((c) => ({ id: c.id, note: c.note })),
    },
    rows,
  };
}

/**
 * All saved runs of one set, sorted by run number. set "main": run6.json; set "messy": run6-messy.json.
 * Repeats (run8-r1.json, run8-r2.json, … / run8-r1-messy.json, …) become one run with ranges.
 */
export function loadTestRuns(notes: Map<string, string>, set: "main" | "messy" = "main"): TestRun[] {
  const dir = path.join(process.cwd(), "tests", "results");
  const pattern = set === "main" ? /^run(\d+)(?:-r(\d+))?\.json$/ : /^run(\d+)(?:-r(\d+))?-messy\.json$/;
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => pattern.test(f));
  } catch {
    return [];
  }
  const byRun = new Map<number, string[]>();
  for (const f of files) {
    const n = Number(f.match(pattern)![1]);
    byRun.set(n, [...(byRun.get(n) ?? []), f]);
  }
  return [...byRun.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([n, fs_]) => {
      const runs = fs_
        .sort((a, b) => Number(a.match(pattern)![2] ?? 0) - Number(b.match(pattern)![2] ?? 0))
        .map((f) => buildRun(f.replace(".json", ""), JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")), notes));
      return runs.length > 1 ? combineRepeats(`run${n}${set === "messy" ? "-messy" : ""}`, runs) : runs[0];
    });
}
