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
import { USERS, type ClaimEntry, type FactEntry, type Knowledge, type User } from "./knowledge-view";

export { USERS, matchesQuery, type ClaimEntry, type FactEntry, type Knowledge, type User } from "./knowledge-view";

const SOURCE = /\(?Quellen?:\s*([^)]*?)\)?\s*$/;

function parseUsers(s: string): User[] {
  return s.split(",").map((x) => x.trim()).filter((x): x is User => (USERS as readonly string[]).includes(x));
}

/** Parses the FAQ markdown into one entry per bullet (continuation lines belong to the bullet). */
export function parseFaq(md: string): FactEntry[] {
  const out: FactEntry[] = [];
  let section = "";
  let sectionSource: string | null = null;
  let users: User[] = [];
  let current: string[] | null = null;

  const flush = () => {
    if (!current) return;
    const raw = current.join(" ").replace(/\s+/g, " ").trim();
    const m = raw.match(/Quellen?:\s*(\S+(?:,\s*\S+)*)\.?\s*$/);
    const text = (m ? raw.slice(0, m.index).trim() : raw).replace(/\*\*/g, "");
    out.push({ kind: "fact", section, text, source: m ? m[1].replace(/\.$/, "") : sectionSource, unknown: /UNBEKANNT/.test(raw), used_by: users });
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
