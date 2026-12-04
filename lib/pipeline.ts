// The whole agent: triage → context → draft → compliance → routing decision.
// The routing decision at the end is plain code on purpose: business rules
// ("health questions always go to a human") should be explicit and testable,
// not hidden inside a prompt.

import { draftReply, triageTicket } from "./agent";
import { MODEL } from "./llm";
import { AiUnavailableError } from "./ai-errors";
import { frameReply, stripFrame, verifiedFirstName } from "./frame";
import { addHealthReferral, checkCompliance, ensureHealthReferral, restoreTeamFollowUp } from "./compliance";
import { buildContext, buildContextAsync, SHOP_UNAVAILABLE } from "./data";
import { INJECTION_REASON, routeTicket, type RouteDecision } from "./routing";
import { brand, fixedTexts } from "./brand";
import { detectLanguage, NOT_GERMAN, type Lang } from "./language";
import { checkRules } from "./rules";
import type { AgentResult, ComplianceResult, Context, Draft, FinalStatus, StepMeta, Ticket, Triage } from "./types";

// Progress callback so a caller (the live inbound pipeline) can write each
// step to the store as it happens, for the live-ticking timeline on the page.
export type PipelineStep = "triage" | "routing" | "context" | "draft" | "compliance" | "decision" | "error";
export type StepState = "running" | "done" | "error";
export type OnStep = (step: PipelineStep, state: StepState, label_de: string, detail?: unknown) => void | Promise<void>;

async function emit(onStep: OnStep | undefined, step: PipelineStep, state: StepState, label_de: string, detail?: unknown) {
  if (onStep) await onStep(step, state, label_de, detail);
}

const ROUTE_LABEL = { support: "Support-Team", support_lead: "Support-Lead", sales: "Vertrieb" } as const;

function contextLabel(context: Context): string {
  if (context.shop_unavailable) return SHOP_UNAVAILABLE;
  if (context.order) return `Bestellung ${context.order.order_number} gefunden`;
  if (context.batch) return `Charge ${context.batch.batch} gefunden`;
  return "Keine passende Bestellung gefunden";
}

function complianceLabel(compliance: ComplianceResult): string {
  if (compliance.review.verdict === "block") return "Blockiert: keine sichere Antwort möglich";
  if (compliance.review.verdict === "revised") {
    const quote = compliance.review.issues[0]?.quote;
    return quote ? `Heilversprechen entfernt: „${quote}“` : "Entwurf korrigiert";
  }
  return "Keine Probleme gefunden";
}

function decisionLabel(status: FinalStatus, route_to: AgentResult["route_to"]): string {
  if (status === "ready_to_send") return "Sendefertig";
  if (status === "blocked") return "Blockiert. Das Team übernimmt.";
  return `Zur Prüfung an ${ROUTE_LABEL[route_to]}`;
}

// ---------- Security template (fraud flag or order owner mismatch) ----------

/** Why the fixed security reply is used, or null. Plain code, no AI. */
export function securityReplyReason(routing: RouteDecision, context: Context): string | null {
  if (routing.flags.includes("refund_to_other_address")) return "Betrugsverdacht (refund_to_other_address)";
  if (context.order_owner_mismatch) return "Bestellnummer gehört zu einer anderen E-Mail-Adresse";
  return null;
}

// ---------- Ordered product without knowledge-base data (Shopify demo product without kb_product_id) ----------

export const NO_PRODUCT_DATA = "Keine Produktdaten in der Wissensdatenbank";
const PRODUCT_TOPICS = new Set(["product_question", "product_usage", "health", "health_question"]);

/**
 * A product question about an ordered product the knowledge base does not know: route Team, fixed reply, no AI text.
 * So no product fact can be invented and no claim (e.g. Vitamin D, which claims.json has without any product) can appear.
 */
export function noProductDataReason(triage: Pick<Triage, "category">, context: Context): string | null {
  if (!PRODUCT_TOPICS.has(triage.category)) return null;
  const missing = context.products.filter((p) => p.ohne_wissensbasis);
  return missing.length ? `${NO_PRODUCT_DATA}: ${missing.map((p) => p.name).join(", ")}` : null;
}

function noProductDataDraft(reason: string, lang: Lang): Draft {
  const t = fixedTexts(lang);
  const body = lang === "de" ? `Zu diesem Produkt liegen uns hier keine geprüften Produktdaten vor. ${t.teamFollowUp}` : t.teamFollowUp;
  return { reply_de: body, facts_used: [], agent_wants_human: true, note_for_team: `Feste Antwort statt KI-Entwurf: ${reason}.` };
}

/** The fixed reply: greeting, the one security sentence, signature. No name, no order data, no confirmation. */
export function securityReplyText(lang: Lang = "de"): string {
  const t = fixedTexts(lang);
  return t.hasFrame ? frameReply(t.securityReply, t) : `Hallo,\n\n${brand().securityReply}\n\n${brand().signature}`;
}

function securityDraft(reason: string, lang: Lang): Draft {
  return {
    reply_de: securityReplyText(lang),
    facts_used: [],
    agent_wants_human: true,
    note_for_team: `Sicherheitsvorlage statt KI-Entwurf: ${reason}. Identität prüfen, bevor etwas geändert oder erstattet wird.`,
  };
}

function securityCompliance(reply: string): ComplianceResult {
  const hits = checkRules(reply);
  return {
    rule_hits_draft: hits,
    review: { verdict: hits.length ? "block" : "pass", issues: [], revised_reply_de: "" },
    rule_hits_final: hits,
    final_reply_de: hits.length ? "" : reply,
    remove_only_fallback: false,
  };
}

// ---------- Prompt injection (code rule "prompt_injection", lib/routing.ts) ----------

/** The fixed reply for a manipulation attempt: greeting, "Unser Team meldet sich bei dir.", signature. No AI. */
export function injectionReplyText(lang: Lang = "de"): string {
  const t = fixedTexts(lang);
  return t.hasFrame ? frameReply(t.teamFollowUp, t) : `Hallo,\n\n${t.teamFollowUp}\n\n${brand().signature}`;
}

/** No AI call at all: no triage, no order lookup, no draft. Route Team with the fixed reply. */
async function injectionResult(ticket: Ticket, routing: RouteDecision, lang: Lang, started: number, onStep?: OnStep): Promise<AgentResult> {
  const triage: Triage = { category: "other", brand: brand().id, sentiment: "neutral", risk_flags: [], summary_de: `${INJECTION_REASON} (Code-Regel, keine KI-Einordnung).`, confidence: 1 };
  const context: Context = { order: null, order_found_by: null, products: [], batch: null };
  const draft: Draft = { reply_de: injectionReplyText(lang), facts_used: [], agent_wants_human: true, note_for_team: `Feste Antwort statt KI: ${INJECTION_REASON}. Der Text wurde nicht an die KI gegeben.` };
  const compliance = securityCompliance(draft.reply_de);
  const reasons = [INJECTION_REASON, "Feste Antwort ohne KI. Ein Mensch prüft das Ticket."];
  await emit(onStep, "triage", "done", `Keine KI: ${INJECTION_REASON}`, triage);
  await emit(onStep, "routing", "done", `Route: Team. ${routing.reason}`, routing);
  await emit(onStep, "draft", "done", "Feste Antwort (ohne KI)", draft);
  await emit(onStep, "compliance", "done", "Feste Vorlage, nur Wortliste geprüft", compliance);
  await emit(onStep, "decision", "done", decisionLabel("needs_review", "support_lead"), { status: "needs_review", reasons, route_to: "support_lead", routing, compliance });
  return {
    ticket, triage, context, draft, compliance,
    status: "needs_review", status_reasons: reasons, route_to: "support_lead", routing, language: lang,
    meta: { model: MODEL, total_ms: Date.now() - started, steps: {} },
  };
}

const HUMAN_FLAGS = new Set([
  "health_condition",
  "medication",
  "pregnancy",
  "child_under_12_months",
  "child",
  "allergy",
  "skin_reaction",
  "money_request",
]);

const HEALTH_ROUTE_FLAGS = new Set(["pregnancy", "medication", "skin_reaction", "health_complaint"]);
const HEALTH_RISK_FLAGS = new Set(["health_condition", "medication", "pregnancy", "allergy", "skin_reaction", "child", "child_under_12_months"]);

/** Health case: a health code rule fired, or the AI saw a health risk or category. */
export function isHealthCase(routing: RouteDecision, triage: Triage): boolean {
  return (
    routing.flags.some((f) => HEALTH_ROUTE_FLAGS.has(f)) ||
    triage.risk_flags.some((f) => HEALTH_RISK_FLAGS.has(f)) ||
    triage.category === "health" ||
    triage.category === "health_question"
  );
}

export const EMPTY_AFTER_CHECK = "Entwurf leer nach Prüfung";

/** Text from the prompt that must never reach a customer: claims condition label (lib/claims.ts), section markers. */
export const PROMPT_MARKER = /NUR MIT BEDINGUNG|<<<|>>>|ENDE_(?:FAQ|CLAIMS|KONTEXT|WISSENSBASIS|KUNDENTEXT|ENTWURF)/;
export const PROMPT_MARKER_REASON = "Antwort enthält einen internen Hinweis aus dem Prompt";

export function decideStatus(
  triage: Triage,
  context: Context,
  draft: Draft,
  compliance: ComplianceResult,
  routing?: RouteDecision,
  lang: Lang = "de",
): { status: FinalStatus; reasons: string[]; route_to: AgentResult["route_to"] } {
  const reasons: string[] = [];

  // Nothing left after the checks (blocked by the review, or every sentence deleted): blocked, never ready to send.
  if (compliance.review.verdict === "block" || !compliance.final_reply_de.trim()) {
    return {
      status: "blocked",
      reasons: [EMPTY_AFTER_CHECK, ...(compliance.review.verdict === "block" ? ["Keine sichere Antwort möglich. Bitte selbst beantworten."] : [])],
      route_to: "support_lead",
    };
  }

  if (compliance.review.verdict === "revised") reasons.push("Compliance hat den Entwurf korrigiert");
  // Output check in code (lib/guard.ts): a safety removal means a person looks at the rest before it goes out.
  for (const g of compliance.guard_removed ?? []) if (g.kind === "safety") reasons.push(`Code-Prüfung hat entfernt: ${g.reason}`);
  // Internal marker of the knowledge base in the reply: never send it (code check, independent of the AI).
  if (/UNBEKANNT/.test(compliance.final_reply_de)) reasons.push("Antwort enthält „UNBEKANNT“ (interne Markierung)");
  // Same for the claims list's condition label and the prompt's section markers (seen in run 7 and run 10: H-24).
  const marker = compliance.final_reply_de.match(PROMPT_MARKER);
  if (marker) reasons.push(`${PROMPT_MARKER_REASON}: „${marker[0]}“`);
  for (const f of triage.risk_flags) if (HUMAN_FLAGS.has(f)) reasons.push(`Risiko-Flag: ${f}`);
  if (triage.category === "health_question") reasons.push("Gesundheitsfrage");
  if (triage.category === "b2b_inquiry") reasons.push("Händleranfrage → Vertrieb");
  if (["order_status", "damage_return", "cancellation", "invoice"].includes(triage.category) && !context.order)
    reasons.push("Keine passende Bestellung gefunden");
  // Live shop did not answer: the reply was written without order data, a person checks it.
  if (context.shop_unavailable) reasons.push(SHOP_UNAVAILABLE);
  if (context.order_owner_mismatch) reasons.push("Die Bestellnummer gehört zu einer anderen E-Mail-Adresse. Identität prüfen.");
  if (triage.confidence < 0.7) reasons.push(`Unsichere Einordnung (${triage.confidence})`);
  if (routing && securityReplyReason(routing, context)) reasons.push("Sicherheitsvorlage: Das Team prüft die Anfrage persönlich.");
  else if (draft.agent_wants_human) reasons.push("Agent empfiehlt menschliche Prüfung");
  // Claims list and word list are German only: a reply in another language always goes to a person (route unchanged).
  if (lang !== "de") reasons.push(NOT_GERMAN);
  // Only the "Automatisierung" route may ever be sent without a human.
  if (routing && routing.route !== "Automatisierung") reasons.push(`Route ${routing.route}: ${routing.reason}`);

  const route_to =
    triage.category === "b2b_inquiry"
      ? "sales"
      : triage.risk_flags.some((f) => f !== "money_request") || triage.category === "health_question"
        ? "support_lead"
        : "support";

  return { status: reasons.length ? "needs_review" : "ready_to_send", reasons, route_to };
}

// ---------- AI not reachable (timeout or network, twice: lib/llm.ts) ----------

export const AI_UNAVAILABLE = "KI nicht erreichbar";

/** A short class of the provider error for the page. The raw text (HTML pages, provider messages) stays in the log. */
export function errorClass(lastError: string): string {
  if (/zeitlimit|timeout/i.test(lastError)) return "Zeitlimit";
  const status = lastError.match(/\b(429|5\d\d)\b/)?.[1];
  if (status) return `HTTP ${status}`;
  if (/netzwerk|network|fetch|econn|enotfound|nicht erreichbar/i.test(lastError)) return "Netzwerkfehler";
  return "Fehler beim Anbieter";
}

/** The ticket goes to the team without any reply. Code rules (flags) still run, nothing from the AI is used. */
export function aiUnavailableResult(ticket: Ticket, err: AiUnavailableError, partial: { triage?: Triage; context?: Context; steps: AgentResult["meta"]["steps"]; started: number }): AgentResult {
  const reason = `${AI_UNAVAILABLE}: Schritt ${err.step}, ${err.attempts} Versuche ohne Antwort (${errorClass(err.lastError)}). Ein Mensch übernimmt.`;
  console.warn(`[pipeline] ${AI_UNAVAILABLE}: ${err.step}: ${err.lastError}`);
  const codeRoute = routeTicket(ticket); // only the hard code rules, no AI
  const routing: RouteDecision = { route: "Team", reason, flags: codeRoute.flags, decided_by: "fallback" };
  const triage: Triage = partial.triage ?? { category: "other", brand: brand().id, sentiment: "neutral", risk_flags: [], summary_de: "", confidence: 0 };
  return {
    ticket,
    triage,
    context: partial.context ?? buildContext(ticket),
    draft: { reply_de: "", facts_used: [], agent_wants_human: true, note_for_team: reason },
    compliance: { rule_hits_draft: [], review: { verdict: "pass", issues: [], revised_reply_de: "" }, rule_hits_final: [], final_reply_de: "", remove_only_fallback: false },
    status: "needs_review",
    status_reasons: [AI_UNAVAILABLE, reason],
    route_to: "support",
    routing,
    meta: { model: MODEL, total_ms: Date.now() - partial.started, steps: partial.steps },
  };
}

export async function runAgent(ticket: Ticket, onStep?: OnStep): Promise<AgentResult> {
  const started = Date.now();
  const steps: AgentResult["meta"]["steps"] = {};
  let triageData: Triage | undefined;
  let contextData: Context | undefined;
  // Code, no AI: the reply is written in the customer's language (lib/language.ts).
  const lang = detectLanguage(`${ticket.subject}\n${ticket.body}`);

  try {
    // Obvious manipulation attempt (code rule): no AI at all, fixed reply, route Team.
    const pre = routeTicket(ticket);
    if (pre.flags.includes("prompt_injection")) return await injectionResult(ticket, pre, lang, started, onStep);

    await emit(onStep, "triage", "running", "Ticket wird eingeordnet …");
    const triage = await triageTicket(ticket);
    steps.triage = triage.meta;
    triageData = triage.data;
    await emit(onStep, "triage", "done", `Kategorie: ${triage.data.category}`, triage.data);

    // Plain code: hard rules first, then the AI category (lib/routing.ts)
    let routing = routeTicket(ticket, triage.data);
    await emit(onStep, "routing", "done", `Route: ${routing.route}. ${routing.reason}`, routing);

    await emit(onStep, "context", "running", "Suche Bestellung, Charge und Produkt …");
    const t0 = Date.now();
    const context = await buildContextAsync(ticket);
    contextData = context;
    steps.context = { ms: Date.now() - t0 };
    await emit(onStep, "context", "done", contextLabel(context), context);

    // Product question about an ordered product without knowledge-base data: Team, fixed reply (a code rule on the
    // route wins, its reason is the more serious one).
    const noProductData = noProductDataReason(triage.data, context);
    if (noProductData && routing.decided_by !== "code_rule") {
      routing = { route: "Team", reason: noProductData, flags: routing.flags, decided_by: "code_rule" };
      await emit(onStep, "routing", "done", `Route: Team. ${routing.reason}`, routing);
    }

    // Fraud suspicion or someone else's order number: no AI text at all. A fixed, neutral reply
    // that names no one, shows no order data and confirms nothing (see securityReplyReason).
    const security = securityReplyReason(routing, context);
    let draft: { data: Draft; meta: StepMeta };
    let compliance: { result: ComplianceResult; meta: StepMeta };
    if (security) {
      draft = { data: securityDraft(security, lang), meta: { ms: 0 } };
      await emit(onStep, "draft", "done", "Sicherheitsvorlage (ohne KI)", draft.data);
      compliance = { result: securityCompliance(draft.data.reply_de), meta: { ms: 0 } };
      await emit(onStep, "compliance", "done", "Feste Vorlage, nur Wortliste geprüft", compliance.result);
    } else if (noProductData) {
      draft = { data: noProductDataDraft(noProductData, lang), meta: { ms: 0 } };
      await emit(onStep, "draft", "done", "Feste Antwort (ohne KI): keine Produktdaten", draft.data);
      compliance = { result: securityCompliance(draft.data.reply_de), meta: { ms: 0 } };
      await emit(onStep, "compliance", "done", "Feste Vorlage, nur Wortliste geprüft", compliance.result);
    } else {
      await emit(onStep, "draft", "running", "Antwortentwurf wird geschrieben …");
      draft = await draftReply(ticket, triage.data, context, lang, routing.route);
      steps.draft = draft.meta;
      await emit(onStep, "draft", "done", "Entwurf fertig", draft.data);

      await emit(onStep, "compliance", "running", "Compliance-Prüfung läuft …");
      compliance = await checkCompliance(ticket, draft.data, context.order?.customer_name, context, routing.route);
      steps.compliance = compliance.meta;
      await emit(onStep, "compliance", "done", complianceLabel(compliance.result), compliance.result);
    }

    const decision = { ...decideStatus(triage.data, context, draft.data, compliance.result, routing, lang), routing };
    const texts = fixedTexts(lang);

    // Work on the body only: strip whatever greeting/signature the AI wrote (brands with a code frame).
    const frame = brand().frame;
    let body = frame ? stripFrame(compliance.result.final_reply_de) : compliance.result.final_reply_de;
    const extras: Partial<ComplianceResult> = {};

    // A human takes over, but the review removed "Unser Team meldet sich bei dir.": put the fixed sentence back.
    // Never on "ready to send" (that reply answers the question itself) and never on the security template.
    if (body && decision.status === "needs_review" && !security) {
      const restored = restoreTeamFollowUp(draft.data.reply_de, body, texts.teamFollowUp, brand().signature);
      if (restored) { body = restored; extras.team_follow_up_restored = true; }
      // Health ticket for the team without any doctor referral left: add the fixed referral sentence.
      // Code health rule fired: the fixed sentence is always there. Health seen only by the AI: only if no referral is left.
      if (routing.route === "Team" && isHealthCase(routing, triage.data)) {
        const strict = routing.flags.some((f) => HEALTH_ROUTE_FLAGS.has(f));
        const referred = strict
          ? ensureHealthReferral(body, texts.healthReferral, brand().signature)
          : addHealthReferral(body, texts.healthReferral, brand().signature);
        if (referred) { body = referred; extras.health_referral_added = true; }
      }
    }
    // Fixed greeting ("Hallo," or "Hallo <name from a verified order>,") and fixed signature.
    const final = frame ? frameReply(body, texts, verifiedFirstName(context)) : body;
    if (final !== compliance.result.final_reply_de || Object.keys(extras).length) {
      compliance.result = { ...compliance.result, ...extras, final_reply_de: final, rule_hits_final: final ? checkRules(final) : [] };
    }

    // The framed reply (greeting + signature) is only known now: the live view takes it from the decision step.
    await emit(onStep, "decision", "done", decisionLabel(decision.status, decision.route_to), { ...decision, compliance: compliance.result });

    return {
      ticket,
      triage: triage.data,
      context,
      draft: draft.data,
      compliance: compliance.result,
      status: decision.status,
      status_reasons: decision.reasons,
      route_to: decision.route_to,
      routing,
      language: lang,
      meta: { model: MODEL, total_ms: Date.now() - started, steps },
    };
  } catch (err) {
    // The AI did not answer twice (timeout/network): no error, the ticket goes to the team.
    if (err instanceof AiUnavailableError) {
      // AI failed before the order lookup: look it up now, from the same source (Shopify or demo data).
      const context = contextData ?? (await buildContextAsync(ticket));
      const result = { ...aiUnavailableResult(ticket, err, { triage: triageData, context, steps, started }), language: lang };
      await emit(onStep, "routing", "done", `Route: Team. ${result.routing.reason}`, result.routing);
      await emit(onStep, "decision", "done", `${AI_UNAVAILABLE}. Zur Prüfung an das Team.`, { status: result.status, reasons: result.status_reasons, route_to: result.route_to, routing: result.routing });
      return result;
    }
    // Details only in the server log, never in the stored steps the browser reads.
    console.error("[pipeline] Fehler:", err instanceof Error ? err.stack ?? err.message : err);
    await emit(onStep, "error", "error", "Interner Fehler. Das Team übernimmt das Ticket.");
    throw err;
  }
}
