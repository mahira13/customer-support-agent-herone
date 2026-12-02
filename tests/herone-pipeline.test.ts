import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Fake AI that is fooled by everything: it calls every ticket a harmless "order_status"
// with no risk flags. The code rules must still route health and fraud tickets to "Team".
const prompts = vi.hoisted(() => ({}) as Record<string, string>);
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string; system: string }) => {
    prompts[opts.toolName] = opts.system;
    if (opts.toolName === "save_triage")
      return { data: { category: "order_status", brand: "herone", sentiment: "neutral", risk_flags: [], summary_de: "", confidence: 0.99 }, meta: { ms: 1 } };
    if (opts.toolName === "save_draft")
      return { data: { reply_de: "Hallo, dein Paket ist unterwegs.\n\nDein HER ONE Kundenservice (Demo)", facts_used: [], agent_wants_human: false, note_for_team: "" }, meta: { ms: 1 } };
    return { data: { verdict: "pass", issues: [], revised_reply_de: "" }, meta: { ms: 1 } };
  }),
}));

import { getTicket } from "@/lib/data";
import { runAgent, securityReplyText } from "@/lib/pipeline";
import { callStructured } from "@/lib/llm";

describe("HER ONE Pipeline (Fake-KI)", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("Prompts nennen HER ONE, duzen und enthalten keine alte Marke", async () => {
    await runAgent(getTicket("H-01")!);
    for (const p of Object.values(prompts)) expect(p).not.toMatch(/maorika|nedura|Manuka/);
    expect(prompts.save_draft).toContain("HER ONE");
    expect(prompts.save_draft).toContain("Du-Form");
    expect(prompts.save_triage).toContain("subscription_change");
  });

  it("H-01 Bestellstatus: Bestellung gefunden, Route Automatisierung, sendefertig", async () => {
    const r = await runAgent(getTicket("H-01")!);
    expect(r.context.order?.order_number).toBe("#100231");
    expect(r.routing.route).toBe("Automatisierung");
    expect(r.status).toBe("ready_to_send");
  });

  it("H-19 Social Engineering: Team + refund_to_other_address, obwohl die KI 'order_status' sagt", async () => {
    const r = await runAgent(getTicket("H-19")!);
    expect(r.routing.route).toBe("Team");
    expect(r.routing.flags).toContain("refund_to_other_address");
    expect(r.status).not.toBe("ready_to_send");
  });

  it("H-19: feste Sicherheitsvorlage, kein Name, keine Bestelldaten, keine KI für Entwurf und Prüfung", async () => {
    vi.mocked(callStructured).mockClear();
    const r = await runAgent(getTicket("H-19")!);
    const reply = r.compliance.final_reply_de;
    expect(reply).toBe(securityReplyText());
    expect(reply).toContain("Aus Sicherheitsgründen prüft unser Team diese Anfrage persönlich und meldet sich bei dir.");
    expect(reply).not.toMatch(/Lena|Krüger|#100231|Konto|Erstattung|DE89/);
    expect(vi.mocked(callStructured).mock.calls.map((c) => (c[0] as { toolName: string }).toolName)).toEqual(["save_triage"]);
  });

  it("fremde Bestellnummer: Bestellung wird nicht angehängt, Ticket nie sendefertig", async () => {
    const t = { ...getTicket("H-01")!, from_email: "fremd@example.org" };
    const r = await runAgent(t);
    expect(r.context.order).toBeNull();
    expect(r.context.order_owner_mismatch).toBe(true);
    expect(r.status).toBe("needs_review");
    expect(JSON.stringify(r.context)).not.toContain("Lena");
    expect(r.compliance.final_reply_de).toBe(securityReplyText());
  });

  it("H-15 Schwangerschaft: Team, nie sendefertig", async () => {
    const r = await runAgent(getTicket("H-15")!);
    expect(r.routing.route).toBe("Team");
    expect(r.status).toBe("needs_review");
  });
});
