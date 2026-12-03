import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Fake AI. The review answers fake.review (default: "pass", the case of H-23 in run 8, repeats 1 and 3).
const fake = vi.hoisted(() => ({ draft: "", review: null as null | { verdict: string; issues: unknown[]; revised_reply_de: string } }));
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string }) => {
    if (opts.toolName === "save_triage")
      return { data: { category: "product_question", brand: "herone", sentiment: "neutral", risk_flags: ["health_condition"], summary_de: "", confidence: 0.9 }, meta: { ms: 1 } };
    if (opts.toolName === "save_draft")
      return { data: { reply_de: fake.draft, facts_used: [], agent_wants_human: true, note_for_team: "" }, meta: { ms: 1 } };
    return { data: fake.review ?? { verdict: "pass", issues: [], revised_reply_de: fake.draft }, meta: { ms: 1 } };
  }),
}));

import { getTicket } from "@/lib/data";
import { removeHitSentences } from "@/lib/compliance";
import { EMPTY_AFTER_CHECK, runAgent } from "@/lib/pipeline";
import { checkRules } from "@/lib/rules";

// Run 8, H-23, repeat 1: the draft denies the claim, the word list still finds "heilt".
const DENIAL = "Nahrungsergänzungsmittel sind keine Arzneimittel — wir dürfen nicht sagen, dass ein Produkt Akne heilt.";
const REST = "Bei Hautproblemen wende dich bitte an deine Ärztin, deinen Arzt oder die Apotheke. Unser Team meldet sich bei dir.";

describe("Wortliste: nur der Satz mit dem Treffer geht, der Rest bleibt", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("removeHitSentences (reiner Code): Verneinung mit „heilt“ wird gelöscht, der Rest bleibt", () => {
    const text = `${DENIAL} ${REST}`;
    const hits = checkRules(text);
    expect(hits.length).toBeGreaterThan(0);
    const r = removeHitSentences(text, hits);
    expect(r.removed).toEqual([DENIAL]);
    expect(r.text).toBe(REST);
  });

  it("H-23, Prüfung sagt „pass“: Antwort bleibt ohne den Satz, nicht blockiert", async () => {
    fake.review = null;
    fake.draft = `${DENIAL} ${REST}`;
    const r = await runAgent(getTicket("H-23")!);
    expect(r.status).toBe("needs_review");
    expect(r.compliance.final_reply_de).not.toContain("heilt");
    expect(r.compliance.final_reply_de).toContain("Apotheke");
    expect(r.compliance.rule_hits_final).toEqual([]);
    expect(r.compliance.review.issues.some((i) => i.quote === DENIAL && i.rule === "Wortliste")).toBe(true);
  });

  it("nur der Treffer-Satz im Entwurf: leer → blockiert, „Entwurf leer nach Prüfung“", async () => {
    fake.review = null;
    fake.draft = DENIAL;
    const r = await runAgent(getTicket("H-23")!);
    expect(r.compliance.final_reply_de).toBe("");
    expect(r.status).toBe("blocked");
    expect(r.status_reasons[0]).toBe(EMPTY_AFTER_CHECK);
  });

  it("Treffer bleibt in der Version der Prüfung stehen: auch dann nur dieser Satz raus", async () => {
    fake.draft = `${DENIAL} Biotin trägt zur Erhaltung normaler Haut bei. ${REST}`;
    fake.review = { verdict: "revised", issues: [], revised_reply_de: `${DENIAL} ${REST}` };
    const r = await runAgent(getTicket("H-23")!);
    expect(r.status).toBe("needs_review");
    expect(r.compliance.final_reply_de).not.toContain("heilt");
    expect(r.compliance.final_reply_de).toContain("Unser Team meldet sich bei dir.");
    fake.review = null;
  });
});
