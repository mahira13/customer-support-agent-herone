import { afterEach, describe, expect, it } from "vitest";
import { checkRules, loadRulesMarkdown, loadSupportFaq } from "@/lib/rules";
import { brand } from "@/lib/brand";

describe("HER ONE: Wissensbasis und Wortliste", () => {
  afterEach(() => { process.env.BRAND = "maorika"; });

  it("lädt die HER-ONE-Dateien, wenn BRAND=herone", () => {
    process.env.BRAND = "herone";
    expect(brand().disclaimer).toBe("Inoffizielle Fallstudie, nicht mit HER ONE verbunden. Alle Kundendaten erfunden.");
    const faq = loadSupportFaq();
    expect(faq).toContain("hello@her.one");
    expect(faq).toContain("Mindestlaufzeit: 3 Lieferungen");
    expect(faq).toContain("UNBEKANNT");
    expect(faq).not.toMatch(/maorika|nedura|Manuka/);
    expect(loadRulesMarkdown()).toContain("HER ONE");
  });

  it("Wortliste erkennt typische Beauty-Heilversprechen", () => {
    expect(checkRules("INNER BEAUTY hilft gegen Akne.").length).toBeGreaterThan(0);
    expect(checkRules("Das Kollagen wirkt bei Haarausfall.").length).toBeGreaterThan(0);
    expect(checkRules("Damit bekommst du garantiert schönere Haut.").length).toBeGreaterThan(0);
    expect(checkRules("Du kannst dein Spar-Abo im Kundenportal pausieren.")).toEqual([]);
    expect(checkRules("Für die 60 Tage Geld-zurück-Garantie schreib uns an hello@her.one.")).toEqual([]);
  });
});
