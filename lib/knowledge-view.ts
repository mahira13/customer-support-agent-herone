// Types and search for the "Wissensdatenbank" tab. No file access: the page (browser) imports this.
// The entries are built on the server in lib/knowledge.ts.

export const USERS = ["Bot", "Team", "Service-Partner"] as const;
export type User = (typeof USERS)[number];

export type FactEntry = {
  kind: "fact";
  section: string;
  text: string;
  source: string | null;
  /** Marked UNBEKANNT in the file: the bot never states it as a fact. */
  unknown: boolean;
  used_by: User[];
  /** Triage categories of the section ("<!-- themen: … -->"); used_by is derived from them (lib/knowledge.ts). */
  topics: string[];
  /** Topics without a routing rule: they reach Service-Partner only through the fallback for unknown categories. */
  no_rule_topics: string[];
};

export type ClaimEntry = {
  kind: "claim";
  ingredient: string;
  aliases: string[];
  text: string;
  /** Only valid if this condition is in the same reply. */
  condition: string | null;
  source: string;
  footnote: string | null;
  products: string[];
  used_by: User[];
};

export type Knowledge = {
  files: { facts: string; claims: string | null };
  facts: FactEntry[];
  claims: ClaimEntry[];
};

/** Search over all text fields, case-insensitive; every word must match somewhere. Pure: the page uses it too. */
export function matchesQuery(e: FactEntry | ClaimEntry, query: string): boolean {
  const hay = (
    e.kind === "fact"
      ? [e.section, e.text, e.source ?? "", e.used_by.join(" "), e.unknown ? "unbekannt" : ""]
      : [e.ingredient, ...e.aliases, e.text, e.condition ?? "", e.source, e.footnote ?? "", ...e.products, e.used_by.join(" ")]
  )
    .join(" ")
    .toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}
