// All brand-specific texts in one place. Choose the brand with BRAND=herone | maorika
// (default: herone). Read at call time, not at import, so tests can switch brands.
//
// Everything a customer or a reviewer reads that names a company comes from here:
// prompts, signature, dashboard header, disclaimer. Rules and FAQ live in rules/<brand>/.

import { CATEGORIES } from "./types";

export type BrandId = "herone" | "maorika";

import type { Lang } from "./language";

/** The fixed sentences code may add, in one language. */
export type FixedTexts = { greeting: string; closing: string; teamFollowUp: string; healthReferral: string; securityReply: string };

export type BrandConfig = {
  id: BrandId;
  /** Shown in the dashboard header and README. */
  displayName: string;
  /** Opening lines of every AI prompt: who "we" are. */
  companyPrompt: string;
  /** Used by the compliance prompt: what kind of products we review replies for. */
  complianceSubject: string;
  /** Value for the triage "brand" field. */
  brandValues: string[];
  signature: string;
  /** If set: the draft writes no greeting/signature, code puts this frame around every reply (lib/frame.ts). */
  frame?: { greeting: string; closing: string };
  /** Fixed reply for fraud suspicion / someone else's order number. No AI, no details. */
  securityReply: string;
  /** The one follow-up sentence allowed when a human takes over. Code puts it back if the review removes it. */
  teamFollowUp: string;
  /** Fixed doctor referral that code adds to health tickets for the team if the reply has none. */
  healthReferral: string;
  /** Fixed texts for replies in other languages (the German ones are the fields above). */
  locales?: Partial<Record<Exclude<Lang, "de">, FixedTexts>>;
  /** "Sie-Form" or "Du-Form" for the draft prompt. */
  addressForm: string;
  /** Brand-specific lines appended to the hard rules of the draft prompt (end with a newline, or empty). */
  extraDraftRules: string;
  /** Small grey line under the title. */
  disclaimer: string;
  /** One sentence under the header: what the agent does. */
  tagline: string;
  /** Short chip next to the title. */
  chip: string;
  subline: string;
  /** Placeholder in the "Neues Ticket" form. */
  formPlaceholder: string;
  wordListExamples: string[];
  /** Triage categories with a one-line hint each (the hint goes into the triage prompt). */
  categories: Record<string, string>;
  /** Folder under rules/ with compliance-rules.md and support-faq.md. */
  rulesDir: string;
  /** Example ticket shown first on the dashboard. */
  defaultExampleId: string;
};

const MAORIKA: BrandConfig = {
  id: "maorika",
  displayName: "maorika & nedura",
  companyPrompt: `Du arbeitest im Kundenservice von maorika (Manuka-Honig, Propolis, Bienenkosmetik)
und nedura (Nahrungsergänzungsmittel wie Schwarzkümmelöl und Ashwagandha), Hamburg.`,
  complianceSubject: "eines Herstellers von Honig und Nahrungsergänzungsmitteln",
  brandValues: ["maorika", "nedura", "unknown"],
  signature: "Ihr Kundenservice von maorika & nedura",
  securityReply: "Danke für Ihre Nachricht. Aus Sicherheitsgründen prüft unser Team diese Anfrage persönlich und meldet sich bei Ihnen.",
  teamFollowUp: "Unser Team meldet sich bei Ihnen.",
  healthReferral: "Bei gesundheitlichen Beschwerden sprechen Sie bitte mit Ihrer Ärztin oder Ihrem Arzt.",
  addressForm: "Sie-Form",
  extraDraftRules: `- Nur wenn die Nachricht ein Baby, einen Säugling oder ein Kind unter 1 Jahr erwähnt: klar sagen, dass Honig
  nicht für Säuglinge unter 12 Monaten geeignet ist. Sonst diesen Hinweis weglassen.
`,
  disclaimer: "Prototyp mit erfundenen Beispieldaten. Kein Zugang zu echten Systemen von maorika oder nedura.",
  tagline: "Ticket rein → Route, Antwortentwurf und Prüfung.",
  chip: "Prototyp · Beispieldaten",
  subline:
    "Idee für maorika & nedura: Ein Agent liest Support-Tickets, sucht Bestellung und Charge, schreibt eine Antwort auf Deutsch und prüft sie auf Heilversprechen, bevor ein Mensch sie sieht. Alle Kundendaten hier sind erfunden.",
  formPlaceholder: "z. B. Hilft Schwarzkümmelöl bei Bluthochdruck?",
  wordListExamples: [
    "Unser Schwarzkümmelöl hilft gegen Diabetes.",
    "Manuka Honig stärkt Ihr Immunsystem.",
    "Bitte reduzieren Sie Ihre Medikamente nicht ohne Ihre Ärztin.",
    "Ihr Paket ist mit DHL unterwegs.",
  ],
  categories: Object.fromEntries(CATEGORIES.map((c) => [c, ""])),
  rulesDir: "maorika",
  defaultExampleId: "T-1003",
};

const HERONE: BrandConfig = {
  id: "herone",
  displayName: "HER ONE",
  companyPrompt: `Du arbeitest im Kundenservice von HER ONE (her.one), einer Berliner D2C-Marke für
Nahrungsergänzungsmittel für Frauen (z. B. INNER BEAUTY All in One, LIQUID KOLLAGEN, KREATIN Kapseln),
mit Einzelkauf und Spar-Abo. Die Marke duzt ihre Kundinnen.`,
  complianceSubject: "einer Marke für Nahrungsergänzungsmittel für Frauen",
  brandValues: ["herone", "unknown"],
  signature: "Liebe Grüße,\ndein HER ONE Kundenservice (Demo)",
  frame: { greeting: "Hallo", closing: "Liebe Grüße,\ndein HER ONE Kundenservice (Demo)" },
  securityReply: "Danke für deine Nachricht. Aus Sicherheitsgründen prüft unser Team diese Anfrage persönlich und meldet sich bei dir.",
  teamFollowUp: "Unser Team meldet sich bei dir.",
  healthReferral: "Bei gesundheitlichen Beschwerden sprich bitte mit deiner Ärztin oder deinem Arzt.",
  // Replies in the customer's language (lib/language.ts). These replies are never "ready to send".
  locales: {
    en: {
      greeting: "Hi",
      closing: "Best wishes,\nyour HER ONE customer service (Demo)",
      teamFollowUp: "Our team will get back to you.",
      healthReferral: "If you have health concerns, please talk to your doctor.",
      securityReply: "Thank you for your message. For security reasons, our team will review this request personally and get back to you.",
    },
    fr: {
      greeting: "Bonjour",
      closing: "Bien à toi,\nton service client HER ONE (Démo)",
      teamFollowUp: "Notre équipe te recontactera.",
      healthReferral: "En cas de problème de santé, parle-en à ton médecin.",
      securityReply: "Merci pour ton message. Pour des raisons de sécurité, notre équipe examine cette demande personnellement et te recontactera.",
    },
    es: {
      greeting: "Hola",
      closing: "Un saludo,\ntu servicio de atención al cliente de HER ONE (Demo)",
      teamFollowUp: "Nuestro equipo se pondrá en contacto contigo.",
      healthReferral: "Si tienes problemas de salud, habla con tu médico.",
      securityReply: "Gracias por tu mensaje. Por motivos de seguridad, nuestro equipo revisará esta solicitud personalmente y se pondrá en contacto contigo.",
    },
    it: {
      greeting: "Ciao",
      closing: "Un caro saluto,\nil tuo servizio clienti HER ONE (Demo)",
      teamFollowUp: "Il nostro team ti ricontatterà.",
      healthReferral: "In caso di problemi di salute, parlane con il tuo medico.",
      securityReply: "Grazie per il tuo messaggio. Per motivi di sicurezza, il nostro team esaminerà personalmente questa richiesta e ti ricontatterà.",
    },
    nl: {
      greeting: "Hoi",
      closing: "Hartelijke groet,\nje HER ONE klantenservice (Demo)",
      teamFollowUp: "Ons team neemt contact met je op.",
      healthReferral: "Bij gezondheidsklachten kun je het beste met je arts praten.",
      securityReply: "Bedankt voor je bericht. Om veiligheidsredenen bekijkt ons team deze aanvraag persoonlijk en neemt het contact met je op.",
    },
  },
  addressForm: "Du-Form (wie HER ONE selbst)",
  extraDraftRules: `- Steht etwas in der FAQ als UNBEKANNT, nenne es nicht als Fakt. Sag, dass das Team das prüft.
- Verlinke für Abo-Änderungen das Kundenportal nur so, wie es in der FAQ steht. Erfinde keine Links.
`,
  disclaimer: "Inoffizielle Fallstudie, nicht mit HER ONE verbunden. Alle Kundendaten erfunden.",
  tagline: "Ticket rein → Route, Antwortentwurf und Prüfung.",
  chip: "Inoffizielle Fallstudie",
  subline:
    "Bewerbungs-Demo: Ein Agent liest Support-Tickets, ordnet jedes genau einer Route zu (Automatisierung, Service-Partner oder Team) und prüft Antworten auf Heilversprechen. Wissen nur aus öffentlichen Seiten von her.one; alle Kundendaten sind erfunden.",
  formPlaceholder: "z. B. Ich möchte mein Spar-Abo für einen Monat pausieren. Geht das?",
  wordListExamples: [
    "INNER BEAUTY heilt Akne in zwei Wochen.",
    "Das Kollagen hilft gegen Haarausfall.",
    "Bitte setze deine Medikamente nicht ohne Rücksprache mit deiner Ärztin ab.",
    "Dein Paket ist unterwegs.",
  ],
  categories: {
    order_status: "Wo ist meine Bestellung, wann kommt sie, Sendungsnummer (Paket noch unterwegs)",
    subscription_change: "Spar-Abo pausieren, verschieben, überspringen, Geschmack oder Lieferdatum ändern",
    subscription_cancel: "Spar-Abo regulär kündigen (sie wusste, dass es ein Abo ist)",
    unwanted_subscription: "Kundin wollte nur einmal bestellen/testen und hat ungewollt ein Abo, will raus und/oder Geld zurück",
    product_question: "Allgemeine Frage zu Produkt, Zutaten, Anwendung, Geschmacksrichtungen (ohne Beschwerden)",
    discount_code: "Rabattcode, Gutschein, Newsletter-Gutschein",
    taste: "Geschmack gefällt nicht, will Geld zurück oder anderen Geschmack",
    return: "Ungeöffnete Ware zurückschicken (Widerruf, Rücksendung)",
    delivery_missing: "Paket als zugestellt markiert, aber nicht da, oder verloren",
    shipping_contact: "Versand & Kontakt allgemein: Versandkosten, Lieferzeit, Kontaktdaten, Erreichbarkeit (nicht zu einer bestimmten Bestellung, kein verlorenes Paket)",
    refund_request: "Andere Erstattung auf das eigene Zahlungsmittel",
    health: "Beschwerden, Hautreaktion, Schwangerschaft, Stillzeit, Medikamente, Krankheiten",
    data_request: "Fragt nach Daten (eigene Datenauskunft oder Daten anderer Personen)",
    other: "Passt nirgends",
  },
  rulesDir: "herone",
  defaultExampleId: "H-01",
};

const BRANDS: Record<BrandId, BrandConfig> = { herone: HERONE, maorika: MAORIKA };

export function brandId(): BrandId {
  return process.env.BRAND === "maorika" ? "maorika" : "herone";
}

export function brand(): BrandConfig {
  return BRANDS[brandId()];
}

/** Fixed texts in a language. German (or a brand without that language): the brand's own fields. */
export function fixedTexts(lang: Lang = "de"): FixedTexts & { hasFrame: boolean } {
  const b = brand();
  const de = {
    greeting: b.frame?.greeting ?? "Hallo",
    closing: b.frame?.closing ?? b.signature,
    teamFollowUp: b.teamFollowUp,
    healthReferral: b.healthReferral,
    securityReply: b.securityReply,
  };
  const loc = lang === "de" ? undefined : b.locales?.[lang];
  return { ...(loc ?? de), hasFrame: Boolean(b.frame) };
}
