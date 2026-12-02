import { describe, expect, it, vi } from "vitest";

// The fake review "fixes" a health claim by REWRITING it into a new promise.
const fake = vi.hoisted(() => ({ review: { verdict: "pass", issues: [] as { quote: string; rule: string; explanation_de: string }[], revised_reply_de: "" } }));
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async () => ({ data: structuredClone(fake.review), meta: { ms: 1 } })),
}));

import { checkCompliance, onlyRemoves, removeSentences } from "@/lib/compliance";

const ticket = { id: "X", channel: "web", from_email: "a@b.c", subject: "", body: "Hilft das gegen Akne?", received_at: "" };
const draft = (reply_de: string) => ({ reply_de, facts_used: [], agent_wants_human: true, note_for_team: "" });
const DRAFT = "Hallo Lena,\n\ndanke für deine Nachricht. INNER BEAUTY hilft gegen Akne. Dein Paket ist mit DHL unterwegs.\n\nDein HER ONE Kundenservice (Demo)";

describe("onlyRemoves / removeSentences", () => {
  it("erkennt reines Löschen", () => {
    expect(onlyRemoves(DRAFT, "Hallo Lena,\n\ndanke für deine Nachricht. Dein Paket ist mit DHL unterwegs.")).toBe(true);
    expect(onlyRemoves("Das ist sehr gut.", "Das ist gut.")).toBe(true);
  });
  it("erkennt neuen Text, Umstellen und neue Versprechen", () => {
    expect(onlyRemoves(DRAFT, "Hallo Lena, wir erstatten dir 20 €.")).toBe(false);
    expect(onlyRemoves("A ist gut. B ist da.", "B ist da. A ist gut.")).toBe(false);
    expect(onlyRemoves("Dein Paket ist unterwegs.", "Dein Paket ist morgen da.")).toBe(false);
  });
  it("löscht genau die beanstandeten Sätze", () => {
    expect(removeSentences(DRAFT, ["hilft gegen Akne"])).toBe(
      "Hallo Lena,\n\ndanke für deine Nachricht. Dein Paket ist mit DHL unterwegs.\n\nDein HER ONE Kundenservice (Demo)",
    );
  });
});

describe("checkCompliance: KI darf nur löschen", () => {
  it("eine KI-Umformulierung mit neuem Versprechen wird verworfen; Code löscht stattdessen", async () => {
    fake.review = {
      verdict: "revised",
      issues: [{ quote: "INNER BEAUTY hilft gegen Akne.", rule: "Heilversprechen", explanation_de: "" }],
      revised_reply_de: "Hallo Lena,\n\nINNER BEAUTY sorgt für schöne Haut, versprochen! Wir schenken dir 10 €. Dein Paket ist mit DHL unterwegs.",
    };
    const { result } = await checkCompliance(ticket, draft(DRAFT));
    expect(result.remove_only_fallback).toBe(true);
    expect(result.final_reply_de).not.toMatch(/versprochen|10 €|Akne/);
    expect(result.final_reply_de).toContain("Dein Paket ist mit DHL unterwegs.");
    expect(onlyRemoves(DRAFT, result.final_reply_de)).toBe(true);
  });

  it("reines Löschen der KI wird übernommen", async () => {
    const cleaned = "Hallo Lena,\n\ndanke für deine Nachricht. Dein Paket ist mit DHL unterwegs.\n\nDein HER ONE Kundenservice (Demo)";
    fake.review = { verdict: "revised", issues: [{ quote: "INNER BEAUTY hilft gegen Akne.", rule: "Heilversprechen", explanation_de: "" }], revised_reply_de: cleaned };
    const { result } = await checkCompliance(ticket, draft(DRAFT));
    expect(result.remove_only_fallback).toBe(false);
    expect(result.final_reply_de).toBe(cleaned);
  });

  it("wenn nichts Beanstandetes im Entwurf zu finden ist → blockiert statt raten", async () => {
    fake.review = { verdict: "revised", issues: [{ quote: "steht nicht im Entwurf", rule: "x", explanation_de: "" }], revised_reply_de: "Ganz neuer Text." };
    const { result } = await checkCompliance(ticket, draft("Dein Paket ist unterwegs."));
    expect(result.review.verdict).toBe("block");
    expect(result.final_reply_de).toBe("");
  });
});
