// Deletes test tickets from the live log (Google Sheet): the ticket row and all its step rows, by exact ticket id.
// Needs the deleteTicket action in apps-script/Code.gs, deployed as a NEW version of the web app.
//
//   npx tsx scripts/delete-ticket.ts WEB-MX7MMJAM-VNMN            dry run: only counts the rows, deletes nothing
//   npx tsx scripts/delete-ticket.ts WEB-MX7MMJAM-VNMN --confirm  deletes them
//
// Prints no settings (no URL, no secret).
import "./load-env";
import { getStore } from "@/lib/store";

const ID = /^[A-Z]+-[A-Z0-9]+-[A-Z0-9]+$/; // e.g. WEB-MX7MMJAM-VNMN; no wildcards, no empty id

async function main() {
  const confirm = process.argv.includes("--confirm");
  const ids = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  if (!ids.length) {
    console.log("Aufruf: npx tsx scripts/delete-ticket.ts <TICKET-ID> [weitere IDs] [--confirm]");
    process.exit(1);
  }
  const bad = ids.filter((id) => !ID.test(id));
  if (bad.length) {
    console.log(`Keine gültige Ticket-ID: ${bad.join(", ")}`);
    process.exit(1);
  }
  const store = getStore();
  console.log(`Speicher: ${store.constructor.name} · ${confirm ? "LÖSCHEN" : "Probelauf (nichts wird gelöscht, --confirm zum Löschen)"}`);
  for (const id of ids) {
    try {
      const r = await store.deleteTicket(id, !confirm);
      console.log(`${id}: ${r.tickets} Ticket-Zeile(n), ${r.steps} Schritt-Zeile(n) ${confirm ? "gelöscht" : "würden gelöscht"}`);
    } catch (err) {
      console.log(`${id}: Fehler: ${err instanceof Error ? err.message : err}`);
    }
  }
}
main();
