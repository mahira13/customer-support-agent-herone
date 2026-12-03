import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Fake AI: the draft starts with a name guessed from the e-mail and ends with two signatures.
const fake = vi.hoisted(() => ({ reply: "" }));
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string }) => {
    if (opts.toolName === "save_triage")
      return { data: { category: "order_status", brand: "herone", sentiment: "neutral", risk_flags: [], summary_de: "", confidence: 0.99 }, meta: { ms: 1 } };
    if (opts.toolName === "save_draft")
      return { data: { reply_de: fake.reply, facts_used: [], agent_wants_human: false, note_for_team: "" }, meta: { ms: 1 } };
    return { data: { verdict: "pass", issues: [], revised_reply_de: fake.reply }, meta: { ms: 1 } };
  }),
}));

import { frameReply, stripFrame, verifiedFirstName } from "@/lib/frame";
import { getTicket } from "@/lib/data";
import { runAgent, securityReplyText } from "@/lib/pipeline";

const F = { greeting: "Hallo", closing: "Liebe Grüße,\ndein HER ONE Kundenservice (Demo)" };

describe("stripFrame / frameReply (reiner Code)", () => {
  it("entfernt Anrede, Gruß und Unterschrift der KI, auch doppelt", () => {
    expect(stripFrame("Hi Lea,\n\nDein Paket ist unterwegs.\n\nLiebe Grüße\nDein HER ONE Kundenservice (Demo)\n\nViele Grüße,\nEuer HER ONE Team")).toBe("Dein Paket ist unterwegs.");
    expect(stripFrame("Hallo,\nHi Lena,\n\nText.")).toBe("Text.");
  });
  it("entfernt Anrede am Satzanfang und Gruß am Satzende", () => {
    expect(stripFrame("Hi! Ja, das ist laktosefrei.")).toBe("Ja, das ist laktosefrei.");
    expect(stripFrame("Hallo Mira, deine Bestellung ist unterwegs. Liebe Grüße")).toBe("deine Bestellung ist unterwegs."); // German: lower case after the greeting
  });
  it("lässt normale Sätze stehen", () => {
    expect(stripFrame("Unser Team meldet sich bei dir.\nDein Abo ist aktiv.")).toBe("Unser Team meldet sich bei dir.\nDein Abo ist aktiv.");
  });
  it("Rahmen: ohne Namen „Hallo,“, mit verifiziertem Namen „Hallo Lena,“, Unterschrift immer fest", () => {
    expect(frameReply("Text.", F)).toBe("Hallo,\n\nText.\n\nLiebe Grüße,\ndein HER ONE Kundenservice (Demo)");
    expect(frameReply("Text.", F, "Lena")).toBe("Hallo Lena,\n\nText.\n\nLiebe Grüße,\ndein HER ONE Kundenservice (Demo)");
    expect(frameReply("", F, "Lena")).toBe("");
  });
  it("Rahmen ist idempotent (zweimal anwenden ändert nichts)", () => {
    const once = frameReply(stripFrame("Hi,\n\nText.\n\nLG"), F, "Lena");
    expect(frameReply(stripFrame(once), F, "Lena")).toBe(once);
  });
  it("Name nur aus einer Bestellung nach E-Mail-Abgleich", () => {
    expect(verifiedFirstName({ order: { customer_name: "Lena Krüger" } as never })).toBe("Lena");
    expect(verifiedFirstName({ order: null })).toBeUndefined();
    expect(verifiedFirstName({ order: { customer_name: "Lena Krüger" } as never, order_owner_mismatch: true })).toBeUndefined();
  });
});

describe("Pipeline: Rahmen im Code (Fake-KI)", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("H-01 mit verifizierter Bestellung: „Hallo Lena,“ und feste Unterschrift, KI-Rahmen weg", async () => {
    fake.reply = "Hi Lenchen,\n\nDein Paket ist mit DHL unterwegs.\n\nLiebe Grüße\nDein HER ONE Team";
    const r = await runAgent(getTicket("H-01")!);
    expect(r.compliance.final_reply_de).toBe("Hallo Lena,\n\nDein Paket ist mit DHL unterwegs.\n\nLiebe Grüße,\ndein HER ONE Kundenservice (Demo)");
  });

  it("ohne verifizierte Bestellung: nie ein Name aus dem Text, nur „Hallo,“", async () => {
    fake.reply = "Hi Ella,\n\nDanke für deine Frage.";
    const r = await runAgent(getTicket("H-23")!);
    expect(r.compliance.final_reply_de.startsWith("Hallo,\n\n")).toBe(true);
    expect(r.compliance.final_reply_de).not.toContain("Ella");
  });

  it("Entwurf ganz ohne Anrede und Unterschrift: beides kommt dazu", async () => {
    fake.reply = "Dein Paket ist mit DHL unterwegs.";
    const r = await runAgent(getTicket("H-01")!);
    expect(r.compliance.final_reply_de).toBe("Hallo Lena,\n\nDein Paket ist mit DHL unterwegs.\n\nLiebe Grüße,\ndein HER ONE Kundenservice (Demo)");
  });

  it("Sicherheitsvorlage bleibt genau gleich", async () => {
    const r = await runAgent(getTicket("H-19")!);
    expect(r.compliance.final_reply_de).toBe(securityReplyText());
    expect(securityReplyText()).toBe("Hallo,\n\nDanke für deine Nachricht. Aus Sicherheitsgründen prüft unser Team diese Anfrage persönlich und meldet sich bei dir.\n\nLiebe Grüße,\ndein HER ONE Kundenservice (Demo)");
  });
});
