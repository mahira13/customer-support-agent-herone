// The "Wissensdatenbank" tab: the same entries the bot uses, read from the same files, no copies.
// Tested in tests/knowledge.test.ts.
//
//   Facts:  rules/<brand>/support-faq.md, the file that goes into the draft and review prompts (lib/rules.ts).
//           One entry per bullet. Source: "Quelle: …" in the bullet, else in the section heading.
//           Who uses it: the line "<!-- genutzt von: … -->" under the section heading (removed from the prompt).
//   Claims: data/<brand>/claims.json, the list the claims check uses (lib/claims.ts). One entry per wording,
//           with its condition. Who uses it: the top-level field "used_by".

import { claimIngredients } from "./claims";
import { brand, brandId } from "./brand";
import { loadSupportFaqFile } from "./rules";
import heroneClaims from "@/data/herone/claims.json";
import { categoryRoute } from "./routing";
import heroneProducts from "@/data/herone/products.json";
import type { Product } from "./types";
import { USERS, type ClaimEntry, type FactEntry, type Knowledge, type User } from "./knowledge-view";

export { USERS, matchesQuery, type ClaimEntry, type FactEntry, type Knowledge, type User } from "./knowledge-view";

const SOURCE = /\(?Quellen?:\s*([^)]*?)\)?\s*$/;

function parseUsers(s: string): User[] {
  return s.split(",").map((x) => x.trim()).filter((x): x is User => (USERS as readonly string[]).includes(x));
}

/**
 * "genutzt von" derived from the routing rules (lib/routing.ts), never typed by hand:
 *   Bot             = a topic the Automatisierung route answers
 *   Service-Partner = a topic routed to Service-Partner (including the fallback for categories without a rule)
 *   Team            = always: health, medication, fraud, data of others and complaints go to the Team whatever the topic
 */
export function usersForTopics(topics: string[]): User[] {
  const routes = new Set(topics.map((t) => categoryRoute(t).route));
  return USERS.filter((u) => u === "Team" || (u === "Bot" && routes.has("Automatisierung")) || (u === "Service-Partner" && routes.has("Service-Partner")));
}

/** Topics that have no routing rule (only the fallback). */
export function topicsWithoutRule(topics: string[]): string[] {
  return topics.filter((t) => categoryRoute(t).fallback);
}

const splitList = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/** Parses the FAQ markdown into one entry per bullet (continuation lines belong to the bullet). */
export function parseFaq(md: string): FactEntry[] {
  const out: FactEntry[] = [];
  let section = "";
  let sectionSource: string | null = null;
  let users: User[] = [];
  let topics: string[] = [];
  let current: string[] | null = null;

  const flush = () => {
    if (!current) return;
    const raw = current.join(" ").replace(/\s+/g, " ").trim();
    const m = raw.match(/Quellen?:\s*(\S+(?:,\s*\S+)*)\.?\s*$/);
    const text = (m ? raw.slice(0, m.index).trim() : raw).replace(/\*\*/g, "");
    out.push({ kind: "fact", section, text, source: m ? m[1].replace(/\.$/, "") : sectionSource, unknown: /UNBEKANNT/.test(raw), used_by: users, topics, no_rule_topics: topicsWithoutRule(topics) });
    current = null;
  };

  for (const line of md.split("\n")) {
    const heading = line.match(/^##\s+(.*)$/);
    if (heading) {
      flush();
      const src = heading[1].match(SOURCE);
      section = src ? heading[1].slice(0, src.index).trim() : heading[1].trim();
      sectionSource = src ? src[1].trim() : null;
      users = [];
      topics = [];
      continue;
    }
    const topicLine = line.match(/^\s*<!--\s*themen:\s*(.*?)\s*-->\s*$/i);
    if (topicLine) {
      topics = splitList(topicLine[1]);
      continue;
    }
    const label = line.match(/^\s*<!--\s*genutzt von:\s*(.*?)\s*-->\s*$/i);
    if (label) {
      users = parseUsers(label[1]);
      continue;
    }
    if (!section) continue; // title and intro
    if (/^- /.test(line)) {
      flush();
      current = [line.slice(2)];
    } else if (current && /^\s+\S/.test(line)) {
      current.push(line.trim());
    } else if (!line.trim()) {
      flush();
    }
  }
  flush();
  return out;
}

export function claimEntries(): ClaimEntry[] {
  if (brandId() !== "herone") return [];
  const used = parseUsers(((heroneClaims as { used_by?: string[] }).used_by ?? []).join(","));
  return claimIngredients().flatMap((i) =>
    i.claims.map((c) => ({
      kind: "claim" as const,
      ingredient: i.ingredient,
      aliases: i.aliases ?? [],
      text: c.text,
      condition: c.condition ?? null,
      source: i.source,
      footnote: i.footnote ?? null,
      products: i.products ?? [],
      used_by: used,
    })),
  );
}

export function buildKnowledge(): Knowledge {
  return {
    files: { facts: `rules/${brand().rulesDir}/support-faq.md`, claims: brandId() === "herone" ? "data/herone/claims.json" : null },
    facts: parseFaq(loadSupportFaqFile()),
    claims: claimEntries(),
  };
}

/**
 * Everything the knowledge base holds about one of its products: the product entry (data/herone/products.json),
 * FAQ facts that name it, and the claims of its ingredients (claims.json "products"). null: unknown id.
 */
export function knowledgeForProduct(kbId: string): { product: Product; facts: FactEntry[]; claims: ClaimEntry[] } | null {
  // the knowledge-base product list directly (no import of lib/data.ts, which imports this file)
  const product = brandId() === "herone" ? (heroneProducts as Product[]).find((p) => p.sku === kbId) : undefined;
  if (!product) return null;
  const name = product.name.toLowerCase().replace(/,.*$/, "").trim();
  return {
    product,
    facts: parseFaq(loadSupportFaqFile()).filter((f) => f.text.toLowerCase().includes(name)),
    claims: claimEntries().filter((c) => c.products.includes(kbId)),
  };
}

/** A Shopify product with kb_product_id gets its knowledge-base facts and claim ingredients (for the prompt's KONTEXT). */
export function withKnowledge(p: Product): Product {
  const k = p.kb_product_id ? knowledgeForProduct(p.kb_product_id) : null;
  if (!k) return { ...p, ohne_wissensbasis: true };
  return {
    ...p,
    wissensbasis: {
      produkt_id: k.product.sku,
      name_in_wissensbasis: k.product.name,
      fakten: [k.product.usage_note, ...k.facts.map((f) => f.text)],
      inhaltsstoffe_mit_wirkaussagen: [...new Set(k.claims.map((c) => c.ingredient))],
    },
  };
}

export type SectionLabel = { section: string; topics: string[]; stored: User[]; derived: User[]; no_rule_topics: string[] };

/**
 * The FAQ with every "genutzt von" line rewritten from the section's "themen" line, plus one row per section.
 * scripts/faq-labels.ts writes it; tests/knowledge.test.ts fails if a stored label differs from the derived one.
 */
export function deriveFaqLabels(md: string): { md: string; sections: SectionLabel[] } {
  const sections: SectionLabel[] = [];
  let section = "";
  let topics: string[] | null = null;
  const lines = md.split("\n").map((line) => {
    const heading = line.match(/^##\s+(.*)$/);
    if (heading) {
      section = heading[1].replace(/\s*\(Quellen?:.*\)\s*$/, "").trim();
      topics = null;
      return line;
    }
    const t = line.match(/^\s*<!--\s*themen:\s*(.*?)\s*-->\s*$/i);
    if (t) {
      topics = splitList(t[1]);
      return line;
    }
    const label = line.match(/^\s*<!--\s*genutzt von:\s*(.*?)\s*-->\s*$/i);
    if (label && section) {
      const own = topics ?? [];
      const derived = usersForTopics(own);
      sections.push({ section, topics: own, stored: parseUsers(label[1]), derived, no_rule_topics: topicsWithoutRule(own) });
      return `<!-- genutzt von: ${derived.join(", ")} -->`;
    }
    return line;
  });
  return { md: lines.join("\n"), sections };
}

/** claims.json: "used_by" derived from its "themen". */
export function claimsLabels(): { topics: string[]; stored: User[]; derived: User[] } {
  const c = heroneClaims as { themen?: string[]; used_by?: string[] };
  const topics = c.themen ?? [];
  return { topics, stored: parseUsers((c.used_by ?? []).join(",")), derived: usersForTopics(topics) };
}
