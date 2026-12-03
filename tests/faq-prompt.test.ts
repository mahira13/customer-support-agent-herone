import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The real draft and review prompts (fake AI records them): only FAQ sections labeled "Bot" reach them.
const seen = vi.hoisted(() => ({ prompts: [] as string[] }));
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string; system: string; user: string }) => {
    seen.prompts.push(`${opts.system}\n${opts.user}`);
    if (opts.toolName === "save_triage")
      return { data: { category: "return", brand: "herone", sentiment: "neutral", risk_flags: [], summary_de: "", confidence: 0.95 }, meta: { ms: 1 } };
    if (opts.toolName === "save_draft")
      return { data: { reply_de: "Unser Team meldet sich bei dir.", facts_used: [], agent_wants_human: true, note_for_team: "" }, meta: { ms: 1 } };
    return { data: { verdict: "pass", issues: [], revised_reply_de: "Unser Team meldet sich bei dir." }, meta: { ms: 1 } };
  }),
}));

import { buildKnowledge } from "@/lib/knowledge";
import { runAgent } from "@/lib/pipeline";

const norm = (s: string) => s.replace(/\*\*/g, "").replace(/\s+/g, " ");

describe("FAQ im Prompt: nur Bereiche mit Label Bot", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("Entwurf und Prüfung bekommen Bot-Bereiche, aber keinen Satz aus Rückgabe oder Garantie, auch bei einem Rückgabe-Ticket", async () => {
    seen.prompts = [];
    await runAgent({ id: "T", channel: "email", from_email: "x@example.com", subject: "Rückgabe", body: "Ich möchte ungeöffnete Ware zurückschicken.", received_at: "" });
    const draftAndReview = seen.prompts.filter((p) => p.includes("<<<FAQ>>>") || p.includes("FAQ"));
    expect(draftAndReview.length).toBeGreaterThanOrEqual(2);
    const facts = buildKnowledge().facts;
    const notBot = facts.filter((f) => !f.used_by.includes("Bot"));
    expect(new Set(notBot.map((f) => f.section))).toEqual(new Set(["Rückgabe / Widerruf", "60 Tage Geld-zurück-Garantie"]));
    for (const p of draftAndReview) {
      const text = norm(p);
      for (const f of notBot) expect(text, `${f.section}: ${f.text}`).not.toContain(f.text);
      expect(text).not.toContain("## Rückgabe");
      expect(text).not.toContain("## 60 Tage Geld-zurück-Garantie");
    }
    // Bot sections are there
    const draft = norm(draftAndReview[0]);
    for (const f of facts.filter((x) => x.used_by.includes("Bot"))) expect(draft).toContain(f.text);
  });
});
