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
