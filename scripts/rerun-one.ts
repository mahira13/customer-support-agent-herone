// Runs single tickets again and merges them into the saved dashboard examples (data/herone/demo-results.json).
// Only for an example that a test run could not save (e.g. H-07 in run 6: OpenAI HTTP 520). The run file
// (tests/results/runN.json) is NOT changed: it stays the record of what happened in that run.
//
//   npx tsx scripts/rerun-one.ts H-07
import "./load-env";
process.env.BRAND ||= "herone";
// The eval sets always use the JSON demo data (data/herone/orders.json), never the Shopify dev store: runs stay comparable.
process.env.ORDER_SOURCE = "demo";

import { getTicket } from "@/lib/data";
import { runAgent } from "@/lib/pipeline";
import { loadSavedResults, writeSavedResults } from "@/lib/saved-results";

async function main() {
  const saved = loadSavedResults();
  for (const id of process.argv.slice(2)) {
    const t = getTicket(id);
    if (!t) throw new Error(`Ticket ${id} nicht gefunden`);
    const r = await runAgent(t);
    saved[id] = r;
    console.log(`${id}: ${r.routing.route}, ${r.status}, ${(r.meta.total_ms / 1000).toFixed(1)} s`);
    console.log(r.compliance.final_reply_de);
  }
  writeSavedResults(saved);
}
main();
