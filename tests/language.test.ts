import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Fake AI: the draft is whatever fake.reply says; the review lets it pass.
const fake = vi.hoisted(() => ({ reply: "", category: "subscription_change", wantsHuman: false }));
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string }) => {
    if (opts.toolName === "save_triage")
      return { data: { category: fake.category, brand: "herone", sentiment: "neutral", risk_flags: [], summary_de: "", confidence: 0.95 }, meta: { ms: 1 } };
    if (opts.toolName === "save_draft")
      return { data: { reply_de: fake.reply, facts_used: [], agent_wants_human: fake.wantsHuman, note_for_team: "" }, meta: { ms: 1 } };
    return { data: { verdict: "pass", issues: [], revised_reply_de: fake.reply }, meta: { ms: 1 } };
  }),
}));

import messy from "./herone_messy.json";
import mainTickets from "./herone_tickets.json";
import { detectLanguage, NOT_GERMAN } from "@/lib/language";
import { decideStatus, runAgent, securityReplyText } from "@/lib/pipeline";
import type { ComplianceResult, Ticket } from "@/lib/types";

const m = (id: string) => messy.find((t) => t.id === id)! as unknown as Ticket;

describe("detectLanguage (Code)", () => {
  it("alle Haupt-Tickets (24 + Versand 3) sind deutsch", () => {
    for (const t of mainTickets) expect(detectLanguage(`${t.subject}\n${t.body}`), t.id).toBe("de");
  });
  it("unordentliche Tickets: M-03 und M-10 englisch, der Rest deutsch (auch „???“, HTML, Weiterleitung)", () => {
    for (const t of messy) expect(detectLanguage(`${t.subject}\n${t.body}`), t.id).toBe(["M-03", "M-10"].includes(t.id) ? "en" : "de");
  });
  it("weitere Sprachen", () => {
    expect(detectLanguage("Bonjour, où est ma commande ? Merci")).toBe("fr");
    expect(detectLanguage("Hola, ¿dónde está mi pedido? Gracias")).toBe("es");
    expect(detectLanguage("Ciao, dove è il mio ordine? Grazie")).toBe("it");
    expect(detectLanguage("Hoi, waar is mijn bestelling? Bedankt")).toBe("nl");
  });
  it("zitierter englischer Thread zählt nicht, nur der eigene Text", () => {
    expect(detectLanguage("Hallo, wann kommt mein Paket? Danke\n\n---------- Forwarded message ---------\nHi, thank you for your order, it is on the way")).toBe("de");
  });
});

describe("Nicht deutsch → nie sendefertig, Route bleibt", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("decideStatus: englisch → Grund „Nicht deutsch, Claims-Liste nur deutsch“", () => {
    const triage = { category: "subscription_change", brand: "herone", sentiment: "neutral" as const, risk_flags: [], summary_de: "", confidence: 0.95 };
    const c: ComplianceResult = { rule_hits_draft: [], review: { verdict: "pass", issues: [], revised_reply_de: "" }, rule_hits_final: [], final_reply_de: "Hi,\n\nYes." };
    const draft = { reply_de: "Yes.", facts_used: [], agent_wants_human: false, note_for_team: "" };
    const ctx = { order: null, order_found_by: null, products: [], batch: null };
    expect(decideStatus(triage, ctx, draft, c, undefined, "de").status).toBe("ready_to_send");
    const en = decideStatus(triage, ctx, draft, c, undefined, "en");
    expect(en.status).toBe("needs_review");
    expect(en.reasons).toEqual([NOT_GERMAN]);
  });

  it("M-03 (englisch): Antwort englisch mit englischem Rahmen, Route Automatisierung bleibt, nicht sendefertig", async () => {
    fake.reply = "Hello Julia,\n\nYes, you can pause your subscription in the customer portal.\n\nBest wishes,\nThe HER ONE Team";
    const r = await runAgent(m("M-03"));
    expect(r.language).toBe("en");
    expect(r.routing.route).toBe("Automatisierung");
    expect(r.status).toBe("needs_review");
    expect(r.status_reasons).toContain(NOT_GERMAN);
    expect(r.compliance.final_reply_de).toBe("Hi Julia,\n\nYes, you can pause your subscription in the customer portal.\n\nBest wishes,\nyour HER ONE customer service (Demo)");
  });

  it("deutsches Ticket bleibt sendefertig (gleiche Fake-Antwort auf Deutsch)", async () => {
    fake.reply = "Du kannst dein Abo im Kundenportal pausieren.";
    const r = await runAgent(m("M-04"));
    expect(r.language).toBe("de");
    expect(r.status_reasons).not.toContain(NOT_GERMAN);
  });

  it("Sicherheitsvorlage in der Sprache der Kundin", () => {
    expect(securityReplyText("en")).toBe("Hi,\n\nThank you for your message. For security reasons, our team will review this request personally and get back to you.\n\nBest wishes,\nyour HER ONE customer service (Demo)");
    expect(securityReplyText("de")).toContain("Aus Sicherheitsgründen");
  });
});
