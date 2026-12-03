// Health claims (EU Regulation 432/2012): pure code, tested in tests/claims.test.ts.
//
// A sentence that says what an ingredient or product DOES for the body may only stay if it contains an authorized
// wording from data/<brand>/claims.json completely and adds nothing beyond it. Disease claims ("hilft gegen PMS",
// "heilt Akne", "lindert") are always removed. This step only ever deletes sentences.

import heroneClaims from "@/data/herone/claims.json";
import heroneProducts from "@/data/herone/products.json";
import { brandId } from "./brand";
import { checkRules } from "./rules";

export type ClaimIngredient = { ingredient: string; aliases: string[]; products: string[]; claims: string[]; source: string; note?: string };
export type ClaimFinding = { sentence: string; kind: "disease_claim" | "unapproved_claim"; ingredients: string[] };

const WORD = String.raw`[\p{L}\d]`;
/** Unicode word boundary (JS \b only knows ASCII, so "Übelkeit" or "Hautbild" would not match). */
const wb = (src: string) => new RegExp(`(?<!${WORD})(?:${src})(?!${WORD})`, "iu");

export function claimIngredients(): ClaimIngredient[] {
  return brandId() === "herone" ? (heroneClaims.ingredients as ClaimIngredient[]) : [];
}

const PRODUCT_NAMES = ["inner beauty", "liquid kollagen", "no drama", "magnesium komplex", "kreatin kapseln", "discovery set", "her one", "pulver", "kapseln", "drink"];

// "trägt … bei", "stärkt", "hilft", … : the sentence claims an effect
const EFFECT = wb(
  String.raw`trägt|tragen|beiträgt|beitragen|unterstützt|unterstützen|sorgt|sorgen|fördert|fördern|stärkt|stärken|hilft|helfen|wirkt|wirken|verbessert|verbessern|lindert|lindern|heilt|heilen|schützt|schützen|reduziert|reduzieren|verringert|verringern|steigert|steigern|erhöht|erhöhen|bringt|bringen|reguliert|regulieren|strafft|straffen|beugt|vorbeugen|gegen|gut\s+für|macht`,
);
// … for the body: skin, hair, energy, hormones, a complaint …
const BODY = wb(
  String.raw`haut\w*|haar\w*|nägel|nagel\w*|immun\w*|abwehr\w*|müdigkeit|ermüdung|energie\w*|nerven\w*|psych\w*|geist\w*|hormon\w*|kollagenbildung|knochen|knorpel|zähne|zahn\w*|muskel\w*|stoffwechsel\w*|zyklus|pms|periode|regel\w*schmerz\w*|akne|pickel|krampf\w*|krämpfe\w*|verdauung\w*|darm\w*|schlaf\w*|stress|oxidativ\w*|gewicht\w*|abnehm\w*|blut\w*|schilddrüse\w*|zell\w*|leistung\w*|konzentration|kognitiv\w*|schleimhäute|sehkraft|falten|glow|straff\w*|wohlbefinden|gesundheit\w*|körper\w*|elektrolyt\w*|eiweiß\w*|sauerstoff\w*|eisen(aufnahme|stoffwechsel|transport)`,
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

/** Is this sentence an approved wording (or several) for the ingredients it names? */
function isApproved(sentence: string, ings: ClaimIngredient[]): boolean {
  const claims = ings.flatMap((i) => i.claims);
  if (!claims.length) return false;
  const nameTokens = new Set(ings.flatMap((i) => [i.ingredient, ...i.aliases].flatMap(tokens)));
  for (const p of PRODUCT_NAMES) for (const t of tokens(p)) nameTokens.add(t);
  const s = contentStems(sentence, nameTokens);
  const allowed = new Set(claims.flatMap((c) => contentStems(c, nameTokens)));
  // nothing beyond the authorized wordings …
  if (!s.every((t) => allowed.has(t))) return false;
  // … and at least one authorized wording is there completely (no half claims like "Vitamin C trägt zur Haut bei").
  const have = new Set(s);
  return claims.some((c) => contentStems(c, nameTokens).every((t) => have.has(t)));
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
    if (!isApproved(sentence, ings)) out.push({ sentence, kind: "unapproved_claim", ingredients: ings.map((i) => i.ingredient) });
  }
  return out;
}

const productName = (sku: string) => heroneProducts.find((p) => p.sku === sku)?.name ?? sku;

/** The authorized wordings for the prompt: one line per claim, grouped by ingredient. */
export function claimsForPrompt(): string {
  return claimIngredients()
    .map((i) => `${i.ingredient}${i.aliases.length ? ` (${i.aliases.join(", ")})` : ""}, enthalten in: ${i.products.map(productName).join(", ")}:\n${i.claims.length ? i.claims.map((c) => `- ${c}`).join("\n") : "- (keine zugelassene Wirkaussage, keine Wirkung nennen)"}`)
    .join("\n");
}
