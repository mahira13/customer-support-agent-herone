import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claimIngredients } from "@/lib/claims";
import { buildKnowledge, matchesQuery, parseFaq } from "@/lib/knowledge";
import { loadSupportFaq, loadSupportFaqFile } from "@/lib/rules";

const norm = (s: string) => s.replace(/\*\*/g, "").replace(/\s+/g, " ");

describe("Wissensdatenbank: dieselben Einträge wie der Bot, eine Quelle", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("jeder Fakt im Tab steht wörtlich im Prompt des Bots", () => {
    const k = buildKnowledge();
    const prompt = norm(loadSupportFaq());
    expect(k.facts.length).toBeGreaterThan(30);
    for (const f of k.facts) expect(prompt).toContain(f.text);
  });

  it("„genutzt von“ steht in derselben Datei, geht aber nicht in den Prompt", () => {
    const file = loadSupportFaqFile();
    expect(file).toContain("<!-- genutzt von:");
    const prompt = loadSupportFaq();
    expect(prompt).not.toMatch(/<!--|genutzt von/);
    // the prompt is the file minus the comment lines, nothing else changed
    expect(prompt).toBe(file.split("\n").filter((l) => !/^\s*<!--.*-->\s*$/.test(l)).join("\n"));
  });

  it("jeder Bereich hat ein Label, und überall steht Bot (der Bot bekommt die ganze Datei)", () => {
    for (const f of buildKnowledge().facts) {
      expect(f.used_by.length, f.section).toBeGreaterThan(0);
      expect(f.used_by, f.section).toContain("Bot");
    }
  });

  it("Wirkaussagen: alle Wortlaute der Claims-Prüfung, mit Bedingung, aus claims.json", () => {
    const k = buildKnowledge();
    const all = claimIngredients().flatMap((i) => i.claims);
    expect(k.claims.map((c) => c.text)).toEqual(all.map((c) => c.text));
    expect(k.claims.filter((c) => c.condition).length).toBe(all.filter((c) => c.condition).length);
    expect(k.claims.find((c) => c.ingredient === "Kreatin" && c.condition)?.condition).toContain("3 g");
    expect(k.claims.every((c) => c.used_by.join() === "Bot,Team,Service-Partner")).toBe(true);
    expect(k.files).toEqual({ facts: "rules/herone/support-faq.md", claims: "data/herone/claims.json" });
  });

  it("Quelle und UNBEKANNT werden erkannt", () => {
    const facts = parseFaq("## Versand (Quelle: seite/a)\n<!-- genutzt von: Bot, Service-Partner -->\n- Kosten 4,90 €.\n- Lieferzeit: **UNBEKANNT**\n  (fehlt). Quelle: seite/b\n");
    expect(facts).toEqual([
      { kind: "fact", section: "Versand", text: "Kosten 4,90 €.", source: "seite/a", unknown: false, used_by: ["Bot", "Service-Partner"] },
      { kind: "fact", section: "Versand", text: "Lieferzeit: UNBEKANNT (fehlt).", source: "seite/b", unknown: true, used_by: ["Bot", "Service-Partner"] },
    ]);
  });

  it("Suche: jedes Wort muss vorkommen, Groß/klein egal", () => {
    const k = buildKnowledge();
    const hits = k.facts.filter((f) => matchesQuery(f, "21 tage"));
    expect(hits.some((f) => f.section === "Spar-Abo")).toBe(true);
    expect(k.claims.filter((c) => matchesQuery(c, "kreatin 3 g")).length).toBeGreaterThan(0);
    expect(k.facts.filter((f) => matchesQuery(f, "unbekannt")).every((f) => f.unknown || /unbekannt/i.test(f.text))).toBe(true);
  });

  it("die Seite (Browser) lädt nur Typen und Suche, keine Dateien", () => {
    const view = fs.readFileSync("lib/knowledge-view.ts", "utf8");
    expect(view).not.toMatch(/^import /m);
    const page = fs.readFileSync("app/page.tsx", "utf8");
    expect(page).toContain('from "@/lib/knowledge-view"');
    expect(page).not.toMatch(/from "@\/lib\/(knowledge|rules|claims|data)"/);
  });
});
