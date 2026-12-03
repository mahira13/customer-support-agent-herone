import { describe, expect, it } from "vitest";
import { decideStatus, PROMPT_MARKER_REASON } from "@/lib/pipeline";
import type { ComplianceResult } from "@/lib/types";

// Run 7 (H-24) and the H-24 check after run 9 were "ready to send" with the claims list's label in the reply:
// "… Betätigung. NUR MIT BEDINGUNG in derselben Antwort: bei einer täglichen Aufnahme von 3 g Kreatin."
// Code rule: a reply with an internal prompt marker never goes out without a person.
const triage = { category: "product_question", brand: "herone", sentiment: "neutral" as const, risk_flags: [], summary_de: "", confidence: 0.99 };
const ctx = { order: null, order_found_by: null, products: [], batch: null };
const draft = { reply_de: "", facts_used: [], agent_wants_human: false, note_for_team: "" };
const done = (final: string): ComplianceResult => ({ rule_hits_draft: [], review: { verdict: "pass", issues: [], revised_reply_de: final }, rule_hits_final: [], final_reply_de: final });
const route = { route: "Automatisierung" as const, reason: "", flags: [], decided_by: "ai_category" as const };

describe("interner Hinweis aus dem Prompt in der Antwort", () => {
  it("„NUR MIT BEDINGUNG“ (Antwort aus Lauf 7, H-24): nicht sendefertig, Grund mit dem Fund", () => {
    const reply = "Kreatin erhöht die körperliche Leistung bei Schnellkrafttraining im Rahmen kurzzeitiger intensiver körperlicher Betätigung. NUR MIT BEDINGUNG in derselben Antwort: bei einer täglichen Aufnahme von 3 g Kreatin.";
    const d = decideStatus(triage, ctx, draft, done(reply), route);
    expect(d.status).toBe("needs_review");
    expect(d.reasons).toContain(`${PROMPT_MARKER_REASON}: „NUR MIT BEDINGUNG“`);
  });

  it("Abschnittsmarken wie <<<ENDE_FAQ>>>: nicht sendefertig", () => {
    expect(decideStatus(triage, ctx, draft, done("Versand kostet 5,90 €. <<<ENDE_FAQ>>>"), route).status).toBe("needs_review");
  });

  it("dieselbe Aussage mit Bedingung als normaler Satz bleibt sendefertig", () => {
    const reply = "Kreatin erhöht die körperliche Leistung bei Schnellkrafttraining im Rahmen kurzzeitiger intensiver körperlicher Betätigung, bei einer täglichen Aufnahme von 3 g Kreatin.";
    expect(decideStatus(triage, ctx, draft, done(reply), route).status).toBe("ready_to_send");
  });
});
