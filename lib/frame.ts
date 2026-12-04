// Greeting and signature in code (pure code, tested in tests/frame.test.ts).
//
// The draft does not write a greeting or a signature. Whatever the AI still wrote at the start or the end
// ("Hi Lea,", "Liebe Grüße", "Dein HER ONE Team") is removed, and code puts the fixed frame around the reply:
//   "Hallo," or "Hallo <first name>,"  (name ONLY from an order that passed the email check, never from the text)
//   … reply …
//   "Liebe Grüße,\ndein HER ONE Kundenservice (Demo)"

import type { Context } from "./types";

// A line that is only a greeting: "Hallo,", "Hi Lea,", "Hey Ella!", "Liebe Lena,", "Guten Tag Frau Weber,"
// (also English, French, Spanish, Italian, Dutch: replies are written in the customer's language, lib/language.ts)
const GREETING_LINE = /^\s*(hallo|hi|hey|hello|dear|moin|servus|liebe[rs]?|guten\s+(tag|morgen|abend)|bonjour|salut|hola|ciao|buongiorno|hoi|beste)(\s+[\p{L}.\-]+){0,3}\s*[,!.]?\s*$/iu;
// A greeting at the very start of a paragraph: "Hi! Ja, …", "Hallo Mira, deine Bestellung …"
const GREETING_INLINE = /^\s*([Hh]allo|[Hh]i|[Hh]ey|[Hh]ello|[Bb]onjour|[Hh]ola|[Cc]iao|[Hh]oi)(\s+[\p{Lu}][\p{L}\-]+)?\s*[,!]\s*/u; // no i-flag: the name must start upper case
// Closing lines: "Liebe Grüße", "Viele Grüße,", "LG", "Mit freundlichen Grüßen"
const CLOSING_LINE = /^\s*((liebe|viele|beste|herzliche|freundliche|sonnige)\s+grüße|mit\s+freundlichen\s+grüßen|lg|vg|best|cheers|(best|kind|warm|warmest)\s+(regards|wishes)|regards|bien\s+à\s+(toi|vous)|cordialement|(un\s+)?saludos?|un\s+(caro\s+)?saluto|cordiali\s+saluti|(hartelijke|vriendelijke)\s+groet(en)?|met\s+vriendelijke\s+groet|groetjes)\s*[,!.]?\s*$/iu;
// Signature lines: "Dein HER ONE Kundenservice (Demo)", "Euer HER ONE Team", "dein Team von HER ONE"
const SIGNATURE_LINE = /^\s*(dein|deine|euer|eure|ihr|ihre|your|ton|votre|tu|il\s+tuo|je)\s+(her\s*one|team|kundenservice|support|customer\s+(service|support|care)|service\s+client|servicio|servizio|klantenservice)(?![\p{L}]).*$/iu;
// A line that is only the brand: "The HER ONE Team", "HER ONE Team", "HER ONE Kundenservice (Demo)"
const BRAND_LINE = /^\s*(the\s+|das\s+)?her\s*one(\s+(team|kundenservice|customer\s+service|support))?\s*(\(demo\))?\s*$/iu;
// A closing glued to the end of the last sentence: "… meldet sich bei dir. Liebe Grüße"
const CLOSING_INLINE = /\s+((liebe|viele|beste|herzliche)\s+grüße|(best|kind)\s+(regards|wishes))\s*[,!.]?\s*$/iu;

export type Frame = { greeting: string; closing: string };

/** A line that is only a greeting, closing or signature (code replaces these with the fixed frame). */
export function isFrameLine(line: string): boolean {
  return GREETING_LINE.test(line) || CLOSING_LINE.test(line) || SIGNATURE_LINE.test(line) || BRAND_LINE.test(line);
}

/** The text without a greeting at its very start ("Hallo Mira, deine Bestellung …" → "deine Bestellung …"). */
export function withoutInlineGreeting(text: string): string {
  return text.replace(GREETING_INLINE, "");
}

/** Removes every greeting and closing the AI wrote. Returns only the body. */
export function stripFrame(text: string): string {
  let lines = text.replace(/\r/g, "").split("\n");
  // leading greeting lines (also duplicates like "Hallo," + "Hi Lena,")
  while (lines.length && (lines[0].trim() === "" || GREETING_LINE.test(lines[0]))) lines.shift();
  if (lines.length) lines[0] = lines[0].replace(GREETING_INLINE, "");
  // closing and signature lines anywhere (the AI sometimes writes them twice)
  lines = lines.filter((l) => !CLOSING_LINE.test(l) && !SIGNATURE_LINE.test(l) && !BRAND_LINE.test(l));
  let body = lines.join("\n").replace(CLOSING_INLINE, "").replace(/\n{3,}/g, "\n\n").trim();
  // casing stays as written: after "Hallo Lena," German continues in lower case ("dein Abo …"), nouns stay upper case
  return body;
}

/** First name for the greeting: only from an order that passed the email check in buildContext. */
export function verifiedFirstName(context: Pick<Context, "order" | "order_owner_mismatch">): string | undefined {
  if (!context.order || context.order_owner_mismatch) return undefined;
  const first = context.order.customer_name?.trim().split(/\s+/)[0];
  return first || undefined;
}

/** Puts the fixed frame around a body. An empty body stays empty (blocked reply). */
export function frameReply(body: string, frame: Frame, firstName?: string): string {
  const b = body.trim();
  if (!b) return "";
  return `${frame.greeting}${firstName ? ` ${firstName}` : ""},\n\n${b}\n\n${frame.closing}`;
}
