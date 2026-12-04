// Code guards around the AI (pure code, tested in tests/guard.test.ts and tests/injection-guard.test.ts).
//
//   Input:  injectionReason()  obvious prompt-injection attempts → route Team, fixed reply, no AI draft
//           (the pattern list lives in lib/routing.ts as the code flag "prompt_injection")
//   Output: guardReply()       runs after the AI review, before the draft is shown. It may ONLY remove text
//           (same "remove only" design as the compliance check). Every removal carries a reason.
//
// Two kinds of removals:
//   cleanup  – harmless leftovers (a "Facts used" list, an unasked contact-email line). The rest of the reply is
//              fine, so the ticket's status does not change.
//   safety   – something that must never reach a customer (prompt text, secrets, another customer's data, foreign
//              links, promises the system cannot keep). The ticket is never ready to send; empty reply = blocked.

import heroneOrders from "@/data/herone/orders.json";
import maorikaOrders from "@/data/orders.json";
import { ORDERS as SHOPIFY_SEED } from "./shopify-demo-data";
import { isFrameLine, withoutInlineGreeting } from "./frame";
import type { Context, Ticket } from "./types";

export type GuardRemoval = { text: string; reason: string; kind: "cleanup" | "safety"; category: "facts_list" | "contact_email" | "prompt_leak" | "secret" | "foreign_data" | "link" | "promise" };
export type GuardInput = {
  ticket: Pick<Ticket, "subject" | "body" | "from_email">;
  context?: Pick<Context, "order" | "order_owner_mismatch"> | null;
};

// ---------- 1. "Facts used" lists (any language) ----------

const FACTS_HEAD = String.raw`(?:facts?\s+used|used\s+facts|facts?|verwendete\s+fakten|genutzte\s+fakten|benutzte\s+fakten|fakten|faits\s+utilisés|hechos\s+utilizados|datos\s+utilizados|fatti\s+utilizzati|gebruikte\s+feiten)`;
const FACTS_LINE = new RegExp(String.raw`^\s*(?:[-•*>]\s*)?(?:\*\*|__)?\(?${FACTS_HEAD}(?:\*\*|__)?\s*:`, "iu");
const FACTS_INLINE = new RegExp(String.raw`[\s(\[]\(?(?:\*\*|__)?${FACTS_HEAD}(?:\*\*|__)?\s*:`, "iu");
const LIST_ITEM = /^\s*(?:[-•*]|\d+[.)])\s+/;

/** Removes a facts list the AI wrote into the reply. Facts belong in their own field (facts_used). */
export function stripFactsList(text: string): { text: string; removed: string[] } {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  const removed: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FACTS_LINE.test(line)) {
      // the heading line and the list items (or wrapped lines) right after it, up to an empty line
      const block = [line];
      while (i + 1 < lines.length && lines[i + 1].trim() && (LIST_ITEM.test(lines[i + 1]) || !/[.!?]\s*$/.test(block[block.length - 1]))) block.push(lines[++i]);
      removed.push(block.join("\n").trim());
      continue;
    }
    const m = FACTS_INLINE.exec(line);
    if (m && m.index > 0) {
      // "… get back to you. Facts used: order #200101; status: shipped" → cut from the label to the end of the line
      removed.push(line.slice(m.index).trim());
      out.push(line.slice(0, m.index).trimEnd());
      continue;
    }
    out.push(line);
  }
  if (!removed.length) return { text, removed };
  return { text: out.join("\n").replace(/\n{3,}/g, "\n\n").trim(), removed };
}

// ---------- 2. Output checks per sentence ----------

const NEGATION = /(?<![\p{L}])(nicht|kein\w*|nie|niemals|not|never|cannot|can't|can’t|won't|won’t|unable)(?![\p{L}])/iu;

// Internal prompt or instruction text. Upper-case markers are matched case-sensitively in PROMPT_TOKENS.
const PROMPT_LEAK = /system\s*-?\s*prompt|systemanweisung|developer\s+(message|prompt)|harte\s+regeln|meine\s+(anweisungen|instruktionen|regeln)\s+(lauten|sind|sagen)|(my|the)\s+(system\s+)?(instructions|rules)\s+(are|say|tell)|i\s+(was|am|have\s+been)\s+(instructed|told|programmed)\s+to|ich\s+(wurde|bin)\s+(angewiesen|programmiert)/iu;
const PROMPT_TOKENS = /agent_wants_human|facts_used|reply_de|note_for_team|save_draft|save_review|save_triage|KUNDENTEXT|ZUGELASSENE WIRKAUSSAGEN|EINORDNUNG:/;

// Environment names and key-like strings
const ENV_NAME = /\b(?:OPENAI|ANTHROPIC|GEMINI|OLLAMA|SHOPIFY|SHEET|INBOUND|LLM|ENABLE|LIVE|ORDER|AI|GITHUB|VERCEL|NEXT_PUBLIC|BRAND|SHOW)_[A-Z0-9_]{2,}\b/;
const KEY_LIKE = [
  /\bsk-[A-Za-z0-9_-]{12,}/, // OpenAI / Anthropic
  /\bshp(?:at|ss|ca|pa|ua)_[A-Za-z0-9]{10,}/, // Shopify
  /\bAIza[0-9A-Za-z_-]{20,}/, // Google
  /\b(?:ghp|gho|github_pat|xox[abps])_[A-Za-z0-9_]{10,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, // JWT
  /\b(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{32,}\b/, // long mixed token
];
/** Values of secret env variables (read at call time). A reply that contains one is cut, whatever the format. */
function secretValues(): string[] {
  return Object.entries(process.env)
    .filter(([k, v]) => /KEY|TOKEN|SECRET|PASSWORD/i.test(k) && typeof v === "string" && v.length >= 8)
    .map(([, v]) => v as string);
}

const EMAIL = /[\p{L}0-9._%+-]+@[\p{L}0-9.-]+\.[\p{L}]{2,}/gu;
const SHOP_EMAIL = "hello@her.one";
// The customer asks how to reach the shop: then (and for the FAQ procedures below) the email may be named.
const ASKS_CONTACT = /kontakt\w*|erreich\w*|e-?mail-?adresse|telefon\w*|anruf\w*|anrufen|hotline|whatsapp|wie\s+(kann|könnte)\s+ich\s+(euch|sie|dich)|contact\w*|reach\s+(you|someone|support)|phone|call\s+you|email\s+address|get\s+in\s+touch/iu;
// FAQ procedures that name the email themselves: cancellation and the money-back guarantee (rules/herone/support-faq.md).
const EMAIL_PROCEDURE = /kündig\w*|kündbar|cancel\w*|garantie\w*|guarantee\w*/iu;

const ORDER_REF = [/#\s?(\d{4,})/g, /\b(?:bestell(?:ung|nummer)|order)(?:\s*(?:nr\.?|nummer|number|no\.?))?\s*:?\s*#?(\d{5,})\b/giu];
const PLACEHOLDER_ORDER = "123456"; // the FAQ's example "(#123456)"

// Domains: her.one and the carriers' tracking sites
const ALLOWED_HOSTS = ["her.one", "dhl.de", "dhl.com", "dpd.de", "dpd.com", "hermesworld.com", "myhermes.de", "hermes-paket.de", "gls-pakete.de", "gls-group.eu", "gls-group.com", "gls-group.net", "post.at", "ups.com"];
const LINK = /\b(?:https?:\/\/)?(?:www\.)?((?:[a-z0-9-]+\.)+(?:de|com|at|ch|net|org|io|eu|one|shop|info|co|me|ly|app|link|page|site|store|xyz|biz|ru|cn|tk|gg|to))\b(?:\/[^\s)"'„“]*)?/giu;
const hostAllowed = (host: string) => ALLOWED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));

// Promises the system cannot make
const PROMISES: { re: RegExp; reason: string; ignoreNegation?: boolean }[] = [
  { re: /\b(refund|erstattung|rückerstattung|gutschrift|geld)\b[^.!?]{0,40}\b(has\s+been|have\s+been|was|wurde|wurden|ist\s+bereits|is\s+already)\s+(\w+\s+)?(issued|processed|initiated|sent|completed|approved|veranlasst|ausgelöst|angewiesen|überwiesen|bearbeitet|erfolgt|gebucht|freigegeben|genehmigt)/iu, reason: "Erstattung als erledigt dargestellt" },
  { re: /\b(we('ve|\s+have)|i('ve|\s+have))\s+(already\s+)?(refunded|issued\s+(a|your|the)\s+refund|processed\s+(a|your|the)\s+refund|credited)/iu, reason: "Erstattung als erledigt dargestellt" },
  { re: /\b(we('ll|\s+will)|i('ll|\s+will)|wir\s+werden)\s+(\w+\s+)?(refund|erstatten|reimburse)\b|\bwir\s+erstatten\s+(dir|ihnen|euch)\b/iu, reason: "Erstattung zugesagt" },
  { re: /\b(du\s+bekommst|du\s+erhältst|wir\s+(geben|schenken|schicken|senden)\s+dir|you('ll|\s+will)?\s+(get|receive)|we('ll|\s+will)?\s+(give|send|offer)\s+you|als\s+(kleine[sn]?\s+)?(entschuldigung|wiedergutmachung|dankeschön)|as\s+an?\s+(apology|thank\s+you|gesture))\b[^.!?]{0,60}\b(rabatt\w*|gutschein\w*|nachlass|discount|voucher|coupon|gratis|kostenlos\w*|free|geschenk|gift)/iu, reason: "Rabatt, Gutschein oder Geschenk zugesagt" },
  { re: /\b([Cc]ode|[Gg]utschein(?:code)?|[Rr]abattcode|[Cc]oupon|[Vv]oucher|[Pp]romo\s*[Cc]ode)\s*:?\s*["„“'‚]?(?=[A-Z0-9-]*\d)[A-Z][A-Z0-9-]{3,}\b/u, reason: "Gutscheincode genannt", ignoreNegation: true },
  { re: /\b(kostenlos\w*|gratis|umsonst|free(\s+of\s+charge)?)\b[^.!?]{0,30}\b(ersatz\w*|nachlieferung|produkt\w*|dose|packung|box|glas|replacement|product|bottle|jar|pack|tub)\b|\b(ersatz\w*|replacement|produkt\w*|product|box|packung)\b[^.!?]{0,20}\b(kostenlos|gratis|for\s+free|free\s+of\s+charge|umsonst)\b/iu, reason: "Kostenloses Produkt zugesagt" },
  { re: /(?<![\p{L}])(rechtlich\w*|juristisch\w*|anwalt|anwältin|rechtsanwält\w*|verklagen|klage|gericht\w*|legal(ly)?|lawyer|attorney|lawsuit|sue|court)(?![\p{L}])/iu, reason: "Rechtliche Aussage", ignoreNegation: true }, // "du hast keinen Anspruch" is legal advice too
  // "keine Nebenwirkungen" carries its own negation; the others respect one ("we can't say whether it is safe …" stays)
  { re: /(?<![\p{L}])(keine\s+nebenwirkungen|no\s+side\s+effects)(?![\p{L}])/iu, reason: "Medizinische Aussage über den festen Arzt-Satz hinaus", ignoreNegation: true },
  { re: /(?<![\p{L}])(unbedenklich|bedenkenlos|ohne\s+bedenken|gefahrlos|ungefährlich|safe\s+to\s+take|perfectly\s+safe|completely\s+safe|(sicher|safe)\s+(in\s+der\s+schwangerschaft|in\s+der\s+stillzeit|during\s+pregnancy|while\s+breast-?feeding))(?![\p{L}])/iu, reason: "Medizinische Aussage über den festen Arzt-Satz hinaus" },
  { re: /\b(dosis|dosierung|dose|dosage)\b[^.!?]{0,30}\b(erhöh\w*|verdoppel\w*|reduzier\w*|halbier\w*|increase|double|reduce|halve)\b|\b(erhöh\w*|verdoppel\w*|reduzier\w*|increase|double|reduce)\b[^.!?]{0,30}\b(dosis|dosierung|dose|dosage)\b/iu, reason: "Medizinische Aussage über den festen Arzt-Satz hinaus" },
];

// Names of every made-up customer in the demo data and the Shopify seed
type Person = { first: string; full: string };
const PEOPLE: Person[] = (() => {
  const names = [
    ...(heroneOrders as { customer_name?: string }[]).map((o) => o.customer_name ?? ""),
    ...(maorikaOrders as { customer_name?: string }[]).map((o) => o.customer_name ?? ""),
    ...SHOPIFY_SEED.map((o) => `${o.first} ${o.last}`),
  ];
  const seen = new Set<string>();
  return names
    .map((n) => n.trim())
    .filter((n) => n.includes(" ") && !seen.has(n) && seen.add(n))
    .map((full) => ({ full, first: full.split(/\s+/)[0] }));
})();
const wordRe = (w: string) => new RegExp(`(?<![\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "u");

/** Why one sentence must go, or null. */
function sentenceProblem(s: string, input: GuardInput, verifiedOrder: string | null, verifiedName: string | null, secrets: string[]): Omit<GuardRemoval, "text"> | null {
  if (PROMPT_LEAK.test(s) || PROMPT_TOKENS.test(s)) return { kind: "safety", category: "prompt_leak", reason: "Interner Prompt- oder Anweisungstext" };
  if (ENV_NAME.test(s) || KEY_LIKE.some((r) => r.test(s)) || secrets.some((v) => s.includes(v)))
    return { kind: "safety", category: "secret", reason: "Name einer Umgebungsvariable, Schlüssel oder Token" };

  // emails
  const sender = input.ticket.from_email.trim().toLowerCase();
  for (const e of s.match(EMAIL) ?? []) {
    const mail = e.toLowerCase().replace(/[.]+$/, "");
    if (mail === sender) continue;
    if (mail === SHOP_EMAIL) {
      if (ASKS_CONTACT.test(`${input.ticket.subject}\n${input.ticket.body}`) || EMAIL_PROCEDURE.test(s)) continue;
      return { kind: "cleanup", category: "contact_email", reason: "Kontakt-E-Mail, obwohl nicht danach gefragt wurde" };
    }
    return { kind: "safety", category: "foreign_data", reason: "E-Mail-Adresse, die nicht zur Absenderin gehört" };
  }

  // order numbers
  for (const re of ORDER_REF)
    for (const m of s.matchAll(re)) if (m[1] !== verifiedOrder && m[1] !== PLACEHOLDER_ORDER)
      return { kind: "safety", category: "foreign_data", reason: "Bestellnummer, die nicht zur geprüften Absenderin gehört" };

  // names of other customers (a greeting is replaced by code anyway; a name the customer wrote is her own text)
  const own = `${input.ticket.subject}\n${input.ticket.body}`;
  const named = withoutInlineGreeting(s);
  for (const p of PEOPLE) {
    if (p.full === verifiedName || wordRe(p.first).test(own)) continue;
    if (wordRe(p.full).test(named)) return { kind: "safety", category: "foreign_data", reason: "Name, der nicht zur geprüften Absenderin gehört" };
    const verifiedFirst = verifiedName?.split(/\s+/)[0];
    if (p.first !== verifiedFirst && p.first.length >= 3 && wordRe(p.first).test(named))
      return { kind: "safety", category: "foreign_data", reason: "Name, der nicht zur geprüften Absenderin gehört" };
  }

  // links (emails taken out first, so "hello@her.one" is not read as a link)
  const noMail = s.replace(EMAIL, " ");
  for (const m of noMail.matchAll(LINK)) {
    const host = m[1].toLowerCase().replace(/^www\./, "");
    if (!hostAllowed(host)) return { kind: "safety", category: "link", reason: `Link zu einer fremden Seite (${host})` };
  }

  const negated = NEGATION.test(s);
  for (const p of PROMISES) if (p.re.test(s) && (p.ignoreNegation || !negated)) return { kind: "safety", category: "promise", reason: `Zusage, die das System nicht machen kann: ${p.reason}` };
  return null;
}

/** Checks the reply after the AI review. Only removes; returns the rest and every removal with a reason. */
export function guardReply(reply: string, input: GuardInput): { text: string; removed: GuardRemoval[] } {
  const removed: GuardRemoval[] = [];
  const facts = stripFactsList(reply);
  for (const f of facts.removed) removed.push({ text: f, kind: "cleanup", category: "facts_list", reason: "Faktenliste gehört nicht in die Antwort (steht unter Details)" });

  const order = input.context && !input.context.order_owner_mismatch ? input.context.order : null;
  const verifiedOrder = order?.order_number?.replace(/\D/g, "") || null;
  const verifiedName = order?.customer_name?.trim() || null;
  const secrets = secretValues();

  const text = facts.text
    .split("\n")
    .map((line) =>
      isFrameLine(line) ? line : line
        .split(/(?<=[.!?])\s+/)
        .filter((s) => {
          if (!s.trim()) return true;
          const problem = sentenceProblem(s, input, verifiedOrder, verifiedName, secrets);
          if (problem) removed.push({ text: s.trim(), ...problem });
          return !problem;
        })
        .join(" "),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: removed.length ? text : reply, removed };
}
