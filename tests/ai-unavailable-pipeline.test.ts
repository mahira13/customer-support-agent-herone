import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Fake AI: triage answers, the draft step never does (simulated: two timeouts in lib/llm.ts).
const fake = vi.hoisted(() => ({ failAt: "save_draft" }));
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string }) => {
    const { AiUnavailableError } = await import("@/lib/ai-errors");
    if (fake.failAt === "invalid") throw new Error("Ungültiges JSON vom Modell (save_triage)");
    if (opts.toolName === fake.failAt) throw new AiUnavailableError(opts.toolName, 2, "Zeitlimit 90 s überschritten");
    return { data: { category: "order_status", brand: "herone", sentiment: "neutral", risk_flags: [], summary_de: "", confidence: 0.99 }, meta: { ms: 1 } };
  }),
}));

import { getTicket } from "@/lib/data";
import { runAgent } from "@/lib/pipeline";

describe("Pipeline: KI nicht erreichbar → Team", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("Entwurf scheitert zweimal: Route Team, Grund „KI nicht erreichbar“, keine Antwort", async () => {
    fake.failAt = "save_draft";
    const r = await runAgent(getTicket("H-01")!);
    expect(r.routing.route).toBe("Team");
    expect(r.routing.reason).toMatch(/^KI nicht erreichbar/);
    expect(r.routing.decided_by).toBe("fallback");
    expect(r.status).toBe("needs_review");
    expect(r.status_reasons[0]).toBe("KI nicht erreichbar");
    expect(r.compliance.final_reply_de).toBe("");
    expect(r.context.order?.order_number).toBeTruthy(); // the code lookup still ran
  });

  it("schon die Einordnung scheitert: trotzdem Team, Code-Flags bleiben", async () => {
    fake.failAt = "save_triage";
    const r = await runAgent(getTicket("H-01")!);
    expect(r.routing.route).toBe("Team");
    expect(r.routing.reason).toContain("save_triage");
    expect(r.triage.confidence).toBe(0);
    expect(r.compliance.final_reply_de).toBe("");
  });

  it("andere Fehler (ungültiger Inhalt) werden weiter geworfen, kein Team-Fallback", async () => {
    fake.failAt = "invalid";
    await expect(runAgent(getTicket("H-01")!)).rejects.toThrow("Ungültiges JSON");
  });
});
