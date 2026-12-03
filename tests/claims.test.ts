import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Fake review that lets everything pass: the code must still remove unapproved effect claims.
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { user: string }) => {
    const draft = opts.user.split("ANTWORTENTWURF:\n")[1].split("\n\nAUTOMATISCHE WORTLISTE")[0].split("\n\nTREFFER DER")[0];
    return { data: { verdict: "pass", issues: [], revised_reply_de: draft }, meta: { ms: 1 } };
  }),
}));

import claims from "@/data/herone/claims.json";
import { findClaimProblems } from "@/lib/claims";
import { checkCompliance, internalMarkerSentences } from "@/lib/compliance";

const kinds = (s: string) => findClaimProblems(s).map((f) => f.kind);
const ticket = { id: "X", channel: "web", from_email: "a@b.c", subject: "", body: "Was bringt das Vitamin C?", received_at: "" };
const draft = (reply_de: string) => ({ reply_de, facts_used: [], agent_wants_human: false, note_for_team: "" });
const SIG = "\n\nDein HER ONE Kundenservice (Demo)";

type RawClaim = string | { text: string; condition?: string; condition_patterns?: string[] };
const text = (c: RawClaim) => (typeof c === "string" ? c : c.text);

describe("claims.json", () => {
  it("jeder Inhaltsstoff hat eine Quelle, jede Aussage nennt den Inhaltsstoff", () => {
    for (const i of claims.ingredients) {
      expect(i.source, i.ingredient).toMatch(/her\.one|EU/);
      for (const c of i.claims as RawClaim[]) expect(text(c), text(c)).toContain(i.ingredient);
    }
  });
  it("jede Bedingung hat Muster, und der her.one-Wortlaut der Bedingung erfüllt sie", () => {
    for (const i of claims.ingredients)
      for (const c of i.claims as RawClaim[]) {
        if (typeof c === "string" || !c.condition) continue;
        expect(c.condition_patterns?.length, c.text).toBeGreaterThan(0);
        // the her.one wording of the condition must fulfil its own patterns
        for (const p of c.condition_patterns!) expect(new RegExp(p, "iu").test(c.condition), `${p} in „${c.condition}“`).toBe(true);
      }
  });
  it("fehlende Footnotes von her.one sind ergänzt (13, 15, 16, 21, 22, 23, 24, 25) und jeder Eintrag hat eine Nummer", () => {
    const names = claims.ingredients.map((i) => i.ingredient);
    for (const n of ["Vitamin D", "Chrom", "Glucomannan", "Proteine", "Melatonin", "Folat", "Carolean"]) expect(names).toContain(n);
    const kreatin = claims.ingredients.find((i) => i.ingredient === "Kreatin")!;
    expect((kreatin.claims as RawClaim[]).map(text).some((t) => t.includes("ab 55 Jahren"))).toBe(true);
    for (const i of claims.ingredients.filter((i) => i.claims.length)) expect((i as { footnote?: string }).footnote, i.ingredient).toBeTruthy();
    const zink = claims.ingredients.find((i) => i.ingredient === "Zink") as { note?: string };
    expect(zink.note).toContain("Proteinstoffwechsel");
  });
});

describe("findClaimProblems (HER ONE)", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("zugelassener Wortlaut bleibt, auch mit Produktname oder zwei Aussagen in einem Satz", () => {
    expect(kinds("Vitamin C trägt zu einer normalen Kollagenbildung für eine normale Funktion der Haut bei.")).toEqual([]);
    expect(kinds("Das Vitamin C in deinem Pulver trägt zu einer normalen Kollagenbildung für eine normale Funktion der Haut und zu einer normalen Funktion des Immunsystems bei.")).toEqual([]);
    expect(kinds("INNER BEAUTY enthält Vitamin C, das zu einer normalen Kollagenbildung für eine normale Funktion der Haut beiträgt.")).toEqual([]);
    expect(kinds("Vitamin B6 trägt zur Regulierung der Hormontätigkeit bei.")).toEqual([]);
    // run 7, H-21: the full product name "INNER BEAUTY All in One" must not count as extra claim words
    expect(kinds("Vitamin C in unserem INNER BEAUTY All in One trägt zur normalen Kollagenbildung für eine normale Funktion der Haut bei.")).toEqual([]);
    expect(kinds("Vitamin C in unserem INNER BEAUTY All in One macht deine Haut strahlend.")).toEqual(["unapproved_claim"]);
  });

  it("frei formulierte oder halbe Wirkaussagen werden entfernt", () => {
    expect(kinds("Vitamin C trägt zur Haut bei.")).toEqual(["unapproved_claim"]);
    expect(kinds("LIQUID KOLLAGEN strafft deine Haut.")).toEqual(["unapproved_claim"]);
    expect(kinds("Vitamin B6 sorgt für einen ausgeglichenen Zyklus.")).toEqual(["unapproved_claim"]);
  });

  it("Krankheitsbezug wird immer entfernt", () => {
    expect(kinds("NO DRAMA hilft gegen PMS-Krämpfe.")).toEqual(["disease_claim"]);
    expect(kinds("Das Pulver heilt Akne in 4 Wochen.")).toEqual(["disease_claim"]);
  });

  it("normale Sätze ohne Wirkaussage bleiben", () => {
    expect(kinds("Bei Fragen zu INNER BEAUTY hilft dir unser Team gern.")).toEqual([]);
    expect(kinds("INNER BEAUTY ist laktosefrei und ohne Zuckerzusatz.")).toEqual([]);
    expect(kinds("Nahrungsergänzungsmittel sind keine Arzneimittel. Bei Hautproblemen ist eine Hautärztin die richtige Ansprechpartnerin.")).toEqual([]);
  });

  it("Aussage mit Bedingung: nur erlaubt, wenn die Bedingung in derselben Antwort steht", () => {
    const k = "Kreatin erhöht die körperliche Leistung bei Schnellkrafttraining im Rahmen kurzzeitiger intensiver körperlicher Betätigung.";
    expect(kinds(k)).toEqual(["condition_missing"]);
    expect(kinds(`${k} Die Wirkung stellt sich bei einer täglichen Aufnahme von 3 g Kreatin ein.`)).toEqual([]);
    expect(kinds("Kreatin erhöht die körperliche Leistung bei Schnellkrafttraining im Rahmen kurzzeitiger intensiver körperlicher Betätigung, bei einer täglichen Aufnahme von 3 g Kreatin.")).toEqual([]);
    expect(kinds(`${k} Nimm am besten 13 g pro Tag.`)).toEqual(["condition_missing"]);
    // Melatonin: 1 mg before bed for falling asleep, 0.5 mg on travel days for jet lag
    const m = "Melatonin trägt dazu bei, die Einschlafzeit zu verkürzen.";
    expect(kinds(m)).toEqual(["condition_missing"]);
    expect(kinds(`${m} Die positive Wirkung stellt sich ein, wenn kurz vor dem Schlafengehen 1 mg Melatonin aufgenommen wird.`)).toEqual([]);
    expect(kinds("Melatonin trägt zur Linderung der subjektiven Jetlag-Empfindung bei. Dafür kurz vor dem Schlafengehen 1 mg nehmen.")).toEqual(["condition_missing"]);
    // Kreatin 55+: 3 g alone is not enough, the training condition is missing
    expect(kinds("Die tägliche Einnahme von Kreatin kann die Muskelleistung älterer Menschen ab 55 Jahren unterstützen, die regelmäßig Krafttraining betreiben. Dafür täglich 3 g Kreatin.")).toEqual(["condition_missing"]);
    // Glucomannan: the condition is part of the wording itself
    expect(kinds("Glucomannan trägt im Rahmen einer kalorienarmen Ernährung zum Gewichtsverlust bei.")).toEqual([]);
    expect(kinds("Glucomannan trägt zum Gewichtsverlust bei.")).toEqual(["unapproved_claim"]);
  });

  it("checkCompliance: KI sagt pass, der Code löscht nur den nicht zugelassenen Satz", async () => {
    const reply = `Hi,\n\nVitamin C trägt zu einer normalen Kollagenbildung für eine normale Funktion der Haut bei. Vitamin C macht deine Haut strahlend.${SIG}`;
    const { result } = await checkCompliance(ticket, draft(reply));
    expect(result.final_reply_de).toBe(`Hi,\n\nVitamin C trägt zu einer normalen Kollagenbildung für eine normale Funktion der Haut bei.${SIG}`);
    expect(result.review.verdict).toBe("revised");
    expect(result.review.issues.map((i) => i.category)).toEqual(["unapproved_claim"]);
    expect(result.claims_removed?.[0].kind).toBe("unapproved_claim");
  });

  it("checkCompliance: nur zugelassene Aussage → bleibt unverändert, pass", async () => {
    const reply = `Hi,\n\nVitamin C trägt zu einer normalen Funktion des Immunsystems bei.${SIG}`;
    const { result } = await checkCompliance(ticket, draft(reply));
    expect(result.final_reply_de).toBe(reply);
    expect(result.review.verdict).toBe("pass");
  });

  it("interne Markierungen (UNBEKANNT, KONTEXT) werden entfernt, normales „Kontext“ bleibt", async () => {
    expect(internalMarkerSentences("Ok. Verzehrempfehlung steht im KONTEXT als UNBEKANNT. Danke.")).toEqual(["Verzehrempfehlung steht im KONTEXT als UNBEKANNT."]);
    expect(internalMarkerSentences("In diesem Kontext ist das normal.")).toEqual([]);
    const { result } = await checkCompliance(ticket, draft(`Hi,\n\nDie Dosierung ist UNBEKANNT. Schau auf das Etikett.${SIG}`));
    expect(result.final_reply_de).toBe(`Hi,\n\nSchau auf das Etikett.${SIG}`);
  });
});
