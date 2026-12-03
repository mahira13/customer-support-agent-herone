// Everything the demo page needs, polled every few seconds for the live part.
import { NextResponse } from "next/server";
import { listMessyTickets, listTickets } from "@/lib/data";
import { loadSavedResults } from "@/lib/saved-results";
import { getStore, type StoredTicket } from "@/lib/store";
import { MODEL } from "@/lib/llm";
import { liveEnabled } from "@/lib/intake";
import { brand } from "@/lib/brand";
import { routeTicket } from "@/lib/routing";
import { loadTestRuns } from "@/lib/test-runs";
import { buildMetrics } from "@/lib/metrics";
import { buildAvoidance } from "@/lib/avoidance";
import { useShopify } from "@/lib/shopify";
import { ORDERS } from "@/lib/shopify-demo-data";
import { buildKnowledge } from "@/lib/knowledge";
import { GORGIAS_NOTE, gorgiasMapping } from "@/lib/gorgias";

export const dynamic = "force-dynamic";

export type { TestRun, TestRunRow } from "@/lib/test-runs";
export type { Avoidance, Lever } from "@/lib/avoidance";

/** Notes come from the current ticket set, so older runs show them too. */
function ticketNotes(): Map<string, string> {
  return new Map(
    listTickets().map((t) => {
      const x = t as { known_false_alarm?: string; needs_human_on_purpose?: string };
      return [t.id, x.known_false_alarm ? "bekannter Fehlalarm" : x.needs_human_on_purpose ?? ""];
    }),
  );
}

/** A made-up order of the Shopify seed (lib/shopify-demo-data.ts) with its email, for the form hint. */
function testOrder(name: string): { number: string; email: string } | null {
  const o = ORDERS.find((x) => x.name === name);
  return o ? { number: o.name, email: o.email } : null;
}

export async function GET() {
  const saved = loadSavedResults();
  const testRuns = loadTestRuns(ticketNotes());
  const savedMessy = loadSavedResults("messy");
  const avoidance = buildAvoidance(listTickets());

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
    test_runs: testRuns,
    // Messy test set: own tickets, own saved results, own runs. Never mixed into the examples or the main runs.
    messy: {
      runs: loadTestRuns(new Map(listMessyTickets().map((t) => [t.id, t.messy_kind])), "messy"),
      tickets: listMessyTickets().map((ticket) => ({ ticket, result: savedMessy[ticket.id] ?? null })),
    },
    avoidance,
    // Same files the bot reads (FAQ + claims list), parsed for the "Wissensdatenbank" tab. No copy.
    knowledge: buildKnowledge(),
    // Concept: how each part would map to Gorgias (lib/gorgias.ts). Not tested in Gorgias.
    gorgias: { note: GORGIAS_NOTE, rows: gorgiasMapping() },
    metrics: buildMetrics(testRuns, saved, avoidance && { avoidable: avoidance.avoidable, total: avoidance.total }),
    // Hidden unless SHOW_INBOUND_EMAIL=true (the address in .env may still belong to another demo).
    inbound_address: process.env.SHOW_INBOUND_EMAIL === "true" ? process.env.INBOUND_EMAIL_ADDRESS || null : null,
    github_url: process.env.GITHUB_URL || null,
    model: MODEL,
    live_enabled: liveEnabled(),
    // Form hint: an order that exists where the agent looks it up (Shopify dev store, else null → JSON demo hint).
    test_order: brand().id === "herone" && useShopify() ? testOrder("#200101") : null,
    max_body_chars: Number(process.env.LIVE_BODY_MAX_CHARS || 2000),
  });
}
