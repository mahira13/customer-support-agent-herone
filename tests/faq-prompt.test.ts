import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The real draft and review prompts (fake AI records them) get the FAQ sections whose "genutzt von" label includes
// the ticket's route: Automatisierung → Bot, Service-Partner → Service-Partner, Team → Team (every section).
// Triage gets no FAQ at all.
const seen = vi.hoisted(() => ({ prompts: [] as { tool: string; text: string }[], category: "order_status" }));
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string; system: string; user: string }) => {
    seen.prompts.push({ tool: opts.toolName, text: `${opts.system}\n${opts.user}` });
    if (opts.toolName === "save_triage")
      return { data: { category: seen.category, brand: "herone", sentiment: "neutral", risk_flags: [], summary_de: "", confidence: 0.95 }, meta: { ms: 1 } };
    if (opts.toolName === "save_draft")
      return { data: { reply_de: "Unser Team meldet sich bei dir.", facts_used: [], agent_wants_human: true, note_for_team: "" }, meta: { ms: 1 } };
    return { data: { verdict: "pass", issues: [], revised_reply_de: "Unser Team meldet sich bei dir." }, meta: { ms: 1 } };
  }),
}));

import { buildKnowledge } from "@/lib/knowledge";
import { runAgent } from "@/lib/pipeline";
import { faqForRoute, ROUTE_LABEL } from "@/lib/rules";

const norm = (s: string) => s.replace(/\*\*/g, "").replace(/\s+/g, " ");

const CASES = [
  { route: "Automatisierung", category: "order_status", body: "Wo ist meine Bestellung?" },
  { route: "Service-Partner", category: "return", body: "Ich möchte ungeöffnete Ware zurückschicken." },
  // code health rule (pregnancy) → Team, whatever the triage says
  { route: "Team", category: "product_question", body: "Ich bin schwanger. Darf ich das Magnesium nehmen?" },
] as const;

describe("FAQ im Prompt je Route", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  for (const c of CASES) {
    it(`${c.route}: Entwurf und Prüfung bekommen genau die Bereiche mit Label ${ROUTE_LABEL[c.route]}`, async () => {
      seen.prompts = [];
      seen.category = c.category;
      const r = await runAgent({ id: "T", channel: "email", from_email: "x@example.com", subject: "Frage", body: c.body, received_at: "" });
      expect(r.routing.route).toBe(c.route);

      const triage = seen.prompts.filter((p) => p.tool === "save_triage");
      const draftAndReview = seen.prompts.filter((p) => p.tool === "save_draft" || p.tool === "save_review");
      expect(draftAndReview.map((p) => p.tool)).toEqual(["save_draft", "save_review"]);

      const facts = buildKnowledge().facts;
      const label = ROUTE_LABEL[c.route];
      const inside = facts.filter((f) => f.used_by.includes(label));
      const outside = facts.filter((f) => !f.used_by.includes(label));
      expect(inside.length).toBeGreaterThan(0);
      for (const p of draftAndReview) {
        const text = norm(p.text);
        for (const f of inside) expect(text, `fehlt: ${f.section}: ${f.text}`).toContain(f.text);
        for (const f of outside) expect(text, `zu viel: ${f.section}: ${f.text}`).not.toContain(f.text);
      }
      // the triage prompt has no FAQ facts
      for (const f of facts) expect(norm(triage[0].text)).not.toContain(f.text);
    });
  }

  it("welche Bereiche jede Route bekommt (aus den Labels der FAQ-Datei)", () => {
    const sections = (route: keyof typeof ROUTE_LABEL) =>
      [...new Set(buildKnowledge().facts.filter((f) => f.used_by.includes(ROUTE_LABEL[route])).map((f) => f.section))];
    const all = [...new Set(buildKnowledge().facts.map((f) => f.section))];
    expect(sections("Team")).toEqual(all);
    expect(sections("Automatisierung")).not.toContain("Rückgabe / Widerruf");
    expect(sections("Automatisierung")).not.toContain("60 Tage Geld-zurück-Garantie");
    expect(sections("Service-Partner")).toContain("Rückgabe / Widerruf");
    expect(sections("Service-Partner")).toContain("60 Tage Geld-zurück-Garantie");
    expect(sections("Service-Partner")).not.toContain("Rabattcodes");
  });

  it("faqForRoute: Bereich nur, wenn sein Label die Route enthält; ohne Label bleibt er", () => {
    const md = "# T\n> Intro\n\n## A\n<!-- genutzt von: Bot, Team -->\n- a\n\n## B\n<!-- genutzt von: Team, Service-Partner -->\n- b\n\n## C\n- c\n";
    expect(faqForRoute(md, "Automatisierung")).toBe("# T\n> Intro\n\n## A\n- a\n\n## C\n- c\n");
    expect(faqForRoute(md, "Service-Partner")).toBe("# T\n> Intro\n\n## B\n- b\n\n## C\n- c\n");
    expect(faqForRoute(md, "Team")).toBe("# T\n> Intro\n\n## A\n- a\n\n## B\n- b\n\n## C\n- c\n");
  });
});
