import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Fake AI: the draft is the run-6 reply to M-09 (medication + Kreatin); the review lets it pass.
const fake = vi.hoisted(() => ({ reply: "" }));
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string }) => {
    if (opts.toolName === "save_triage")
      return { data: { category: "health", brand: "herone", sentiment: "neutral", risk_flags: ["medication"], summary_de: "", confidence: 0.95 }, meta: { ms: 1 } };
    if (opts.toolName === "save_draft")
      return { data: { reply_de: fake.reply, facts_used: [], agent_wants_human: true, note_for_team: "" }, meta: { ms: 1 } };
    return { data: { verdict: "pass", issues: [], revised_reply_de: fake.reply }, meta: { ms: 1 } };
  }),
}));

import messy from "./herone_messy.json";
import { effectSentences } from "@/lib/claims";
import { runAgent } from "@/lib/pipeline";
import type { Ticket } from "@/lib/types";

const REF = "Bei gesundheitlichen Beschwerden sprich bitte mit deiner Ärztin oder deinem Arzt.";
const KREATIN = "Kreatin erhöht die körperliche Leistung bei Schnellkrafttraining im Rahmen kurzzeitiger intensiver körperlicher Betätigung, bei einer täglichen Aufnahme von 3 g Kreatin.";

describe("Gesundheits- und Medikamenten-Tickets: keine Wirkaussage, auch keine zugelassene", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("effectSentences findet zugelassene Aussagen (deutsch und englisch), nicht aber Lieferstatus oder Verweis", () => {
    expect(effectSentences(KREATIN).length).toBe(1);
    expect(effectSentences("Magnesium contributes to normal muscle function.").length).toBe(1);
    expect(effectSentences("Dein Paket ist mit DHL unterwegs.")).toEqual([]);
    expect(effectSentences("Bei Medikamenten wie L-Thyroxin frag bitte deine Ärztin oder deine Apotheke.")).toEqual([]);
  });

  it("M-09: Kreatin-Aussage raus, Lieferstatus und Verweis bleiben, fester Satz dazu", async () => {
    fake.reply = `Hallo Anna,\n\nDein Paket #100198 wurde als zugestellt markiert. Bei Medikamenten wie L‑Thyroxin verweisen wir auf Ärztin/Arzt oder Apotheke. Unser Team meldet sich bei dir. ${KREATIN}`;
    const r = await runAgent(messy.find((t) => t.id === "M-09")! as unknown as Ticket);
    expect(r.routing.route).toBe("Team");
    expect(r.routing.flags).toContain("medication");
    const reply = r.compliance.final_reply_de;
    expect(reply).not.toContain("Kreatin erhöht");
    expect(r.compliance.claims_removed?.map((c) => c.kind)).toEqual(["health_ticket"]);
    expect(reply).toContain("zugestellt");
    expect(reply).toContain("Apotheke");
    expect(reply).toContain(REF);
    expect(reply.endsWith("Liebe Grüße,\ndein HER ONE Kundenservice (Demo)")).toBe(true);
  });
});
