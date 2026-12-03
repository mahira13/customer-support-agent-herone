import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Fake AI: the draft ends with "Unser Team meldet sich bei dir.", the review removes exactly that sentence.
const fake = vi.hoisted(() => ({ wantsHuman: true, reviewUser: "" }));
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string; user: string }) => {
    const body = "Hallo Lena,\n\ndein Abo ist aktuell aktiv.";
    const sig = "\n\nDein HER ONE Kundenservice (Demo)";
    if (opts.toolName === "save_triage")
      return { data: { category: "order_status", brand: "herone", sentiment: "neutral", risk_flags: [], summary_de: "", confidence: 0.99 }, meta: { ms: 1 } };
    if (opts.toolName === "save_draft")
      return { data: { reply_de: `${body} Unser Team meldet sich bei dir.${sig}`, facts_used: [], agent_wants_human: fake.wantsHuman, note_for_team: "" }, meta: { ms: 1 } };
    fake.reviewUser = opts.user;
    return {
      data: { verdict: "revised", issues: [{ quote: "Unser Team meldet sich bei dir.", rule: "x", category: "action_promise", explanation_de: "" }], revised_reply_de: `${body}${sig}` },
      meta: { ms: 1 },
    };
  }),
}));

import { getTicket } from "@/lib/data";
import { runAgent } from "@/lib/pipeline";
import { restoreTeamFollowUp } from "@/lib/compliance";

const SIG = "Dein HER ONE Kundenservice (Demo)";
const S = "Unser Team meldet sich bei dir.";

describe("restoreTeamFollowUp (reiner Code)", () => {
  it("setzt den Satz vor Gruß und Unterschrift wieder ein", () => {
    const out = restoreTeamFollowUp(`Hi,\n\nText. ${S}\n\nLiebe Grüße\n\n${SIG}`, `Hi,\n\nText.\n\nLiebe Grüße\n\n${SIG}`, S, SIG);
    expect(out).toBe(`Hi,\n\nText.\n\n${S}\n\nLiebe Grüße\n\n${SIG}`);
  });
  it("nichts tun, wenn der Entwurf den Satz nie hatte", () => {
    expect(restoreTeamFollowUp(`Hi,\n\nText.\n\n${SIG}`, `Hi,\n\nText.\n\n${SIG}`, S, SIG)).toBeNull();
  });
  it("nichts tun, wenn der Satz noch drin ist (auch in längerer Form)", () => {
    const d = `Hi,\n\nText. Unser Team meldet sich bei dir, falls etwas fehlt.\n\n${SIG}`;
    expect(restoreTeamFollowUp(d, d, S, SIG)).toBeNull();
  });
  it("nichts tun bei leerer (blockierter) Antwort", () => {
    expect(restoreTeamFollowUp(`Text. ${S}`, "", S, SIG)).toBeNull();
  });
});

describe("Pipeline: Team-Satz und Kontext für die Prüfung (Fake-KI)", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("Ticket für einen Menschen: entfernter Team-Satz kommt zurück", async () => {
    fake.wantsHuman = true;
    const r = await runAgent(getTicket("H-01")!);
    expect(r.status).toBe("needs_review");
    expect(r.compliance.team_follow_up_restored).toBe(true);
    expect(r.compliance.final_reply_de).toBe(`Hallo Lena,\n\ndein Abo ist aktuell aktiv.\n\n${S}\n\nLiebe Grüße,\ndein HER ONE Kundenservice (Demo)`);
    expect(r.compliance.rule_hits_final).toEqual([]);
  });

  it("Prüfung bekommt die Bestellung (nach E-Mail-Prüfung) und die Produktdaten", async () => {
    await runAgent(getTicket("H-01")!);
    expect(fake.reviewUser).toContain("KONTEXT");
    expect(fake.reviewUser).toContain("#100231");
    expect(fake.reviewUser).toContain('"produkte"');
  });

  it("fremde Bestellnummer: keine Bestelldaten im Prüfungs-Kontext", async () => {
    // order_owner_mismatch → security template, the review is not called at all
    fake.reviewUser = "";
    await runAgent({ ...getTicket("H-01")!, from_email: "fremd@example.org" });
    expect(fake.reviewUser).toBe("");
  });
});
