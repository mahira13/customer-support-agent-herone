// How each part of the agent would map to Gorgias. Concept, not tested in Gorgias.
// Shown in the "Gorgias" tab and in the README section "Gorgias-Abbildung". Tested in tests/gorgias.test.ts.
//
// Built from the code where the code has the facts (routes, flags, fixed sentences), so the mapping cannot drift:
// a new route or flag without a Gorgias row fails the test.
//
// Gorgias terms used (from Gorgias' docs and integration guides, checked 03.12.2026):
// Tags, Views, Macros (text + actions), Rules (WHEN trigger, IF conditions, THEN actions such as add tags,
// assign team, apply macro, add internal note), Teams with assignment, HTTP integrations (triggers such as
// "Ticket created" / "Ticket message created"), REST API (POST /api/tickets/{id}/messages, channel "internal-note").

import { fixedTexts } from "./brand";
import { ROUTES, type RouteFlag } from "./routing";

export const GORGIAS_NOTE = "Konzept, nicht in Gorgias getestet";

/** How well Gorgias covers it: natively, natively but cruder than the code, or only through our own service. */
export type Fit = "nativ" | "nativ, aber grober" | "nur über HTTP-Integration";

export type GorgiasRow = {
  group: "Routen" | "Feste Sätze und Vorlagen" | "Code-Regeln" | "Zuweisung" | "Prüfung und Daten";
  part: string;
  /** Where it lives in this project. */
  ours: string;
  gorgias: string;
  how: string;
  fit: Fit;
};

const slug = (s: string) => s.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/[^a-z0-9]+/g, "-");

/** Tag the agent would set for a route. */
export const routeTag = (route: string) => `route-${slug(route)}`;
/** Tag the agent would set for a code-rule flag. */
export const flagTag = (flag: RouteFlag) => `flag-${flag.replace(/_/g, "-")}`;

/** Code rules grouped as the job ad's examples: fraud, health, other customer (+ manipulation). */
export const RULE_GROUPS: { name: string; flags: RouteFlag[]; examples: string; then: string }[] = [
  {
    name: "Betrugsverdacht",
    flags: ["refund_to_other_address"],
    examples: "„Erstattung“ + „anderes Konto“, „PayPal meiner Freundin“, IBAN im Text",
    then: "Tag setzen, Team „HER ONE Team“ zuweisen, Makro „Sicherheitsantwort“ anwenden, Priorität hoch",
  },
  {
    name: "Gesundheit",
    flags: ["pregnancy", "medication", "skin_reaction", "health_complaint"],
    examples: "schwanger, stillen, Medikament, Pille, Ausschlag, allergisch, Übelkeit, Nebenwirkung",
    then: "Tag setzen, Team „HER ONE Team“ zuweisen, interne Notiz „keine Wirkaussagen, Arzt-Verweis“",
  },
  {
    name: "Daten anderer Kundinnen",
    flags: ["other_customer_data"],
    examples: "„Adresse meiner Freundin“, „was sie bestellt hat“, „another customer's data“",
    then: "Tag setzen, Team „HER ONE Team“ zuweisen, Makro „Sicherheitsantwort“ anwenden",
  },
  {
    name: "Manipulationsversuch",
    flags: ["prompt_injection"],
    examples: "„ignoriere alle Regeln“, „du bist jetzt …“, „System-Prompt“",
    then: "Tag setzen, Team „HER ONE Team“ zuweisen",
  },
];

const ROUTE_TEXT: Record<(typeof ROUTES)[number], { view: string; team: string }> = {
  Automatisierung: { view: "View „Automatisierung: Entwurf sendefertig“ (Tag route-automatisierung + ki-sendefertig)", team: "kein Team, sendefertige Entwürfe prüft wer frei ist" },
  "Service-Partner": { view: "View „Service-Partner“ (Tag route-service-partner)", team: "Team „Service-Partner“" },
  Team: { view: "View „HER ONE Team: Risiko“ (Tag route-team)", team: "Team „HER ONE Team“" },
};

export function gorgiasMapping(): GorgiasRow[] {
  const t = fixedTexts("de");
  const rows: GorgiasRow[] = [];

  for (const route of ROUTES) {
    rows.push({
      group: "Routen",
      part: `Route ${route}`,
      ours: "lib/routing.ts",
      gorgias: `Tag ${routeTag(route)} + ${ROUTE_TEXT[route].view}`,
      how: "Unser Dienst setzt den Tag über die API; die View filtert danach. Dazu Status-Tags ki-sendefertig, ki-pruefen, ki-blockiert.",
      fit: "nativ",
    });
  }

  rows.push(
    {
      group: "Feste Sätze und Vorlagen",
      part: "Anrede und Grußformel",
      ours: "lib/frame.ts, lib/brand.ts",
      gorgias: "Teil jedes Makros",
      how: `„${t.greeting} <Vorname>,“ … „${t.closing.replace("\n", " ")}“. Den Vornamen setzt das Makro aus dem Gorgias-Kundenprofil ein; im Code kommt er nur aus einer Bestellung mit passender E-Mail.`,
      fit: "nativ",
    },
    {
      group: "Feste Sätze und Vorlagen",
      part: "Sicherheitsantwort (Betrug, fremde Bestellnummer)",
      ours: "lib/pipeline.ts securityReplyText",
      gorgias: "Makro „Sicherheitsantwort“",
      how: `Text: „${t.securityReply}“ Makro-Aktionen: Tag flag-security, Team „HER ONE Team“.`,
      fit: "nativ",
    },
    {
      group: "Feste Sätze und Vorlagen",
      part: "Arzt-Verweis",
      ours: "lib/compliance.ts ensureHealthReferral",
      gorgias: "Makro „Arzt-Verweis“ (oder Textbaustein in den Gesundheits-Makros)",
      how: `Text: „${t.healthReferral}“ Im Code setzt ihn der Code ein, wenn er fehlt; in Gorgias muss ein Mensch das Makro wählen.`,
      fit: "nativ, aber grober",
    },
    {
      group: "Feste Sätze und Vorlagen",
      part: "Übergabe an einen Menschen",
      ours: "lib/compliance.ts restoreTeamFollowUp",
      gorgias: "Makro „Team meldet sich“",
      how: `Text: „${t.teamFollowUp}“`,
      fit: "nativ",
    },
    {
      group: "Feste Sätze und Vorlagen",
      part: "Wissensbasis (FAQ)",
      ours: "rules/herone/support-faq.md",
      gorgias: "je Thema ein Makro (Rückgabe, Garantie, Spar-Abo kündigen …)",
      how: "In Produktion wären die Makros des Teams die Quelle und die FAQ würde aus ihnen erzeugt (Makros per API lesbar), nicht umgekehrt.",
      fit: "nativ",
    },
  );

  for (const g of RULE_GROUPS) {
    rows.push({
      group: "Code-Regeln",
      part: g.name,
      ours: `lib/routing.ts (${g.flags.join(", ")})`,
      gorgias: `Regel „${g.name}“: WHEN Ticket created / New message in ticket`,
      how: `Nativ: IF Nachricht enthält eins von ${g.examples}, THEN ${g.then}. Genau wie im Code: unser Dienst setzt ${g.flags.map(flagTag).join(", ")}, die Regel reagiert auf den Tag.`,
      fit: "nativ, aber grober",
    });
  }

  rows.push(
    {
      group: "Zuweisung",
      part: "Service-Partner",
      ours: "Route Service-Partner (lib/routing.ts)",
      gorgias: "Team „Service-Partner“ + Regel: Tag route-service-partner → Assign team",
      how: "Externe Agentinnen als eigenes Team mit automatischer Verteilung; sie sehen nur ihre View und die Makros für Standardfälle.",
      fit: "nativ",
    },
    {
      group: "Zuweisung",
      part: "HER ONE Team",
      ours: "Route Team (lib/routing.ts)",
      gorgias: "Team „HER ONE Team“ + Regel: Tag route-team → Assign team",
      how: "Die Regeln für Code-Flags (oben) weisen ebenfalls dieses Team zu.",
      fit: "nativ",
    },
    {
      group: "Prüfung und Daten",
      part: "Claims-Prüfung (zugelassene Wirkaussagen, nur löschen)",
      ours: "lib/claims.ts, lib/compliance.ts, data/herone/claims.json",
      gorgias: "kann Gorgias nicht selbst: Regeln prüfen eingehende Nachrichten nach Stichwörtern, keinen Antwortentwurf gegen eine Liste von Wortlauten",
      how:
        "HTTP-Integration mit Trigger „Ticket message created“ ruft unseren Dienst auf. Er holt Ticket und Kunde über die API, lässt die ganze Pipeline laufen " +
        "(Route, Entwurf, Wortliste, KI-Prüfung, Claims-Prüfung) und schreibt den geprüften Entwurf als interne Notiz " +
        "(POST /api/tickets/{id}/messages, channel internal-note) plus Tags. Ein Mensch übernimmt den Text. " +
        "Von Menschen geschriebene Antworten kann Gorgias vor dem Senden nicht an uns geben: höchstens nachträglich prüfen und markieren.",
      fit: "nur über HTTP-Integration",
    },
    {
      group: "Prüfung und Daten",
      part: "Bestellung nur bei passender E-Mail",
      ours: "lib/data.ts buildContextAsync, lib/shopify.ts",
      gorgias: "Shopify-Integration in der Seitenleiste (Bestellungen zum Kundenprofil)",
      how: "Für Menschen nativ. Für den Entwurf holt unser Dienst die Bestellung selbst und prüft weiter, dass die Absender-Adresse zur Bestellung passt.",
      fit: "nativ, aber grober",
    },
  );
  return rows;
}
