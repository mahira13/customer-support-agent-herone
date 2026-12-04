import { z } from "zod";
import type { RouteDecision } from "./routing";

// ---------- Mock data (would come from Gorgias / Shopify / ERP in production) ----------

export type Ticket = {
  id: string;
  channel: "email" | "chat" | string;
  from_email: string;
  subject: string;
  body: string;
  received_at: string;
  /** Test set only: the route a human expects (tests/herone_tickets.json). */
  expected_route?: string;
};

export type OrderItem = { sku: string; qty: number; batch: string | null };

export type Order = {
  order_number: string;
  channel: "shopify" | "amazon" | string;
  customer_email: string;
  customer_name: string;
  created_at: string;
  status: "processing" | "shipped" | "delivered" | string;
  carrier: string | null;
  tracking_number: string | null;
  /** Shop orders: link from the order confirmation. Amazon orders: null (invoice is in the Amazon account). */
  invoice_url: string | null;
  items: OrderItem[];
  /** HER ONE only: Spar-Abo state of this order (made-up example data). */
  subscription?: {
    status: "active" | "paused" | "cancelled" | string;
    deliveries_done: number;
    min_deliveries: number;
    interval_days: number;
  } | null;
};

export type Product = {
  sku: string;
  brand: string;
  name: string;
  type: string;
  usage_note: string;
  /** Shopify demo products only: the linked knowledge-base product (metafield demo_seed.kb_product_id). */
  kb_product_id?: string;
  /** Shopify demo products only: facts and claim ingredients of the linked knowledge-base product (lib/knowledge.ts). */
  wissensbasis?: { produkt_id: string; name_in_wissensbasis: string; fakten: string[]; inhaltsstoffe_mit_wirkaussagen: string[] };
  /** Shopify demo product with no knowledge-base product: no checked facts, no claims (lib/pipeline.ts noProductDataReason). */
  ohne_wissensbasis?: true;
};

export type Batch = {
  batch: string;
  sku: string;
  tested_value: string;
  lab: string;
  test_date: string;
  certificate_url: string;
};

// ---------- Step 1: triage (AI, structured output) ----------

/** maorika categories. HER ONE has its own list in lib/brand.ts. */
export const CATEGORIES = [
  "order_status",
  "batch_certificate",
  "damage_return",
  "product_usage",
  "health_question",
  "cancellation",
  "invoice",
  "b2b_inquiry",
  "other",
] as const;

export const RISK_FLAGS = [
  "health_condition",
  "medication",
  "pregnancy",
  "child_under_12_months",
  "child",
  "allergy",
  "skin_reaction",
  "money_request",
] as const;

export const TriageSchema = z.object({
  category: z.string(), // allowed values per brand: brand().categories
  brand: z.string(),
  sentiment: z.enum(["positive", "neutral", "frustrated", "angry"]),
  risk_flags: z.array(z.enum(RISK_FLAGS)),
  summary_de: z.string(),
  confidence: z.number().min(0).max(1),
});
export type Triage = z.infer<typeof TriageSchema>;

// ---------- Step 2: context lookup (plain code, no AI) ----------

export type Context = {
  order: Order | null;
  order_found_by: "order_number" | "email" | null;
  products: Product[];
  batch: Batch | null;
  /** The text names an order of ANOTHER customer (sender email ≠ order email). The order is not attached. */
  order_owner_mismatch?: boolean;
  /** ORDER_SOURCE=shopify and Shopify did not answer (lib/data.ts buildContextAsync): no order data at all. */
  shop_unavailable?: boolean;
  /** Where the order data comes from: the Shopify dev store or the JSON demo data (lib/data.ts). */
  order_source?: "shopify" | "demo";
};

// ---------- Step 3: draft reply (AI) ----------

export const DraftSchema = z.object({
  reply_de: z.string(),
  facts_used: z.array(z.string()),
  agent_wants_human: z.boolean(),
  note_for_team: z.string(),
});
export type Draft = z.infer<typeof DraftSchema>;

// ---------- Step 4: compliance (rules + AI) ----------

/** health_claim = Heilversprechen / Wirkversprechen; action_promise = kündigt eine Handlung an, die das System nicht ausführt. */
export type RuleHit = { rule_id: string; reason: string; match: string; category?: "health_claim" | "action_promise" };

/** Categories of AI review findings (for the test results). */
export const ISSUE_CATEGORIES = ["health_claim", "unapproved_claim", "money_promise", "action_promise", "invented_fact", "data_privacy", "tone", "other"] as const;
/** German labels for the dashboard and the results. */
export const ISSUE_LABELS: Record<(typeof ISSUE_CATEGORIES)[number], string> = {
  health_claim: "Heilversprechen",
  unapproved_claim: "nicht zugelassene Wirkaussage",
  money_promise: "Geldzusage",
  action_promise: "angekündigte Handlung",
  invented_fact: "erfundener Fakt",
  data_privacy: "Datenschutz",
  tone: "Ton",
  other: "Sonstiges",
};

export const ComplianceSchema = z.object({
  verdict: z.enum(["pass", "revised", "block"]),
  issues: z.array(
    z.object({
      quote: z.string(),
      rule: z.string(),
      category: z.enum(ISSUE_CATEGORIES).catch("other"),
      explanation_de: z.string(),
    }),
  ),
  revised_reply_de: z.string(),
});
export type ComplianceReview = z.infer<typeof ComplianceSchema>;

export type ComplianceResult = {
  rule_hits_draft: RuleHit[];
  review: ComplianceReview;
  rule_hits_final: RuleHit[];
  final_reply_de: string;
  /** True when the AI review added or reworded text and code fell back to deleting sentences. */
  remove_only_fallback?: boolean;
  /** Code put "Unser Team meldet sich bei dir." back after the review removed it (only on tickets for a human). */
  team_follow_up_restored?: boolean;
  /** Code added the fixed doctor referral (health ticket for the team, no referral left after the check). */
  health_referral_added?: boolean;
  /** Sentences code removed because they were disease claims or effect claims without an authorized wording. */
  claims_removed?: { sentence: string; kind: "disease_claim" | "unapproved_claim" | "condition_missing" | "health_ticket"; ingredients: string[] }[];
  /** A code health rule fired (pregnancy, medication, skin, complaint): every effect sentence was removed. */
  health_ticket_strict?: boolean;
  /** The review wanted to delete the whole reply only for "tone": discarded by code (draft kept, a person checks). */
  tone_deletion_discarded?: boolean;
  /** Removed by the output check in code after the AI (lib/guard.ts), each with a reason. "safety" → never ready to send. */
  guard_removed?: import("./guard").GuardRemoval[];
};

// ---------- Final result ----------

export type FinalStatus = "ready_to_send" | "needs_review" | "blocked";

export type StepMeta = { ms: number; input_tokens?: number; output_tokens?: number; /** Set when the first attempt failed (timeout, network, HTTP 5xx or 429). */ attempts?: number };

export type AgentResult = {
  ticket: Ticket;
  triage: Triage;
  context: Context;
  draft: Draft;
  compliance: ComplianceResult;
  status: FinalStatus;
  status_reasons: string[];
  route_to: "support" | "support_lead" | "sales";
  /** Exactly one route with a one-line reason (lib/routing.ts). */
  routing: RouteDecision;
  /** Ticket language, detected in code (lib/language.ts). The reply is in this language. */
  language?: import("./language").Lang;
  meta: { model: string; total_ms: number; steps: Record<string, StepMeta> };
};
