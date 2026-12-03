// Health claims (EU Regulation 432/2012): pure code, tested in tests/claims.test.ts.
//
// A sentence that says what an ingredient or product DOES for the body may only stay if it contains an authorized
// wording from data/<brand>/claims.json completely and adds nothing beyond it. Disease claims ("hilft gegen PMS",
// "heilt Akne", "lindert") are always removed. A claim with a condition ("bei einer täglichen Aufnahme von 3 g Kreatin")
// only counts if the condition is in the same reply. This step only ever deletes sentences.

import heroneClaims from "@/data/herone/claims.json";
import heroneProducts from "@/data/herone/products.json";
import { brandId } from "./brand";
import { checkRules } from "./rules";

/** One authorized wording. `condition`: the her.one wording of the condition; `condition_patterns`: all must be in the reply. */
export type Claim = { text: string; condition?: string; condition_patterns?: string[] };
type RawIngredient = { ingredient: string; aliases: string[]; products: string[]; claims: (string | Claim)[]; source: string; footnote?: string; note?: string };
export type ClaimIngredient = Omit<RawIngredient, "claims"> & { claims: Claim[] };
export type ClaimFinding = { sentence: string; kind: "disease_claim" | "unapproved_claim" | "condition_missing" | "health_ticket"; ingredients: string[] };

const WORD = String.raw`[\p{L}\d]`;
/** Unicode word boundary (JS \b only knows ASCII, so "Übelkeit" or "Hautbild" would not match). */
const wb = (src: string) => new RegExp(`(?<!${WORD})(?:${src})(?!${WORD})`, "iu");

export function claimIngredients(): ClaimIngredient[] {
  if (brandId() !== "herone") return [];
  return (heroneClaims.ingredients as RawIngredient[]).map((i) => ({
    ...i,
    claims: i.claims.map((c) => (typeof c === "string" ? { text: c } : c)),
  }));
}

// Short names plus the full names from products.json ("INNER BEAUTY All in One": "All" and "One" are part of the
// name, not extra claim words; missing until run 7, where it removed the approved Vitamin C sentence of H-21).
const PRODUCT_NAMES = [
  ...new Set([
    "inner beauty", "liquid kollagen", "no drama", "magnesium komplex", "kreatin kapseln", "discovery set", "her one", "pulver", "kapseln", "drink",
    ...heroneProducts.map((p) => p.name.toLowerCase().replace(/,.*$/, "").trim()),
  ]),
];

// "trägt … bei", "stärkt", "hilft", … : the sentence claims an effect
const EFFECT = wb(
  String.raw`trägt|tragen|beiträgt|beitragen|unterstützt|unterstützen|sorgt|sorgen|fördert|fördern|stärkt|stärken|hilft|helfen|wirkt|wirken|verbessert|verbessern|lindert|lindern|heilt|heilen|schützt|schützen|reduziert|reduzieren|verringert|verringern|steigert|steigern|erhöht|erhöhen|bringt|bringen|reguliert|regulieren|strafft|straffen|beugt|vorbeugen|gegen|gut\s+für|macht|` +
    // English (replies in the customer's language, lib/language.ts)
    String.raw`contributes?|supports?|helps?|boosts?|improves?|reduces?|relieves?|prevents?|treats?|cures?|heals?|strengthens?|increases?|promotes?|good\s+for|against|makes?|aids?`,
);
// … for the body: skin, hair, energy, hormones, a complaint …
const BODY = wb(
  String.raw`haut\w*|haar\w*|nägel|nagel\w*|immun\w*|abwehr\w*|müdigkeit|ermüdung|energie\w*|nerven\w*|psych\w*|geist\w*|hormon\w*|kollagenbildung|knochen|knorpel|zähne|zahn\w*|muskel\w*|stoffwechsel\w*|zyklus|pms|periode|regel\w*schmerz\w*|akne|pickel|krampf\w*|krämpfe\w*|verdauung\w*|darm\w*|schlaf\w*|stress|oxidativ\w*|gewicht\w*|abnehm\w*|blut\w*|schilddrüse\w*|zell\w*|leistung\w*|konzentration|kognitiv\w*|schleimhäute|sehkraft|falten|glow|straff\w*|wohlbefinden|gesundheit\w*|körper\w*|elektrolyt\w*|eiweiß\w*|sauerstoff\w*|eisen(aufnahme|stoffwechsel|transport)|jetlag\w*|einschlaf\w*|sättigung\w*|schnellkraft\w*|calcium\w*|phosphor|` +
    String.raw`skin|hair|nails?|immune\w*|energy|fatigue|tiredness|nervous|bones?|muscles?|metabolism|cycle|periods?|acne|cramps?|digestion|sleep|weight|blood|cells?|performance|concentration|wrinkles|health\w*|body|mood|pregnan\w*`,
);

// Words that carry no claim content ("Das Vitamin C in deinem Pulver …").
const STOP = new Set(
  (
    "der die das den dem des ein eine einer einem einen eines zu zur zum und sowie oder in im ins mit für von vom bei " +
    "ist sind auch dein deine deinem deinen deiner deines unser unsere unserem unseren unserer euer eure eurem euren eurer " +
    "es sie er wir du dir dich ihr ihre ihrem ihren dass was wie so als noch nur ja enthält enthalten enthaltene enthaltenen " +
    "enthaltenes steckt drin pro portion täglich tagesportion laut eu zugelassen zugelassene zugelassenen angabe aussage " +
    "offiziell produkt produkte jeden jede jeder damit dadurch also etwa unter anderem außerdem zudem zum beispiel " +
    "dazu zu dabei aussagen angaben wirkaussage wirkaussagen"
  ).split(/\s+/),
);

const tokens = (s: string) => s.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
/** Very small German stemmer: "normalen", "normale", "normaler" → "normal". Enough to compare wordings. */
function stem(w: string): string {
  if (w === "beiträgt" || w === "tragen" || w === "beitragen") return "trägt";
  for (const suf of ["en", "er", "es", "em", "e", "n", "s"]) if (w.length > 4 && w.endsWith(suf)) return w.slice(0, -suf.length);
  return w;
}
const contentStems = (s: string, drop: Set<string>) => tokens(s).filter((t) => !STOP.has(t) && !drop.has(t)).map(stem);

function sentences(text: string): string[] {
  return text.split("\n").flatMap((line) => line.split(/(?<=[.!?])\s+/)).map((s) => s.trim()).filter(Boolean);
}

/** Which listed ingredients a sentence names (by name or alias). */
function mentioned(sentence: string, list: ClaimIngredient[]): ClaimIngredient[] {
  return list.filter((i) => [i.ingredient, ...i.aliases].some((n) => wb(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(sentence)));
}

/** True if every pattern of the claim's condition is somewhere in the reply. */
export function conditionMet(claim: Claim, reply: string): boolean {
  return (claim.condition_patterns ?? []).every((p) => new RegExp(p, "iu").test(reply));
}

/** Is this sentence an approved wording (or several) for the ingredients it names, with its condition in the reply? */
function judge(sentence: string, ings: ClaimIngredient[], reply: string): "ok" | "unapproved_claim" | "condition_missing" {
  const claims = ings.flatMap((i) => i.claims);
  if (!claims.length) return "unapproved_claim";
  const nameTokens = new Set(ings.flatMap((i) => [i.ingredient, ...i.aliases].flatMap(tokens)));
  for (const p of PRODUCT_NAMES) for (const t of tokens(p)) nameTokens.add(t);
  const s = contentStems(sentence, nameTokens);
  // the condition may be written in the same sentence, so its words are allowed too
  const allowed = new Set(claims.flatMap((c) => contentStems(`${c.text} ${c.condition ?? ""}`, nameTokens)));
  // nothing beyond the authorized wordings …
  if (!s.every((t) => allowed.has(t))) return "unapproved_claim";
  // … and at least one authorized wording is there completely (no half claims like "Vitamin C trägt zur Haut bei").
  const have = new Set(s);
  const present = claims.filter((c) => contentStems(c.text, nameTokens).every((t) => have.has(t)));
  if (!present.length) return "unapproved_claim";
  return present.some((c) => !c.condition || conditionMet(c, reply)) ? "ok" : "condition_missing";
}

/** Finds sentences in a reply that are disease claims or effect claims without an authorized wording. */
export function findClaimProblems(text: string): ClaimFinding[] {
  const list = claimIngredients();
  if (!list.length) return [];
  const out: ClaimFinding[] = [];
  for (const sentence of sentences(text)) {
    if (checkRules(sentence).some((h) => h.category === "health_claim")) {
      out.push({ sentence, kind: "disease_claim", ingredients: mentioned(sentence, list).map((i) => i.ingredient) });
      continue;
    }
    const ings = mentioned(sentence, list);
    const product = PRODUCT_NAMES.some((p) => wb(p).test(sentence));
    if (!(ings.length || product) || !EFFECT.test(sentence) || !BODY.test(sentence)) continue;
    const verdict = judge(sentence, ings, text);
    if (verdict !== "ok") out.push({ sentence, kind: verdict, ingredients: ings.map((i) => i.ingredient) });
  }
  return out;
}

/**
 * Health or medication ticket (a code health rule fired): EVERY sentence about what an ingredient or product does
 * for the body is removed, approved wordings included. The reply only points to a doctor or pharmacy.
 */
export function effectSentences(text: string): ClaimFinding[] {
  const list = claimIngredients();
  if (!list.length) return [];
  return sentences(text)
    .filter((s) => (mentioned(s, list).length || PRODUCT_NAMES.some((p) => wb(p).test(s))) && EFFECT.test(s) && BODY.test(s))
    .map((sentence) => ({ sentence, kind: "health_ticket" as const, ingredients: mentioned(sentence, list).map((i) => i.ingredient) }));
}

const productName = (sku: string) => heroneProducts.find((p) => p.sku === sku)?.name ?? sku;

/** The authorized wordings for the prompt: one line per claim, grouped by ingredient. */
export function claimsForPrompt(): string {
  return claimIngredients()
    .map((i) => {
      const where = i.products.length ? i.products.map(productName).join(", ") : "keinem Produkt der Demo-Produktliste";
      const lines = i.claims.length
        ? i.claims.map((c) => `- ${c.text}${c.condition ? `\n  NUR MIT BEDINGUNG in derselben Antwort: ${c.condition}` : ""}`).join("\n")
        : "- (keine zugelassene Wirkaussage, keine Wirkung nennen)";
      return `${i.ingredient}${i.aliases.length ? ` (${i.aliases.join(", ")})` : ""}, enthalten in: ${where}:\n${lines}`;
    })
    .join("\n");
}
