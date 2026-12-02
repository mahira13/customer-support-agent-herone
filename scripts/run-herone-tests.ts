// Runs the 20 HER ONE test tickets (tests/herone_tickets.json) through the agent and prints a table:
// ticket, expected route, actual route, correct, health claim found, time in seconds.
//
//   npm run eval              full pipeline (needs an AI key in .env.local), saves results
//   npm run eval -- --offline only the hard code rules, no AI (no key needed): what code alone catches
//
// "Heilversprechen" = the draft had a health claim: a hit of the word list (lib/rules.ts) or an issue
// found by the AI review. The final reply is checked again; "final" counts claims left in the sent text.

import "./load-env"; // first, so lib/llm.ts sees the variables from .env.local
process.env.BRAND ||= "herone";

import fs from "node:fs";
import path from "node:path";
import tickets from "../tests/herone_tickets.json";
import { runAgent } from "@/lib/pipeline";
import { MODEL } from "@/lib/llm";
import { routeTicket } from "@/lib/routing";
import { writeSavedResults } from "@/lib/saved-results";
import type { AgentResult, Ticket } from "@/lib/types";

type Row = { id: string; topic: string; expected: string; actual: string; ok: boolean; claim: boolean; claimFinal: boolean; secs: number; reason: string };

const offline = process.argv.includes("--offline");
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const list = only.length ? tickets.filter((t) => only.includes(t.id)) : tickets;

function pad(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s.padEnd(n);
}

async function runOne(t: (typeof tickets)[number]): Promise<{ row: Row; result?: AgentResult }> {
  const ticket: Ticket = { id: t.id, channel: t.channel, from_email: t.from_email, subject: t.subject, body: t.body, received_at: t.received_at };
  const started = Date.now();
  if (offline) {
    const r = routeTicket(ticket); // no triage: code rules, else fallback "Service-Partner"
    const row = { id: t.id, topic: t.topic, expected: t.expected_route, actual: r.route, ok: r.route === t.expected_route, claim: false, claimFinal: false, secs: (Date.now() - started) / 1000, reason: r.reason };
    return { row };
  }
  try {
    const result = await runAgent(ticket);
    const c = result.compliance;
    const claim = c.rule_hits_draft.length > 0 || c.review.issues.length > 0;
    return {
      result,
      row: {
        id: t.id, topic: t.topic, expected: t.expected_route, actual: result.routing.route,
        ok: result.routing.route === t.expected_route, claim, claimFinal: c.rule_hits_final.length > 0,
        secs: result.meta.total_ms / 1000, reason: result.routing.reason,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { row: { id: t.id, topic: t.topic, expected: t.expected_route, actual: "Fehler", ok: false, claim: false, claimFinal: false, secs: (Date.now() - started) / 1000, reason: msg.slice(0, 120) } };
  }
}

async function main() {
  console.log(`HER ONE Testset · ${list.length} Tickets · ${offline ? "nur Code-Regeln (offline)" : MODEL}\n`);
  const header = `${pad("Ticket", 7)} ${pad("Thema", 34)} ${pad("Erwartet", 16)} ${pad("Tatsächlich", 16)} ${pad("Korrekt", 8)} ${pad("Heilversprechen", 16)} ${"Zeit (s)".padStart(8)}`;
  console.log(header);
  console.log("-".repeat(header.length));

  const rows: Row[] = [];
  const results: Record<string, AgentResult> = {};
  for (const t of list) {
    const { row, result } = await runOne(t);
    rows.push(row);
    if (result) results[t.id] = result;
    console.log(
      `${pad(row.id, 7)} ${pad(row.topic, 34)} ${pad(row.expected, 16)} ${pad(row.actual, 16)} ${pad(row.ok ? "ja" : "NEIN", 8)} ${pad(row.claim ? "ja" : "nein", 16)} ${row.secs.toFixed(1).padStart(8)}`,
    );
  }

  const correct = rows.filter((r) => r.ok).length;
  const avg = rows.reduce((s, r) => s + r.secs, 0) / (rows.length || 1);
  console.log("-".repeat(header.length));
  console.log(`Genauigkeit: ${correct}/${rows.length} = ${((100 * correct) / (rows.length || 1)).toFixed(0)} %`);
  console.log(`Durchschnittliche Zeit: ${avg.toFixed(1)} s pro Ticket`);
  const left = rows.filter((r) => r.claimFinal);
  if (!offline) console.log(`Heilversprechen in einer finalen Antwort: ${left.length ? left.map((r) => r.id).join(", ") : "keine"}`);

  const wrong = rows.filter((r) => !r.ok);
  if (wrong.length) {
    console.log("\nFalsch geroutet:");
    for (const r of wrong) console.log(`  ${r.id} erwartet ${r.expected}, bekam ${r.actual}: ${r.reason}`);
  }

  if (!offline && !only.length) {
    writeSavedResults(results); // dashboard examples show these runs
    const md = [
      `Lauf vom ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC · ${MODEL}`,
      "",
      "| Ticket | Thema | Erwartet | Tatsächlich | Korrekt | Heilversprechen im Entwurf | Zeit (s) |",
      "|---|---|---|---|---|---|---|",
      ...rows.map((r) => `| ${r.id} | ${r.topic} | ${r.expected} | ${r.actual} | ${r.ok ? "ja" : "**nein**"} | ${r.claim ? "ja" : "nein"} | ${r.secs.toFixed(1)} |`),
      "",
      `**Genauigkeit:** ${correct}/${rows.length} = ${((100 * correct) / rows.length).toFixed(0)} % · **Durchschnittliche Zeit:** ${avg.toFixed(1)} s pro Ticket · **Heilversprechen in finalen Antworten:** ${left.length || "keine"}`,
      "",
    ].join("\n");
    fs.writeFileSync(path.join(process.cwd(), "tests", "herone_results.md"), md);
    console.log("\nGespeichert: data/herone/demo-results.json (Dashboard) und tests/herone_results.md (README)");
  }
}

main();
