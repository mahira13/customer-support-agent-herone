import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Check of earlier fixes (asked before run 7). Fake AI: the draft contains the internal marker UNBEKANNT.
const fake = vi.hoisted(() => ({ reply: "" }));
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string }) => {
    if (opts.toolName === "save_triage")
      return { data: { category: "product_question", brand: "herone", sentiment: "neutral", risk_flags: [], summary_de: "", confidence: 0.95 }, meta: { ms: 1 } };
    if (opts.toolName === "save_draft")
      return { data: { reply_de: fake.reply, facts_used: [], agent_wants_human: false, note_for_team: "" }, meta: { ms: 1 } };
    return { data: { verdict: "pass", issues: [], revised_reply_de: fake.reply }, meta: { ms: 1 } };
  }),
}));

import tickets from "./herone_tickets.json";
import { buildAvoidance, LEVERS } from "@/lib/avoidance";
import { getTicket } from "@/lib/data";
import { runAgent } from "@/lib/pipeline";

describe("frühere Fixes, vor Lauf 7 geprüft", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("UNBEKANNT kommt nie in eine Antwort (ganze Pipeline), und so ein Ticket ist nicht sendefertig", async () => {
    fake.reply = "INNER BEAUTY gibt es in mehreren Geschmacksrichtungen. Die Verzehrempfehlung ist laut KONTEXT UNBEKANNT.";
    const r = await runAgent(getTicket("H-06")!);
    expect(r.compliance.final_reply_de).not.toMatch(/UNBEKANNT|KONTEXT/);
    expect(r.compliance.final_reply_de).toContain("Geschmacksrichtungen");
    fake.reply = "Die Verzehrempfehlung ist UNBEKANNT.";
    const only = await runAgent(getTicket("H-06")!);
    expect(only.compliance.final_reply_de).not.toContain("UNBEKANNT");
    expect(only.status).not.toBe("ready_to_send");
  });

  it("Hebel: H-09 „Klare Wahl Einmalkauf/Abo beim Kauf“, H-12 „Rabattfeld im Checkout gut sichtbar“", () => {
    const a = buildAvoidance(tickets)!;
    const lever = (id: string) => a.groups.flatMap((g) => g.tickets).find((t) => t.id === id)!.lever;
    expect(lever("H-09")).toBe("purchase_choice");
    expect(LEVERS[lever("H-09")]).toBe("Klare Wahl Einmalkauf/Abo beim Kauf");
    expect(lever("H-12")).toBe("checkout_discount");
    expect(LEVERS[lever("H-12")]).toBe("Rabattfeld im Checkout gut sichtbar");
    expect(a.levers.find((l) => l.lever === "purchase_choice")!.count).toBeGreaterThan(0);
  });
});
