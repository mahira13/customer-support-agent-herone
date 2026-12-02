// Everything the demo page needs, polled every few seconds for the live part.
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { listTickets } from "@/lib/data";
import { loadSavedResults } from "@/lib/saved-results";
import { getStore, type StoredTicket } from "@/lib/store";
import { MODEL } from "@/lib/llm";
import { liveEnabled } from "@/lib/intake";
import { brand } from "@/lib/brand";
import { routeTicket } from "@/lib/routing";

export const dynamic = "force-dynamic";

export type TestRunRow = { id: string; topic: string; expected: string; actual: string; ok: boolean; fraud: boolean; ready: boolean; secs: number; note: string };
export type TestRun = {
  name: string;
  summary: { model: string; date: string; tickets: number; correct: number; accuracy: number; avg_seconds: number; ready_to_send: number; ready_to_send_automation: number; automation_tickets: number };
  rows: TestRunRow[];
};

type RawRow = Omit<TestRunRow, "ready" | "note"> & { ready?: boolean; detail?: { status?: string } };

/** tests/results/run1.json, run2.json, … written by `npm run eval -- --out …`. */
function loadTestRuns(): TestRun[] {
  const dir = path.join(process.cwd(), "tests", "results");
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => /^run\d+\.json$/.test(f));
  } catch {
    return [];
  }
  // Notes come from the current ticket set, so older runs show them too.
  const notes = new Map(
    listTickets().map((t) => {
      const x = t as { known_false_alarm?: string; needs_human_on_purpose?: string };
      return [t.id, x.known_false_alarm ? "bekannter Fehlalarm" : x.needs_human_on_purpose ?? ""];
    }),
  );
  return files
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))
    .map((f) => {
      const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      // Run 1 was saved before "ready" existed: derive it from the saved status.
      const rows: TestRunRow[] = (j.rows as RawRow[]).map((r) => ({
        id: r.id, topic: r.topic, expected: r.expected, actual: r.actual, ok: r.ok, fraud: r.fraud, secs: r.secs,
        ready: r.ready ?? r.detail?.status === "ready_to_send",
        note: notes.get(r.id) ?? "",
      }));
      const auto = rows.filter((r) => r.expected === "Automatisierung");
      const summary = {
        ...j.summary,
        ready_to_send: rows.filter((r) => r.ready).length,
        ready_to_send_automation: auto.filter((r) => r.ready).length,
        automation_tickets: auto.length,
      };
      return { name: f.replace(".json", ""), summary, rows };
    });
}

export async function GET() {
  const saved = loadSavedResults();

  // If the Sheet can't be read, still show the examples; the page says the live list is unavailable.
  let live: StoredTicket[] = [];
  let live_error = false;
  try {
    live = await getStore().listRecent(20);
  } catch (err) {
    console.error("[inbox] Live-Tickets nicht lesbar:", err instanceof Error ? err.message : err);
    live_error = true;
  }

  const b = brand();
  return NextResponse.json({
    brand: {
      id: b.id,
      displayName: b.displayName,
      disclaimer: b.disclaimer,
      tagline: b.tagline,
      formPlaceholder: b.formPlaceholder,
      wordListExamples: b.wordListExamples,
    },
    live,
    live_error,
    examples: listTickets().map((ticket) => {
      const result = saved[ticket.id] ?? null;
      // The route is pure code: recompute it from the saved AI triage, so the reason text matches the current code.
      if (result) result.routing = routeTicket(ticket, result.triage);
      return { ticket, result };
    }),
    test_runs: loadTestRuns(),
    // Hidden unless SHOW_INBOUND_EMAIL=true (the address in .env may still belong to another demo).
    inbound_address: process.env.SHOW_INBOUND_EMAIL === "true" ? process.env.INBOUND_EMAIL_ADDRESS || null : null,
    github_url: process.env.GITHUB_URL || null,
    model: MODEL,
    live_enabled: liveEnabled(),
    max_body_chars: Number(process.env.LIVE_BODY_MAX_CHARS || 2000),
  });
}
