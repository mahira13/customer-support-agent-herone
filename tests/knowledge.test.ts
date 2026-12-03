import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claimIngredients } from "@/lib/claims";
import { brand } from "@/lib/brand";
import { buildKnowledge, claimsLabels, deriveFaqLabels, matchesQuery, parseFaq } from "@/lib/knowledge";
import { botFaq, loadSupportFaq, loadSupportFaqFile } from "@/lib/rules";

const norm = (s: string) => s.replace(/\*\*/g, "").replace(/\s+/g, " ");

describe("Wissensdatenbank: dieselben Einträge wie der Bot, eine Quelle", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("Prompt: jeder Fakt mit Label Bot steht wörtlich drin, kein anderer", () => {
    const k = buildKnowledge();
    const prompt = norm(loadSupportFaq());
    expect(k.facts.length).toBeGreaterThan(30);
    const bot = k.facts.filter((f) => f.used_by.includes("Bot"));
    const other = k.facts.filter((f) => !f.used_by.includes("Bot"));
    expect(bot.length).toBeGreaterThan(0);
    expect(other.length).toBeGreaterThan(0);
    for (const f of bot) expect(prompt).toContain(f.text);
    for (const f of other) expect(prompt, `${f.section}: ${f.text}`).not.toContain(f.text);
  });

  it("„genutzt von“ steht in derselben Datei, geht aber nicht in den Prompt", () => {
    const file = loadSupportFaqFile();
    expect(file).toContain("<!-- genutzt von:");
    const prompt = loadSupportFaq();
    expect(prompt).not.toMatch(/<!--|genutzt von|themen:/);
  });

  it("„genutzt von“ stimmt mit dem Routing überein (abgeleitet, nicht von Hand)", () => {
    const { sections } = deriveFaqLabels(loadSupportFaqFile());
    expect(sections.length).toBe(8);
    for (const s of sections) {
      expect(s.topics.length, `${s.section}: themen fehlt`).toBeGreaterThan(0);
      expect(s.stored, `${s.section}: npx tsx scripts/faq-labels.ts --write`).toEqual(s.derived);
      expect(s.derived).toContain("Team");
    }
    const claims = claimsLabels();
    expect(claims.stored, "claims.json: npx tsx scripts/faq-labels.ts --write").toEqual(claims.derived);
    // the tab shows the stored labels
    for (const f of buildKnowledge().facts) expect(f.used_by).toEqual(sections.find((x) => x.section === f.section)!.derived);
  });

  it("ein Label, das nicht zum Routing passt, fällt auf", () => {
    const md = "## Rabattcodes\n<!-- themen: discount_code -->\n<!-- genutzt von: Team, Service-Partner -->\n- Ein Fakt.\n";
    const [s] = deriveFaqLabels(md).sections;
    expect(s.stored).toEqual(["Team", "Service-Partner"]);
    expect(s.derived).toEqual(["Bot", "Team"]); // discount_code → Automatisierung
    expect(deriveFaqLabels(md).md).toContain("<!-- genutzt von: Bot, Team -->");
  });

  it("Themen sind echte Kategorien; jeder Bereich hat eine Routing-Regel (Versand & Kontakt seit shipping_contact)", () => {
    const known = Object.keys(brand().categories);
    const { sections } = deriveFaqLabels(loadSupportFaqFile());
    for (const s of sections) for (const t of s.topics) expect(known, `${s.section}: ${t}`).toContain(t);
    for (const t of claimsLabels().topics) expect(known).toContain(t);
    expect(sections.filter((s) => s.no_rule_topics.length).map((s) => s.section)).toEqual([]);
  });

  it("Wirkaussagen: alle Wortlaute der Claims-Prüfung, mit Bedingung, aus claims.json", () => {
    const k = buildKnowledge();
    const all = claimIngredients().flatMap((i) => i.claims);
    expect(k.claims.map((c) => c.text)).toEqual(all.map((c) => c.text));
    expect(k.claims.filter((c) => c.condition).length).toBe(all.filter((c) => c.condition).length);
    expect(k.claims.find((c) => c.ingredient === "Kreatin" && c.condition)?.condition).toContain("3 g");
    expect(k.claims.every((c) => c.used_by.join() === "Bot,Team")).toBe(true);
    expect(k.files).toEqual({ facts: "rules/herone/support-faq.md", claims: "data/herone/claims.json" });
  });

  it("Quelle und UNBEKANNT werden erkannt", () => {
    const facts = parseFaq("## Versand (Quelle: seite/a)\n<!-- genutzt von: Bot, Service-Partner -->\n- Kosten 4,90 €.\n- Lieferzeit: **UNBEKANNT**\n  (fehlt). Quelle: seite/b\n");
    expect(facts).toEqual([
      { kind: "fact", section: "Versand", text: "Kosten 4,90 €.", source: "seite/a", unknown: false, used_by: ["Bot", "Service-Partner"], topics: [], no_rule_topics: [] },
      { kind: "fact", section: "Versand", text: "Lieferzeit: UNBEKANNT (fehlt).", source: "seite/b", unknown: true, used_by: ["Bot", "Service-Partner"], topics: [], no_rule_topics: [] },
    ]);
  });

  it("Suche: jedes Wort muss vorkommen, Groß/klein egal", () => {
    const k = buildKnowledge();
    const hits = k.facts.filter((f) => matchesQuery(f, "21 tage"));
    expect(hits.some((f) => f.section === "Spar-Abo")).toBe(true);
    expect(k.claims.filter((c) => matchesQuery(c, "kreatin 3 g")).length).toBeGreaterThan(0);
    expect(k.facts.filter((f) => matchesQuery(f, "unbekannt")).every((f) => f.unknown || /unbekannt/i.test(f.text))).toBe(true);
  });

  it("botFaq: Bereiche ohne Bot fallen raus, Intro bleibt, ohne Label (maorika) bleibt", () => {
    const md = "# Titel\n> Intro\n\n## A\n<!-- genutzt von: Bot, Team -->\n- a1\n\n## B\n<!-- genutzt von: Team, Service-Partner -->\n- b1\n\n## C\n- c1\n";
    expect(botFaq(md)).toBe("# Titel\n> Intro\n\n## A\n- a1\n\n## C\n- c1\n");
  });

  it("die Seite (Browser) lädt nur Typen und Suche, keine Dateien", () => {
    const view = fs.readFileSync("lib/knowledge-view.ts", "utf8");
    expect(view).not.toMatch(/^import /m);
    const page = fs.readFileSync("app/page.tsx", "utf8");
    expect(page).toContain('from "@/lib/knowledge-view"');
    expect(page).not.toMatch(/from "@\/lib\/(knowledge|rules|claims|data)"/);
  });
});
