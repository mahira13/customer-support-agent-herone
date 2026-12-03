import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { buildMetrics, serviceCost } from "@/lib/metrics";
import { buildRun } from "@/lib/test-runs";
import type { AgentResult } from "@/lib/types";

const row = (id: string, expected: string, actual: string, ready: boolean, secs: number) => ({ id, topic: "", expected, actual, ok: expected === actual, fraud: false, ready, secs });

describe("Kennzahlen", () => {
  it("Antwortzeit und Lösungsquote kommen aus dem letzten Lauf", () => {
    const old = buildRun("run1", { summary: { tickets: 1, avg_seconds: 99 }, rows: [row("A", "Team", "Team", false, 99)] }, new Map());
    const last = buildRun("run2", {
      summary: { tickets: 3, avg_seconds: 20, model: "m", date: "d" },
      rows: [row("A", "Automatisierung", "Automatisierung", true, 10), row("B", "Automatisierung", "Team", false, 30), row("C", "Team", "Team", false, 20)],
    }, new Map());
    const m = buildMetrics([old, last], {}, { avoidable: 2, total: 3 });
    expect(m.run?.name).toBe("run2");
    expect(m.response).toEqual({ median_s: 20, avg_s: 20, max_s: 30, slowest_id: "B" });
    expect(m.resolution).toMatchObject({ ready: 1, tickets: 3, ready_auto: 1, auto_tickets: 2 });
    expect(m.resolution?.routes).toEqual([{ route: "Automatisierung", count: 1 }, { route: "Service-Partner", count: 0 }, { route: "Team", count: 2 }]);
    expect(m.tokens).toBeNull(); // no saved results: no invented token numbers
  });

  it("Übergabequote: nicht sendefertig, aufgeteilt nach Route und von einer Prüfung angehaltenen Tickets", () => {
    const run = buildRun("run9", {
      summary: { tickets: 5, avg_seconds: 1, model: "m", date: "d" },
      rows: [
        row("A", "Automatisierung", "Automatisierung", true, 1),
        row("B", "Automatisierung", "Automatisierung", false, 1), // route ok, a check stopped it
        row("C", "Service-Partner", "Service-Partner", false, 1),
        row("D", "Team", "Team", false, 1),
        row("E", "Automatisierung", "Team", false, 1),
      ],
    }, new Map());
    expect(buildMetrics([run], {}, null).handoff).toEqual({
      human: 4, tickets: 5,
      by_route: [{ route: "Service-Partner", count: 1 }, { route: "Team", count: 2 }],
      auto_not_ready: 1, expected_human: 2,
    });
    expect(buildMetrics([], {}, null).handoff).toBeNull();
  });

  it("Seite: die vier Überschriften wie in der Stellenanzeige, in dieser Reihenfolge, dann die Übergabequote; Rechner-Ergebnisse markiert", () => {
    const page = fs.readFileSync("app/page.tsx", "utf8");
    const tab = page.slice(page.indexOf("function MetricsTab("), page.indexOf("// ---------- page ----------"));
    const h2 = [...tab.matchAll(/<h2>([^<{]+)/g)].map((m) => m[1].trim());
    expect(h2).toEqual(["Antwortzeit", "Lösungsquote", "Zufriedenheit", "Service-Kosten pro Bestellung", "Übergabequote"]);
    const costRows = tab.slice(tab.indexOf('<table className="cost-table">'), tab.indexOf("</table>")).split("<tr>").slice(1);
    expect(costRows.length).toBe(4);
    for (const r of costRows) expect(r).toMatch(/<Tag s="(gemessen|Annahme)" \/>/);
    // only these two labels exist
    expect([...tab.matchAll(/<Tag s="([^"]+)"/g)].every((m) => m[1] === "gemessen" || m[1] === "Annahme")).toBe(true);
  });

  it("Tokens: Durchschnitt über alle KI-Schritte der gespeicherten Ergebnisse", () => {
    const r = (i: number, o: number) => ({ meta: { steps: { triage: { ms: 1, input_tokens: i, output_tokens: o }, draft: { ms: 1, input_tokens: i, output_tokens: o } } } }) as unknown as AgentResult;
    const m = buildMetrics([], { A: r(100, 10), B: r(300, 30) }, null);
    expect(m.tokens).toEqual({ tickets: 2, avg_input: 400, avg_output: 40 });
    expect(m.run).toBeNull();
  });

  it("Rechner: Formel wie auf der Seite beschrieben", () => {
    const c = serviceCost(
      { orders_per_month: 1000, tickets_per_month: 100, minutes_per_ticket: 6, minutes_review: 2, hourly_rate_eur: 30, price_input_eur_per_mtok: 1, price_output_eur_per_mtok: 10 },
      { ready_share: 0.5, avg_input_tokens: 10_000, avg_output_tokens: 1_000 },
    )!;
    expect(c.ai_cost_per_ticket).toBeCloseTo(0.02); // 0.01 + 0.01
    expect(c.without_agent.per_month).toBeCloseTo(300); // 100 × 6/60 × 30
    expect(c.with_agent.per_month).toBeCloseTo(2 + 50); // 100 × 0.02 + 50 × 2/60 × 30
    expect(c.without_agent.per_order).toBeCloseTo(0.3);
    expect(c.saving_per_order).toBeCloseTo(0.248);
  });

  it("Rechner: keine Bestellungen → kein Ergebnis statt Division durch 0", () => {
    expect(serviceCost({ orders_per_month: 0, tickets_per_month: 1, minutes_per_ticket: 1, minutes_review: 1, hourly_rate_eur: 1, price_input_eur_per_mtok: 1, price_output_eur_per_mtok: 1 }, { ready_share: 0, avg_input_tokens: 0, avg_output_tokens: 0 })).toBeNull();
  });
});
