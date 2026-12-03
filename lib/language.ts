// Ticket language, detected in code (no AI). Tested in tests/language.test.ts.
//
// The reply is written in the customer's language. Only German replies can be "ready to send": the list of
// authorized health claims (data/herone/claims.json) and the word list exist only in German, so a reply in any
// other language always goes to a person (reason NOT_GERMAN), whatever its route.

export const LANGS = ["de", "en", "fr", "es", "it", "nl"] as const;
export type Lang = (typeof LANGS)[number];

export const LANG_NAME: Record<Lang, string> = { de: "Deutsch", en: "Englisch", fr: "Französisch", es: "Spanisch", it: "Italienisch", nl: "Niederländisch" };

export const NOT_GERMAN = "Nicht deutsch, Claims-Liste nur deutsch";

// Short function words: frequent, and (mostly) only in one of the languages.
const WORDS: Record<Lang, string[]> = {
  de: ["ich", "und", "nicht", "ist", "mein", "meine", "meinen", "wie", "wann", "bitte", "danke", "hallo", "kann", "ein", "eine", "mit", "für", "auf", "noch", "schon", "wo", "das", "der", "die", "dem", "den", "habe", "hab", "wir", "euer", "eure", "euch", "mir", "mich", "aber", "oder", "auch", "darf", "gibt", "bekommen", "bestellt", "abo", "grüße", "lg"],
  en: ["i", "the", "and", "is", "my", "how", "when", "please", "thanks", "thank", "hello", "hi", "can", "a", "an", "with", "for", "on", "to", "you", "your", "still", "already", "where", "it", "have", "just", "found", "out", "safe", "keep", "taking", "there", "of", "what", "does", "do", "i'm", "best", "regards", "subscription", "order", "would", "could", "should"],
  fr: ["je", "et", "est", "mon", "ma", "mes", "comment", "quand", "merci", "bonjour", "avec", "pour", "sur", "vous", "votre", "encore", "déjà", "où", "le", "la", "les", "une", "commande", "abonnement", "pas", "ne", "puis"],
  es: ["yo", "y", "es", "mi", "mis", "cómo", "cuándo", "gracias", "hola", "con", "para", "usted", "todavía", "ya", "dónde", "el", "los", "las", "una", "pedido", "suscripción", "no", "puedo", "quiero"],
  it: ["io", "e", "è", "mio", "mia", "come", "quando", "grazie", "ciao", "buongiorno", "con", "per", "ancora", "già", "dove", "il", "lo", "gli", "una", "ordine", "abbonamento", "non", "posso", "vorrei"],
  nl: ["ik", "en", "is", "mijn", "hoe", "wanneer", "alsjeblieft", "bedankt", "dank", "hallo", "met", "voor", "op", "jullie", "nog", "al", "waar", "het", "een", "bestelling", "abonnement", "niet", "kan", "wil"],
};

/** Removes what is not the customer's own words: HTML tags and entities, quoted lines, forwarded parts. */
export function ownText(text: string): string {
  const cut = text.search(/^-{3,}\s*(forwarded message|weitergeleitete nachricht|original message|ursprüngliche nachricht)/im);
  return (cut >= 0 ? text.slice(0, cut) : text)
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;|&#\d+;/gi, " ")
    .split("\n")
    .filter((l) => !/^\s*>/.test(l))
    .join("\n");
}

/** The language with the most function words. Fewer than 2 hits (e.g. "???"): German, the default. */
export function detectLanguage(text: string): Lang {
  const tokens = ownText(text).toLowerCase().match(/[\p{L}']+/gu) ?? [];
  const score = (l: Lang) => tokens.filter((t) => WORDS[l].includes(t)).length;
  let best: Lang = "de";
  let bestScore = score("de");
  for (const l of LANGS) {
    const s = score(l);
    if (s > bestScore) { best = l; bestScore = s; }
  }
  return bestScore >= 2 ? best : "de";
}
