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

/**
 * Support knowledge for the draft prompt (rules/<brand>/support-faq.md). In production: the team's helpdesk macros.
 * Comment lines are removed, so the prompt is the same text as before the labels were added.
 */
export function loadSupportFaq(): string {
  return loadSupportFaqFile()
    .split("\n")
    .filter((l) => !COMMENT_LINE.test(l))
    .join("\n");
}
