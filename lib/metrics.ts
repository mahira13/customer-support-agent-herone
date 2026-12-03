// The four metrics for the "Kennzahlen" tab. Pure code, no file access, so the page can use the calculator too.
// Tested in tests/metrics.test.ts.
//
// Every number is either "gemessen" (from a saved test run or saved results) or "Annahme" (typed in, or a judgment
// like the self-service levers). Customer satisfaction is not measurable in the demo: nothing is sent to real customers.

import type { AgentResult } from "./types";
import type { TestRun } from "./test-runs";

export type Source = "gemessen" | "Annahme";

export type Metrics = {
  /** The run the measured numbers come from (latest main run). */
  run: { name: string; date: string; model: string; tickets: number; repeats?: number } | null;
  response: { median_s: number; avg_s: number; max_s: number; slowest_id: string } | null;
  resolution: {
    ready: number; tickets: number;
    ready_auto: number; auto_tickets: number;
    routes: { route: string; count: number }[];
  } | null;
  /**
   * Übergabequote (extra, not in the job ad): tickets that go to a person = not ready to send.
   * The complement of the Lösungsquote, split by why: route Service-Partner, route Team, or route Automatisierung but a
   * check stopped it (reply changed, word list, language, …).
   */
  handoff: {
    human: number; tickets: number;
    by_route: { route: string; count: number }[];
    auto_not_ready: number;
    /** Tickets the test set routes to a person by design (expected route Service-Partner or Team). */
    expected_human: number;
  } | null;
  /** Self-service levers per ticket are a judgment (tests/herone_tickets.json, field "avoid"): Annahme. */
  avoidance: { avoidable: number; total: number } | null;
  /** Average tokens per ticket over all AI steps (saved results). */
  tokens: { tickets: number; avg_input: number; avg_output: number } | null;
};

const ROUTE_ORDER = ["Automatisierung", "Service-Partner", "Team"];

export function buildMetrics(runs: TestRun[], saved: Record<string, AgentResult>, avoidance: { avoidable: number; total: number } | null): Metrics {
  const run = runs.at(-1);
  const withTokens = Object.values(saved).filter((r) => Object.values(r.meta?.steps ?? {}).some((s) => s?.input_tokens));
  const sum = (r: AgentResult, k: "input_tokens" | "output_tokens") => Object.values(r.meta.steps).reduce((a, s) => a + (s?.[k] ?? 0), 0);
  return {
    run: run ? { name: run.name, date: run.summary.date, model: run.summary.model, tickets: run.summary.tickets, ...(run.repeats ? { repeats: run.repeats.count } : {}) } : null,
    response: run ? { median_s: run.summary.median_seconds, avg_s: run.summary.avg_seconds, max_s: run.summary.max_seconds, slowest_id: run.summary.slowest_id } : null,
    resolution: run
      ? {
          ready: run.summary.ready_to_send, tickets: run.summary.tickets,
          ready_auto: run.summary.ready_to_send_automation, auto_tickets: run.summary.automation_tickets,
          routes: ROUTE_ORDER.map((route) => ({ route, count: run.rows.filter((r) => r.actual === route).length }))
            .concat(run.rows.some((r) => !ROUTE_ORDER.includes(r.actual)) ? [{ route: "Fehler", count: run.rows.filter((r) => !ROUTE_ORDER.includes(r.actual)).length }] : []),
        }
      : null,
    handoff: run ? handoff(run) : null,
    avoidance,
    tokens: withTokens.length
      ? {
          tickets: withTokens.length,
          avg_input: Math.round(withTokens.reduce((a, r) => a + sum(r, "input_tokens"), 0) / withTokens.length),
          avg_output: Math.round(withTokens.reduce((a, r) => a + sum(r, "output_tokens"), 0) / withTokens.length),
        }
      : null,
  };
}

function handoff(run: TestRun): NonNullable<Metrics["handoff"]> {
  const tickets = run.summary.tickets;
  const human = tickets - run.summary.ready_to_send;
  const rows = run.rows.filter((r) => !r.block); // the 24 core tickets; extra blocks ("Versand") are not in the summary either
  const by_route = ["Service-Partner", "Team"].map((route) => ({ route, count: rows.filter((r) => r.actual === route).length }));
  const routed = by_route.reduce((a, r) => a + r.count, 0);
  const expected_human = rows.filter((r) => r.expected !== "Automatisierung").length;
  return { human, tickets, by_route, auto_not_ready: Math.max(0, human - routed), expected_human };
}

// ---------- service cost per order (calculator) ----------

/** Typed in on the page: all of them are Annahmen. */
export type CostInputs = {
  orders_per_month: number;
  tickets_per_month: number;
  minutes_per_ticket: number; // a person answers a ticket alone
  minutes_review: number; // a person checks and sends an AI draft
  hourly_rate_eur: number; // fully loaded cost per hour
  price_input_eur_per_mtok: number;
  price_output_eur_per_mtok: number;
};
/** From the test run and saved results: gemessen. */
export type CostMeasured = { ready_share: number; avg_input_tokens: number; avg_output_tokens: number };

export type CostResult = {
  ai_cost_per_ticket: number;
  without_agent: { per_month: number; per_order: number };
  with_agent: { per_month: number; per_order: number; human_tickets: number };
  saving_per_order: number;
};

/**
 * Without agent: every ticket is answered by a person.
 *   tickets × minutes_per_ticket / 60 × hourly_rate
 * With agent: the AI runs on every ticket; ready-to-send tickets need no person, all others are checked by a person.
 *   tickets × AI cost per ticket + tickets × (1 − ready_share) × minutes_review / 60 × hourly_rate
 * Per order: divided by orders per month.
 */
export function serviceCost(i: CostInputs, m: CostMeasured): CostResult | null {
  if (!(i.orders_per_month > 0) || !(i.tickets_per_month >= 0)) return null;
  const ai = (m.avg_input_tokens / 1e6) * i.price_input_eur_per_mtok + (m.avg_output_tokens / 1e6) * i.price_output_eur_per_mtok;
  const human = (min: number) => (min / 60) * i.hourly_rate_eur;
  const without = i.tickets_per_month * human(i.minutes_per_ticket);
  const humanTickets = i.tickets_per_month * (1 - m.ready_share);
  const withAgent = i.tickets_per_month * ai + humanTickets * human(i.minutes_review);
  return {
    ai_cost_per_ticket: ai,
    without_agent: { per_month: without, per_order: without / i.orders_per_month },
    with_agent: { per_month: withAgent, per_order: withAgent / i.orders_per_month, human_tickets: humanTickets },
    saving_per_order: (without - withAgent) / i.orders_per_month,
  };
}
