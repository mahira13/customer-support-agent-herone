import { describe, expect, it } from "vitest";
import { buildRun, loadTestRuns, median } from "@/lib/test-runs";

const row = (id: string, expected: string, ready: boolean, secs: number) => ({ id, topic: "", expected, actual: expected, ok: true, fraud: false, ready, secs });

describe("Testläufe: Korrekturen", () => {
  it("eine Korrektur ändert sendefertig und die Zählung, der gemeldete Wert bleibt sichtbar", () => {
    const run = buildRun("run5", {
      summary: { ready_to_send_automation: 2 },
      rows: [row("A", "Automatisierung", true, 10), row("B", "Automatisierung", true, 30), row("C", "Team", false, 20)],
      corrections: [{ id: "B", ready: false, note: "keine Anrede" }],
    }, new Map());
    expect(run.summary.ready_to_send_automation).toBe(1);
    expect(run.summary.reported_ready_to_send_automation).toBe(2);
    expect(run.summary.corrections).toEqual([{ id: "B", note: "keine Anrede" }]);
    expect(run.rows.find((r) => r.id === "B")).toMatchObject({ ready: false, correction: "keine Anrede" });
    expect(run.summary.median_seconds).toBe(20);
    expect(run.summary.slowest_id).toBe("B");
  });

  it("ohne Korrektur kein gemeldeter Wert", () => {
    const run = buildRun("x", { summary: { ready_to_send_automation: 1 }, rows: [row("A", "Automatisierung", true, 1)] }, new Map());
    expect(run.summary.reported_ready_to_send_automation).toBeUndefined();
    expect(run.summary.corrections).toEqual([]);
  });

  it("Lauf 5: H-24 korrigiert → 5 von 9", () => {
    const run5 = loadTestRuns(new Map()).find((r) => r.name === "run5")!;
    expect(run5.summary.ready_to_send_automation).toBe(5);
    expect(run5.summary.automation_tickets).toBe(9);
    expect(run5.summary.reported_ready_to_send_automation).toBe(6);
    expect(run5.rows.find((r) => r.id === "H-24")!.ready).toBe(false);
  });

  it("median", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBe(0);
  });
});

describe("Wiederholte Läufe (Lauf 8: dreimal)", () => {
  const rep = (readyB: boolean, routeC: string, secs: number) =>
    buildRun("r", {
      summary: {},
      rows: [row("A", "Automatisierung", true, secs), { ...row("B", "Automatisierung", readyB, 20) }, { ...row("C", "Team", false, 5), actual: routeC, ok: routeC === "Team" }],
    }, new Map());

  it("Spannen niedrigster / Median / höchster und schwankende Tickets mit Grund", async () => {
    const { combineRepeats } = await import("@/lib/test-runs");
    const c = combineRepeats("run8", [rep(true, "Team", 10), rep(false, "Team", 40), rep(true, "Service-Partner", 30)]);
    expect(c.repeats!.count).toBe(3);
    expect(c.repeats!.ready_to_send_automation).toEqual([1, 2, 2]);
    expect(c.repeats!.correct).toEqual([2, 3, 3]);
    expect(c.repeats!.max_seconds).toEqual([20, 30, 40]);
    expect(c.rows.find((r) => r.id === "A")!.varied).toBeUndefined();
    expect(c.rows.find((r) => r.id === "B")!.varied).toBe("sendefertig 2 von 3");
    expect(c.rows.find((r) => r.id === "B")!.ready).toBe(false);
    expect(c.rows.find((r) => r.id === "C")!.varied).toBe("Route: Team, Team, Service-Partner");
    expect(c.rows.find((r) => r.id === "C")!.actual).toBe("Team");
    expect(c.rows.find((r) => r.id === "A")!.secs).toBe(30);
  });
});

describe("Wiederholte Läufe: Statuswechsel zählt als Änderung", () => {
  it("blockiert / Prüfen / blockiert wird gemeldet (H-23 in Lauf 8)", async () => {
    const { combineRepeats } = await import("@/lib/test-runs");
    const one = (status: string) => buildRun("r", { summary: {}, rows: [{ ...row("H-23", "Team", false, 30), detail: { status } }] }, new Map());
    const c = combineRepeats("run8", [one("blocked"), one("needs_review"), one("blocked")]);
    expect(c.rows[0].varied).toBe("Status: blockiert, Prüfen, blockiert");
  });
});

describe("Testläufe: Block „Versand“ separat (ab Lauf 10)", () => {
  const versand = (id: string, ready: boolean, ok = true) => ({ ...row(id, "Automatisierung", ready, 99), ok, block: "Versand" });

  it("die Zusammenfassung zählt nur die Kern-Tickets, der Block steht in summary.blocks", () => {
    const run = buildRun("run10-r1", {
      summary: {},
      rows: [row("A", "Automatisierung", true, 10), row("B", "Automatisierung", false, 20), row("C", "Team", false, 30), versand("V1", true), versand("V2", false, false)],
    }, new Map());
    expect(run.summary).toMatchObject({ tickets: 3, correct: 3, automation_tickets: 2, ready_to_send_automation: 1, ready_to_send: 1, median_seconds: 20, max_seconds: 30, slowest_id: "C" });
    expect(run.summary.blocks).toEqual([{ name: "Versand", tickets: 2, correct: 1, ready_to_send_automation: 1, automation_tickets: 2, ids: ["V1", "V2"] }]);
    expect(run.rows).toHaveLength(5);
  });

  it("Wiederholungen: Kernzahlen und Block je als Spanne", async () => {
    const { combineRepeats } = await import("@/lib/test-runs");
    const mk = (n: string, readyA: boolean, v1: boolean) =>
      buildRun(n, { summary: {}, rows: [row("A", "Automatisierung", readyA, 10), row("C", "Team", false, 30), versand("V1", v1), versand("V2", false)] }, new Map());
    const c = combineRepeats("run10", [mk("r1", true, true), mk("r2", false, true), mk("r3", true, false)]);
    expect(c.summary.tickets).toBe(2);
    expect(c.summary.automation_tickets).toBe(1);
    expect(c.repeats!.ready_to_send_automation).toEqual([0, 1, 1]);
    expect(c.repeats!.blocks).toEqual([{ name: "Versand", tickets: 2, automation_tickets: 2, correct: [2, 2, 2], ready_to_send_automation: [0, 1, 1] }]);
    expect(c.rows.find((r) => r.id === "V1")!.varied).toContain("sendefertig 2 von 3");
  });

  it("alte Läufe (ohne Block) bleiben unverändert: Lauf 9 hat 24 Tickets und keinen Block", () => {
    const run9 = loadTestRuns(new Map()).find((r) => r.name === "run9")!;
    expect(run9.summary.tickets).toBe(24);
    expect(run9.summary.blocks).toBeUndefined();
  });
});
