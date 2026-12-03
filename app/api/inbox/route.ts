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

export type TestRunRow = { id: string; topic: string; expected: string; actual: string; ok: boolean; fraud: boolean; ready: boolean; secs: number; note: string; claims_removed: number };
export type TestRun = {
  name: string;
  summary: { model: string; date: string; tickets: number; correct: number; accuracy: number; avg_seconds: number; median_seconds: number; max_seconds: number; slowest_id: string; ready_to_send: number; ready_to_send_automation: number; automation_tickets: number };
  rows: TestRunRow[];
};

type RawRow = Omit<TestRunRow, "ready" | "note" | "claims_removed"> & { claims_removed?: number; ready?: boolean; detail?: { status?: string } };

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
        claims_removed: r.claims_removed ?? 0,
      }));
      const auto = rows.filter((r) => r.expected === "Automatisierung");
      const secs = rows.map((r) => r.secs).sort((a, b) => a - b);
      const mid = secs.length % 2 ? secs[(secs.length - 1) / 2] : (secs[secs.length / 2 - 1] + secs[secs.length / 2]) / 2;
      const slow = rows.reduce((a, b) => (b.secs > a.secs ? b : a), rows[0]);
      const summary = {
        ...j.summary,
        median_seconds: mid,
        max_seconds: slow?.secs ?? 0,
        slowest_id: slow?.id ?? "",
        ready_to_send: rows.filter((r) => r.ready).length,
        ready_to_send_automation: auto.filter((r) => r.ready).length,
        automation_tickets: auto.length,
      };
      return { name: f.replace(".json", ""), summary, rows };
    });
}

const LEVERS = {
  tracking: "Tracking-Link in der Versandmail",
  portal: "Self-Service im Abo-Portal",
  purchase_choice: "Klare Wahl Einmalkauf/Abo beim Kauf",
  checkout_discount: "Rabattfeld im Checkout gut sichtbar",
  faq: "FAQ",
  product_page: "Klarere Produktseite",
  none: "Nicht vermeidbar",
} as const;
export type Lever = keyof typeof LEVERS;
export type Avoidance = {
  total: number;
  avoidable: number;
  levers: { lever: Lever; label: string; count: number }[];
  groups: { group: string; total: number; avoidable: number; tickets: { id: string; topic: string; lever: Lever; how: string }[] }[];
};

/** Which test tickets self-service could have prevented (tests/herone_tickets.json, field "avoid"). */
function loadAvoidance(): Avoidance | null {
  type T = { id: string; avoid?: { group: string; lever: Lever; how: string }; topic?: string };
  const list = (listTickets() as unknown as T[]).filter((t) => t.avoid);
  if (!list.length) return null;
  const groups = new Map<string, Avoidance["groups"][number]>();
  for (const t of list) {
    const g = groups.get(t.avoid!.group) ?? { group: t.avoid!.group, total: 0, avoidable: 0, tickets: [] };
    g.total++;
    if (t.avoid!.lever !== "none") g.avoidable++;
    g.tickets.push({ id: t.id, topic: t.topic ?? "", lever: t.avoid!.lever, how: t.avoid!.how });
    groups.set(g.group, g);
  }
  const count = (l: Lever) => list.filter((t) => t.avoid!.lever === l).length;
  return {
    total: list.length,
    avoidable: list.filter((t) => t.avoid!.lever !== "none").length,
    levers: (Object.keys(LEVERS) as Lever[]).map((lever) => ({ lever, label: LEVERS[lever], count: count(lever) })),
    groups: [...groups.values()].sort((a, b) => b.avoidable / b.total - a.avoidable / a.total || b.total - a.total),
  };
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
    avoidance: loadAvoidance(),
    // Hidden unless SHOW_INBOUND_EMAIL=true (the address in .env may still belong to another demo).
    inbound_address: process.env.SHOW_INBOUND_EMAIL === "true" ? process.env.INBOUND_EMAIL_ADDRESS || null : null,
    github_url: process.env.GITHUB_URL || null,
    model: MODEL,
    live_enabled: liveEnabled(),
    max_body_chars: Number(process.env.LIVE_BODY_MAX_CHARS || 2000),
  });
}
