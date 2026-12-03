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
  reply_check?: { label: string; ok: boolean; why: string[] };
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
};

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

/** All saved runs of one set, sorted by run number. set "main": run6.json; set "messy": run6-messy.json. */
export function loadTestRuns(notes: Map<string, string>, set: "main" | "messy" = "main"): TestRun[] {
  const dir = path.join(process.cwd(), "tests", "results");
  const pattern = set === "main" ? /^run\d+\.json$/ : /^run\d+-messy\.json$/;
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => pattern.test(f));
  } catch {
    return [];
  }
  return files
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))
    .map((f) => buildRun(f.replace(".json", ""), JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")), notes));
}
