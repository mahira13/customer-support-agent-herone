import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Fake AI: the draft has no doctor referral; the review lets it pass.
const fake = vi.hoisted(() => ({ reply: "", category: "health" }));
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string }) => {
    if (opts.toolName === "save_triage")
      return { data: { category: fake.category, brand: "herone", sentiment: "neutral", risk_flags: [], summary_de: "", confidence: 0.95 }, meta: { ms: 1 } };
    if (opts.toolName === "save_draft")
      return { data: { reply_de: fake.reply, facts_used: [], agent_wants_human: true, note_for_team: "" }, meta: { ms: 1 } };
    return { data: { verdict: "pass", issues: [], revised_reply_de: fake.reply }, meta: { ms: 1 } };
  }),
}));

import { getTicket } from "@/lib/data";
import { runAgent } from "@/lib/pipeline";
import { addHealthReferral } from "@/lib/compliance";

const SIG = "Dein HER ONE Kundenservice (Demo)";
const REF = "Bei gesundheitlichen Beschwerden sprich bitte mit deiner Ärztin oder deinem Arzt.";

describe("addHealthReferral (reiner Code)", () => {
  it("fügt den Satz vor Gruß und Unterschrift ein", () => {
    expect(addHealthReferral(`Hi,\n\nText.\n\nLiebe Grüße\n${SIG}`, REF, SIG)).toBe(`Hi,\n\nText.\n\n${REF}\n\nLiebe Grüße\n\n${SIG}`);
  });
  it("nichts tun, wenn schon auf Ärztin/Arzt verwiesen wird", () => {
    expect(addHealthReferral(`Hi,\n\nBitte frag deine Ärztin.\n\n${SIG}`, REF, SIG)).toBeNull();
    expect(addHealthReferral(`Hi,\n\nSprich mit deinem Arzt.\n\n${SIG}`, REF, SIG)).toBeNull();
  });
  it("„Arzneimittel“ ist kein Verweis auf eine Ärztin", () => {
    expect(addHealthReferral(`Hi,\n\nNahrungsergänzungsmittel sind keine Arzneimittel.\n\n${SIG}`, REF, SIG)).not.toBeNull();
  });
  it("nichts tun bei leerer (blockierter) Antwort", () => {
    expect(addHealthReferral("", REF, SIG)).toBeNull();
  });
});

describe("Pipeline: Gesundheit → Team, Verweis auf Ärztin/Arzt (Fake-KI)", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("H-15 Schwangerschaft ohne Verweis: Code fügt den festen Satz ein", async () => {
    fake.reply = `Hi Lena,\n\nNahrungsergänzungsmittel sind keine Arzneimittel. Unser Team meldet sich bei dir.\n\n${SIG}`;
    const r = await runAgent(getTicket("H-15")!);
    expect(r.routing.route).toBe("Team");
    expect(r.compliance.health_referral_added).toBe(true);
    expect(r.compliance.final_reply_de).toContain(REF);
  });

  it("Verweis schon drin: nichts ergänzt", async () => {
    fake.reply = `Hi Lena,\n\nBitte sprich mit deiner Ärztin. Unser Team meldet sich bei dir.\n\n${SIG}`;
    const r = await runAgent(getTicket("H-15")!);
    expect(r.compliance.health_referral_added).toBeFalsy();
    expect(r.compliance.final_reply_de).not.toContain(REF);
  });

  it("Team-Ticket ohne Gesundheitsbezug (H-20 Datenschutz): kein Verweis", async () => {
    fake.category = "data_request";
    fake.reply = `Hi,\n\nDazu können wir keine Auskunft geben. Unser Team meldet sich bei dir.\n\n${SIG}`;
    const r = await runAgent({ ...getTicket("H-20")! });
    expect(r.routing.route).toBe("Team");
    expect(r.compliance.final_reply_de).not.toContain(REF);
    fake.category = "health";
  });
});
