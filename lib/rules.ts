// Layer 1 of the compliance check: fast, deterministic, free.
// It cannot be "talked out of" a finding, which is why the final reply must pass it
// even after the AI review.

import fs from "node:fs";
import path from "node:path";
import blockedJson from "@/rules/blocked-phrases.json";
import { brand } from "./brand";
import type { RuleHit } from "./types";

type BlockedPhrase = { id: string; pattern: string; reason: string; category: RuleHit["category"] };
const blocked = blockedJson as BlockedPhrase[];

// A reply like "Bitte reduzieren Sie Ihre Medikamente nicht" is fine.
// Simple negation check close to the match; the AI review is the second safety net.
const NEGATION = /\b(nicht|kein|keine|keinen|keinesfalls|niemals|nie)\b/i;
const WINDOW_BEFORE = 15;
const WINDOW_AFTER = 10;

export function checkRules(text: string): RuleHit[] {
  const hits: RuleHit[] = [];
  // Split into sentences so a negation in one sentence does not hide a claim in another
  const sentences = text.split(/(?<=[.!?])\s+/);
  for (const sentence of sentences) {
    for (const rule of blocked) {
      const m = new RegExp(rule.pattern, "i").exec(sentence);
      if (!m) continue;
      const start = Math.max(0, m.index - WINDOW_BEFORE);
      const end = m.index + m[0].length + WINDOW_AFTER;
      if (NEGATION.test(sentence.slice(start, end))) continue;
      hits.push({ rule_id: rule.id, reason: rule.reason, match: m[0], category: rule.category });
    }
  }
  return hits;
}

// Rule and FAQ files per brand: rules/<brand>/… (see lib/brand.ts).
const cache = new Map<string, string>();
function readBrandFile(name: string): string {
  const file = path.join(process.cwd(), "rules", brand().rulesDir, name);
  if (!cache.has(file)) cache.set(file, fs.readFileSync(file, "utf8"));
  return cache.get(file)!;
}

export function loadRulesMarkdown(): string {
  return readBrandFile("compliance-rules.md");
}

/** The FAQ file as it is (for the "Wissensdatenbank" tab, lib/knowledge.ts). */
export function loadSupportFaqFile(): string {
  return readBrandFile("support-faq.md");
}

/** Lines that hold only an HTML comment ("<!-- genutzt von: … -->"): for the tab, not for the AI. */
export const COMMENT_LINE = /^\s*<!--.*-->\s*$/;

const LABEL_LINE = /^\s*<!--\s*genutzt von:\s*(.*?)\s*-->\s*$/i;

/** Which "genutzt von" label a route's prompt reads: the bot answers Automatisierung, people answer the rest. */
export const ROUTE_LABEL = { Automatisierung: "Bot", "Service-Partner": "Service-Partner", Team: "Team" } as const;
export type PromptRoute = keyof typeof ROUTE_LABEL;

/**
 * The FAQ for one label: the intro plus only the sections whose "genutzt von" line contains it
 * (labels derived from the routing, scripts/faq-labels.ts). Sections without a label line (maorika) stay.
 * Comment lines are removed. Pure, so tests can check it on any text.
 */
export function faqForLabel(md: string, wanted: string): string {
  const blocks = md.split(/\n(?=## )/);
  return blocks
    .filter((block, i) => {
      if (i === 0 && !block.startsWith("## ")) return true; // title and intro
      const label = block.split("\n").map((l) => l.match(LABEL_LINE)).find(Boolean);
      return !label || label[1].split(",").map((x) => x.trim()).includes(wanted);
    })
    .join("\n")
    .split("\n")
    .filter((l) => !COMMENT_LINE.test(l))
    .join("\n");
}

/** The FAQ as the bot gets it (sections labeled Bot). */
export const botFaq = (md: string) => faqForLabel(md, "Bot");

/** The FAQ for a route's prompt: Automatisierung → Bot sections, Service-Partner → Service-Partner sections, Team → Team (all). */
export const faqForRoute = (md: string, route: PromptRoute) => faqForLabel(md, ROUTE_LABEL[route]);

/**
 * Support knowledge for the draft and review prompts (rules/<brand>/support-faq.md), chosen by route.
 * Default Automatisierung (the bot). In production: the team's helpdesk macros.
 */
export function loadSupportFaq(route: PromptRoute = "Automatisierung"): string {
  return faqForRoute(loadSupportFaqFile(), route);
}
