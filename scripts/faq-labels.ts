// Derives the "genutzt von" labels of the knowledge base from the routing rules (lib/routing.ts).
//
//   npx tsx scripts/faq-labels.ts           show sections, topics, labels; exit 1 if a stored label is out of date
//   npx tsx scripts/faq-labels.ts --write   rewrite the labels in rules/herone/support-faq.md and data/herone/claims.json
//
// Input by hand: the "themen" line under each FAQ heading (triage categories) and "themen" in claims.json.
// Output by code: Bot = topic with route Automatisierung, Service-Partner = route Service-Partner, Team = always.
process.env.BRAND ||= "herone";
import fs from "node:fs";
import { claimsLabels, deriveFaqLabels } from "../lib/knowledge";

const FAQ = "rules/herone/support-faq.md";
const CLAIMS = "data/herone/claims.json";
const write = process.argv.includes("--write");

const md = fs.readFileSync(FAQ, "utf8");
const { md: next, sections } = deriveFaqLabels(md);
const claims = claimsLabels();
let stale = 0;

for (const s of sections) {
  const same = s.stored.join() === s.derived.join();
  if (!same) stale++;
  console.log(`${same ? "ok  " : "ALT "} ${s.section.padEnd(28)} themen: ${s.topics.join(", ").padEnd(64)} → ${s.derived.join(", ")}${s.no_rule_topics.length ? `   (ohne Regel: ${s.no_rule_topics.join(", ")})` : ""}`);
}
const claimsSame = claims.stored.join() === claims.derived.join();
if (!claimsSame) stale++;
console.log(`${claimsSame ? "ok  " : "ALT "} ${"claims.json".padEnd(28)} themen: ${claims.topics.join(", ").padEnd(64)} → ${claims.derived.join(", ")}`);

if (write) {
  fs.writeFileSync(FAQ, next);
  const json = JSON.parse(fs.readFileSync(CLAIMS, "utf8"));
  json.used_by = claims.derived;
  fs.writeFileSync(CLAIMS, JSON.stringify(json, null, 2) + "\n");
  console.log("\nLabels geschrieben.");
} else if (stale) {
  console.log(`\n${stale} Label(s) passen nicht zum Routing: npx tsx scripts/faq-labels.ts --write`);
  process.exit(1);
}
