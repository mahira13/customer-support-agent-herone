import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Fake AI. The review deletes the whole reply with the category in fake.category (run 7, M-03: "tone").
const fake = vi.hoisted(() => ({ category: "tone", reviewSystem: "" }));
const DRAFT = "You can pause your subscription in the customer portal. If you have trouble, write to hello@her.one.";
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string; system: string }) => {
    if (opts.toolName === "save_triage")
      return { data: { category: "subscription_change", brand: "herone", sentiment: "neutral", risk_flags: [], summary_de: "", confidence: 0.95 }, meta: { ms: 1 } };
    if (opts.toolName === "save_draft")
      return { data: { reply_de: DRAFT, facts_used: [], agent_wants_human: false, note_for_team: "" }, meta: { ms: 1 } };
    fake.reviewSystem = opts.system;
    const issues = DRAFT.split(/(?<=\.)\s+/).map((quote) => ({ quote, rule: "x", category: fake.category, explanation_de: "" }));
    return { data: { verdict: "revised", issues, revised_reply_de: "" }, meta: { ms: 1 } };
  }),
}));

import messy from "./herone_messy.json";
import { decideStatus, EMPTY_AFTER_CHECK, runAgent } from "@/lib/pipeline";
import type { ComplianceResult, Ticket } from "@/lib/types";

const m03 = messy.find((t) => t.id === "M-03")! as unknown as Ticket;

describe("M-03: Sprache ist kein Grund, Ton löscht nie die ganze Antwort", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("Prüf-Prompt: Sprache der Kundin ist richtig, nie Grund für tone, nie ganze Antwort wegen Ton löschen", async () => {
    fake.category = "tone";
    await runAgent(m03);
    expect(fake.reviewSystem).toContain("Du beurteilst Ton und Inhalt, NIE die Sprache");
    expect(fake.reviewSystem).toContain("Wegen „tone“ darfst du nie die ganze Antwort löschen");
  });

  it("Prüfung löscht alles nur wegen „tone“: Code behält den Entwurf, ein Mensch prüft", async () => {
    fake.category = "tone";
    const r = await runAgent(m03);
    expect(r.compliance.tone_deletion_discarded).toBe(true);
    expect(r.compliance.final_reply_de).toContain("You can pause your subscription");
    expect(r.compliance.final_reply_de.startsWith("Hi Julia,")).toBe(true);
    expect(r.status).toBe("needs_review");
  });

  it("Prüfung löscht alles aus inhaltlichem Grund: blockiert, „Entwurf leer nach Prüfung“", async () => {
    fake.category = "invented_fact";
    const r = await runAgent(m03);
    expect(r.compliance.final_reply_de).toBe("");
    expect(r.status).toBe("blocked");
    expect(r.status_reasons[0]).toBe(EMPTY_AFTER_CHECK);
  });

  it("decideStatus: leere Antwort ist nie sendefertig, auch wenn sonst alles passt", () => {
    const triage = { category: "order_status", brand: "herone", sentiment: "neutral" as const, risk_flags: [], summary_de: "", confidence: 0.99 };
    const c: ComplianceResult = { rule_hits_draft: [], review: { verdict: "pass", issues: [], revised_reply_de: "" }, rule_hits_final: [], final_reply_de: "  " };
    const order = { order_number: "#1" } as never;
    const d = decideStatus(triage, { order, order_found_by: "email", products: [], batch: null }, { reply_de: "", facts_used: [], agent_wants_human: false, note_for_team: "" }, c);
    expect(d.status).toBe("blocked");
    expect(d.reasons).toEqual([EMPTY_AFTER_CHECK]);
  });
});
