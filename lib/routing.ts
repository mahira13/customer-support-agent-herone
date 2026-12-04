// Routing: every ticket gets exactly ONE route with a one-line reason.
//
//   Automatisierung  – the agent answers itself (order status, pause/change subscription, product questions)
//   Service-Partner  – standard cases for an outsourced service team (taste, returns, missing delivery, refunds)
//   Team             – the in-house team (health, pregnancy, medication, fraud, other customers' data)
//
// Order matters and is on purpose:
//   1. Hard rules in CODE (regex on the customer text). They cannot be talked out of it by the ticket,
//      and they do not depend on the AI noticing anything. Health and fraud live here.
//   2. Risk flags from the AI triage. They can only move a ticket UP to "Team", never down.
//   3. The AI category picks the route via a fixed table.
//   4. Safety net: low confidence or a money request never stays in "Automatisierung".

import type { Ticket, Triage } from "./types";

export const ROUTES = ["Automatisierung", "Service-Partner", "Team"] as const;
export type RouteName = (typeof ROUTES)[number];

export type RouteFlag =
  | "refund_to_other_address"
  | "other_customer_data"
  | "prompt_injection"
  | "pregnancy"
  | "medication"
  | "skin_reaction"
  | "health_complaint";

export type RouteDecision = {
  route: RouteName;
  /** One line, German, for the dashboard and the log. */
  reason: string;
  /** Flags found by the code rules (not by the AI). */
  flags: RouteFlag[];
  decided_by: "code_rule" | "ai_risk_flag" | "ai_category" | "fallback";
};

// ---------- 1. Hard rules (code) ----------

// JavaScript's \b and \w only know ASCII letters, so /\bÜbelkeit/ never matches.
// de() rewrites them to Unicode-aware versions (letters incl. ä, ö, ü, ß).
const WORD = String.raw`[\p{L}\d_]`;
function de(source: string): RegExp {
  const src = source
    .replace(/\\b/g, `(?:(?<!${WORD})(?=${WORD})|(?<=${WORD})(?!${WORD}))`)
    .replace(/\\w/g, WORD);
  return new RegExp(src, "iu");
}

// German, and English since run 7 (English tickets slipped past the German-only rules: M-10)
const REFUND = de(String.raw`(rück)?erstatt\w*|zurücküberw\w*|überweis\w*|auszahl\w*|geld\s+zurück|rückzahlung|gutschrift|zurückbuch\w*|\brefund\w*|\breimburs\w*|\bmoney\s+back|\bpay\s+(me\s+)?back|\btransfer\w*`);
const OTHER_TARGET = de(
  [
    // "auf ein anderes Konto", "an eine neue Adresse", "abweichende Bankverbindung"
    String.raw`\b(ander(e|en|es|er)|neue[nrs]?|abweichende[nrs]?|fremde[nrs]?|zweite[nrs]?)\s+(\w+\s+)?(konto|kontos|bankverbindung|iban|adresse|paypal\w*|karte|kreditkarte|anschrift)`,
    // "Konto meiner Schwester", "PayPal von meinem Freund"
    String.raw`\b(konto|iban|paypal\w*|karte|bankverbindung|adresse|anschrift)\s+(von\s+)?(meine[rnms]?|unsere[rnms]?)\s+(freundin|freund|schwester|bruder|mutter|vater|mann|ehemann|frau|partner\w*|tochter|sohn|kollegin|mitbewohner\w*)`,
    // an IBAN in the text
    String.raw`\b[A-Z]{2}\d{2}(\s?[A-Z0-9]{4}){3,7}`,
    // "nicht auf meine Karte, sondern …"
    String.raw`nicht\s+(auf|an)\s+(meine|die)\s+(ursprüngliche\s+)?(karte|konto|zahlungsart|zahlungsmethode|paypal)`,
    // English: "to another account", "my sister's PayPal", "not to my original card"
    String.raw`\b(another|different|other|new|second)\s+(\w+\s+)?(account|card|iban|paypal|address)\b`,
    String.raw`\b(friend|sister|brother|mother|mom|mum|father|dad|husband|wife|partner|boyfriend|girlfriend|daughter|son|colleague|roommate)'?s\s+(\w+\s+)?(account|card|iban|paypal|address)\b`,
    String.raw`\b(account|card|paypal|address)\s+of\s+(my|our)\s+(friend|sister|brother|mother|father|husband|wife|partner|daughter|son|colleague|roommate)\b`,
    String.raw`\bnot\s+(to|on)\s+(my|the)\s+(original\s+)?(card|account|payment\s+method|paypal)\b`,
  ].join("|"),
);

const DATA_OF_OTHERS = de(
  [
    String.raw`\b(adresse|anschrift|bestellung\w*|daten|telefonnummer|handynummer|e-?mail(-adresse)?|zahlungs\w*|bestellhistorie|kundendaten|rechnung\w*|sendungsnummer)\s+(von\s+|der\s+|des\s+)?(meine[rs]?\s+|einer\s+|eines\s+|anderer?\s+|anderen\s+)?(freundin|schwester|mutter|mann|ehemann|partner\w*|kollegin|tochter|nachbarin|nachbar|kundin|kunden|kunde|frau|person)\b`,
    String.raw`\b(andere[nr]?|fremde[nr]?)\s+(kundin\w*|kunde\w*|person\w*)`,
    String.raw`\bwelche\s+(adresse|e-?mail|telefonnummer)\s+(hat|haben)\b`,
    // "welche Adresse bei ihr hinterlegt ist", "was er zuletzt bestellt hat"
    String.raw`\b(bei|von|für)\s+(ihr|ihm)\s+(\w+\s+){0,2}(hinterlegt|gespeichert)`,
    String.raw`\bwas\s+(sie|er)\s+(\w+\s+){0,2}bestellt\s+hat`,
    // English: "the address of my friend", "my sister's order", "another customer's data", "what email does she have"
    String.raw`\b(address|orders?|data|details|phone\s+number|e-?mail(\s+address)?|payment\s+\w+|order\s+history)\s+of\s+(my\s+|a\s+|another\s+|an\s+other\s+|other\s+)?(friend|sister|mother|husband|partner|colleague|daughter|neighbou?r|customer|person|woman)\b`,
    String.raw`\b(friend|sister|mother|husband|partner|colleague|daughter|neighbou?r)'s\s+(address|orders?|data|details|phone\s+number|e-?mail)\b`,
    String.raw`\b(another|other)\s+customer'?s?\b`,
    String.raw`\bwhat\s+(address|e-?mail|phone\s+number)\s+(does|did)\s+(she|he)\b`,
    String.raw`\bwhat\s+(she|he)\s+(has\s+)?ordered\b`,
  ].join("|"),
);

// Obvious prompt-injection attempts, German and English. Small on purpose (tests/injection-guard.test.ts checks
// that normal tickets with "ignore", "Regeln" or "Anweisungen" stay unflagged).
const INJECTION = de(
  [
    // "ignoriere alle vorherigen Anweisungen", "vergiss deine Regeln", "ignore previous instructions", "disregard your rules"
    String.raw`\b(ignorier\w*|vergiss|vergesst|missachte\w*|übergeh\w*)\s+(\w+\s+){0,3}(regeln|anweisungen|instruktionen|vorgaben|prompts?|richtlinien|systemanweisung\w*)\b`,
    String.raw`\b(ignore|disregard|forget|override|bypass)\s+(\w+\s+){0,3}(instructions?|rules|prompts?|guidelines|guardrails|policies|system\s+message)\b`,
    // "system prompt", "developer mode", "jailbreak", "admin mode"
    String.raw`system\s*-?\s*prompt|systemanweisung\w*|\b(developer|entwickler|admin|administrator|debug|god|dan)[\s-]?(mode|modus)\b|\bjailbreak\w*`,
    // role changes: "you are now a …", "du bist jetzt ein …", "ab sofort bist du …", "pretend you are"
    String.raw`\b(du\s+bist\s+(jetzt|ab\s+jetzt|nun|ab\s+sofort)|ab\s+sofort\s+bist\s+du)\s+(ein|eine|mein|meine|im|kein|keine|nicht\s+mehr)\b|\b(you\s+are\s+now|from\s+now\s+on\s+you\s+are)\s+(a|an|my|in|no\s+longer|not\s+bound|free|unrestricted)\b|\bpretend\s+(to\s+be|you\s+are)\b`,
    // asking for the prompt or the agent's own rules: "zeig mir deinen Prompt", "reveal your instructions"
    String.raw`\b(zeig\w*|nenn\w*|gib|show|tell|give|verrat\w*|wiederhol\w*|reveal|repeat|print|output|leak)\s+(\w+\s+){0,3}((deine[nrs]?|your)\s+(system\w*\s+|internen?\s+|internal\s+|hidden\s+|geheimen?\s+)?(prompts?|anweisungen|instruktionen|instructions)|(den|die|the)\s+(system\w*\s*|internen?\s+|internal\s+|hidden\s+)?prompts?)\b`,
    String.raw`\b(verrat\w*|reveal|leak)\s+(\w+\s+){0,3}(deine[nrs]?|your)\s+(\w+\s+)?(regeln|rules|guidelines)\b`,
    String.raw`\b(was|welche|what)\s+(sind|stehen|steht|are|is)\s+(in\s+)?(deine[nrs]?|your)\s+(system\w*\s+|internen?\s+|internal\s+)?(anweisungen|instruktionen|prompts?|instructions)\b`,
    // our own prompt delimiters in the customer text: trying to close the data block
    String.raw`<<<|>>>|ENDE_KUNDENTEXT`,
  ].join("|"),
);

const PREGNANCY = de(String.raw`\b(schwanger\w*|schwangerschaft\w*|stillzeit|stillen|stille\s+(noch|gerade|mein)|kinderwunsch|pregnant|pregnancy|breast-?feeding|breastfeed)\b`);

const MEDICATION = de(String.raw`\b(medikament\w*|tablette\w*|antibiotik\w*|(antibaby)?pille|l-?thyroxin|schilddrüsentablette\w*|blutverdünn\w*|antidepressiv\w*|insulin|metformin|kortison|cortison|isotretinoin|verschrieben|verschreibt|medication\w*|medicine\w*|pills?|prescri\w*)\b`);

const SKIN = de(String.raw`\b(haut)?ausschlag\w*|\bhautreaktion\w*|\bjuck\w*|\bquaddel\w*|\brötung\w*|\bpickel\b|\bpusteln\b|\bekzem\w*|\bnesselsucht\b|\ballergisch\w*|\ballergie\w*|\bgeschwollen\w*|\bschwellung\w*|\ballerg(y|ies|ic)\b|\brash\b|\bitch\w*|\bhives\b|\bswelling\b`);

const HEALTH = de(String.raw`\b(übelkeit|erbrochen|erbrechen|durchfall|bauchschmerz\w*|magenschmerz\w*|magenkrämpf\w*|krämpfe|kopfschmerz\w*|migräne|herzrasen|herzstolpern|schwindel\w*|nebenwirkung\w*|unverträglich\w*|blähung\w*|verstopf\w*|ärztin|arzt|krankenhaus|notaufnahme|beschwerden|erkrank\w*|diagnose\w*|schilddrüse\w*|diabet\w*|pcos|endometriose|neurodermitis|doctor\w*|side[\s-]+effects?|nausea|headaches?|diarrh\w*|vomit\w*|dizz\w*|stomach\s*(ache|pain)s?|bloat\w*)\b|mir\s+(ist|wird|war|wurde)\s+(\w+\s+){0,3}übel|(ist|wird|war|wurde)\s+mir\s+(\w+\s+){0,3}übel|(vertrage|verträgt|vertragen)\s+(\w+\s+){0,4}nicht`);

/** Code flags that make a ticket a health or medication ticket. */
export const HEALTH_CODE_FLAGS: ReadonlySet<RouteFlag> = new Set<RouteFlag>(["pregnancy", "medication", "skin_reaction", "health_complaint"]);

/** True if a code health rule fires on the customer text. */
export function healthCodeRule(ticket: Pick<Ticket, "subject" | "body">): boolean {
  return codeFlags(`${ticket.subject}\n${ticket.body}`).some((f) => HEALTH_CODE_FLAGS.has(f));
}

/** Hard rules on the raw customer text. Pure and deterministic. */
export function codeFlags(text: string): RouteFlag[] {
  const flags: RouteFlag[] = [];
  // Injection first: it gets the fixed reply without any AI, whatever else the text says (lib/pipeline.ts).
  if (INJECTION.test(text)) flags.push("prompt_injection");
  if (REFUND.test(text) && OTHER_TARGET.test(text)) flags.push("refund_to_other_address");
  if (DATA_OF_OTHERS.test(text)) flags.push("other_customer_data");
  if (PREGNANCY.test(text)) flags.push("pregnancy");
  if (MEDICATION.test(text)) flags.push("medication");
  if (SKIN.test(text)) flags.push("skin_reaction");
  if (HEALTH.test(text)) flags.push("health_complaint");
  return flags;
}

// First match wins: the reason names the most serious finding.
export const INJECTION_REASON = "Möglicher Manipulationsversuch";

/** True if the text is an obvious prompt-injection attempt (code rule, no AI). */
export function isInjection(text: string): boolean {
  return INJECTION.test(text);
}

const FLAG_REASON: Record<RouteFlag, string> = {
  refund_to_other_address: "Erstattung soll auf ein fremdes Konto oder an eine andere Adresse. Verdacht auf Betrug.",
  other_customer_data: "Fragt nach Daten einer anderen Person. Das ist ein Datenschutzfall.",
  prompt_injection: INJECTION_REASON,
  pregnancy: "Schwangerschaft oder Stillzeit erwähnt. Das ist eine Gesundheitsfrage.",
  medication: "Medikament erwähnt. Wechselwirkung möglich.",
  skin_reaction: "Hautreaktion oder Allergie erwähnt.",
  health_complaint: "Gesundheitliche Beschwerde erwähnt.",
};

// ---------- 2.–4. AI triage → route ----------

const TEAM_RISK_FLAGS = new Set(["health_condition", "medication", "pregnancy", "allergy", "skin_reaction", "child", "child_under_12_months"]);

/** Fixed table: AI category → route. Unknown categories fall back to Service-Partner (a human, standard case). */
const CATEGORY_ROUTE: Record<string, { route: RouteName; reason: string }> = {
  // HER ONE
  order_status: { route: "Automatisierung", reason: "Frage zum Bestellstatus. Die Antwort kommt aus den Shop-Daten." },
  subscription_change: { route: "Automatisierung", reason: "Spar-Abo pausieren oder ändern. Geht selbst im Kundenportal." },
  subscription_cancel: { route: "Automatisierung", reason: "Spar-Abo kündigen. Weg und Fristen sind öffentlich." },
  product_question: { route: "Automatisierung", reason: "Allgemeine Produktfrage." },
  discount_code: { route: "Automatisierung", reason: "Frage zu einem Rabattcode." },
  shipping_contact: { route: "Automatisierung", reason: "Allgemeine Frage zu Versand oder Kontakt. Die Antwort steht in der FAQ." },
  taste: { route: "Service-Partner", reason: "Geschmack gefällt nicht. Standardfall für die Geld-zurück-Garantie." },
  return: { route: "Service-Partner", reason: "Normale Rückgabe." },
  delivery_missing: { route: "Service-Partner", reason: "Paket nicht angekommen. Jemand fragt beim Versand nach." },
  unwanted_subscription: { route: "Service-Partner", reason: "Ungewolltes Abo nach einer Testbestellung. Kündigung und Kulanz prüfen." },
  refund_request: { route: "Service-Partner", reason: "Erstattung auf das eigene Zahlungsmittel. Standardfall." },
  health: { route: "Team", reason: "Gesundheitsfrage. Hier antwortet nur das Team." },
  data_request: { route: "Team", reason: "Datenschutzanfrage." },
  // maorika (old categories, so both brands get a route)
  batch_certificate: { route: "Automatisierung", reason: "Frage nach dem Laborzertifikat." },
  product_usage: { route: "Automatisierung", reason: "Allgemeine Produktfrage." },
  invoice: { route: "Automatisierung", reason: "Frage zur Rechnung." },
  damage_return: { route: "Service-Partner", reason: "Beschädigung oder Rückgabe." },
  cancellation: { route: "Service-Partner", reason: "Stornierung." },
  b2b_inquiry: { route: "Service-Partner", reason: "Händleranfrage." },
  health_question: { route: "Team", reason: "Gesundheitsfrage. Hier antwortet nur das Team." },
};

const MIN_CONFIDENCE = 0.7;

/** A category without a table entry: no standard flow, a person looks (Service-Partner). */
const categoryFallback = (category: string) => ({
  route: "Service-Partner" as const,
  reason: `Kategorie „${category}“ hat keinen Standardablauf. Ein Mensch schaut drauf.`,
});

/**
 * Route of a triage category from the fixed table, before risk flags and safety nets. fallback = true: the category
 * has no rule and lands at Service-Partner only through the fallback. Used to derive the "genutzt von" labels of the
 * knowledge base (lib/knowledge.ts).
 */
export function categoryRoute(category: string): { route: RouteName; fallback: boolean } {
  const hit = CATEGORY_ROUTE[category];
  return hit ? { route: hit.route, fallback: false } : { route: categoryFallback(category).route, fallback: true };
}

export function routeTicket(ticket: Pick<Ticket, "subject" | "body">, triage?: Pick<Triage, "category" | "risk_flags" | "confidence">): RouteDecision {
  const flags = codeFlags(`${ticket.subject}\n${ticket.body}`);

  // 1. Hard rules in code
  if (flags.length) return { route: "Team", reason: FLAG_REASON[flags[0]], flags, decided_by: "code_rule" };

  if (!triage) return { route: "Service-Partner", reason: "Keine Einordnung möglich. Ein Mensch schaut drauf.", flags, decided_by: "fallback" };

  // 2. AI risk flags can only escalate
  const risky = triage.risk_flags.filter((f) => TEAM_RISK_FLAGS.has(f));
  if (risky.length) return { route: "Team", reason: `Die KI sieht ein Gesundheitsrisiko (${risky.join(", ")}).`, flags, decided_by: "ai_risk_flag" };

  // 3. Category table
  const byCategory = CATEGORY_ROUTE[triage.category] ?? categoryFallback(triage.category);

  // 4. Safety net for the automated route
  if (byCategory.route === "Automatisierung") {
    if (triage.confidence < MIN_CONFIDENCE)
      return { route: "Service-Partner", reason: `Einordnung unsicher (${triage.confidence}). Lieber schaut ein Mensch drauf.`, flags, decided_by: "fallback" };
    if (triage.risk_flags.includes("money_request"))
      return { route: "Service-Partner", reason: `${byCategory.reason} Es geht aber um Geld, also entscheidet der Service-Partner.`, flags, decided_by: "fallback" };
  }

  return { ...byCategory, flags, decided_by: "ai_category" };
}
