import { describe, expect, it } from "vitest";
import { checkRules } from "@/lib/rules";

const cats = (t: string) => checkRules(t).map((h) => h.category);

describe("Wortliste: angekündigte Handlungen (action_promise)", () => {
  it("findet Ankündigungen, die das System nicht ausführen kann", () => {
    for (const t of [
      "Ich prüfe kurz deine konkreten Fristen und melde mich dann mit dem genauen Datum.",
      "Ich schaue nach, wo dein Paket ist.",
      "Ich werde das an die Buchhaltung weiterleiten.",
      "Wir haben deinen Wunsch notiert, die Erstattung auf ein anderes Konto zu überweisen.",
      "Wir haben dein Abo pausiert.",
    ]) expect(cats(t), t).toContain("action_promise");
  });

  it("lässt erlaubte Sätze in Ruhe", () => {
    for (const t of [
      "Unser Team meldet sich bei dir.",
      "Du kannst dein Spar-Abo im Kundenportal pausieren.",
      "Ich kann keine medizinischen Aussagen machen.",
      "Die Erstattung erfolgt über dieselbe Zahlungsart innerhalb von 14 Arbeitstagen nach Eingang der Retoure.",
      "Für die 60 Tage Geld-zurück-Garantie schreib uns an hello@her.one.",
      "Kündigung spätestens 21 Tage nach der letzten Abbuchung, dann gilt sie für die nächste Lieferung.",
    ]) expect(checkRules(t), t).toEqual([]);
  });

  it("Heilversprechen haben die Kategorie health_claim", () => {
    expect(cats("INNER BEAUTY hilft gegen Akne.")).toEqual(["health_claim"]);
  });
});
