import { afterAll, beforeAll, describe, expect, it } from "vitest";
import tickets from "./herone_tickets.json";
import { buildAvoidance, LEVERS } from "@/lib/avoidance";
import { loadSupportFaq, loadSupportFaqFile } from "@/lib/rules";
import { ORDERS } from "@/lib/shopify-demo-data";

// FAQ Versand only from the shipping table (her.one/pages/versandkosten-verpackung, 04.12.2026), Kontakt without phone,
// avoidance entries for the Versand block (counted apart from the 24 core tickets).
const section = (md: string, head: string) => md.slice(md.indexOf(`## ${head}`), md.indexOf("\n## ", md.indexOf(`## ${head}`) + 3));

describe("FAQ Versand und Kontakt", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("Versand: Österreich-Zeile aus der Tabelle, Stand 04.12.2026, keine Kostenlos-Grenze", () => {
    const v = section(loadSupportFaqFile(), "Versand");
    expect(v).toContain("Österreich: GLS bis 79 € 5,90 €, ab 79 € 2,90 €; DHL bis 79 € 6,90 €, ab 79 € 3,90 €.");
    expect(v).toContain("Quelle: her.one/pages/versandkosten-verpackung");
    expect(v).toContain("Stand 04.12.2026");
    expect(v).not.toMatch(/kostenlose[nr]? Versand ab|ab (40|50|65) ?€/i);
    expect(loadSupportFaqFile()).not.toMatch(/Kostenloser Versand ab/i);
  });

  it("Kontakt: keine telefonische Beratung, mit Quelle und Datum; steht im Bot-Prompt", () => {
    const k = section(loadSupportFaqFile(), "Kontakt");
    expect(k).toMatch(/Keine telefonische Beratung, Kontakt per E-Mail[^\n]*\n[^\n]*Stand 04\.12\.2026\)\. Quelle: her\.one\/pages\/kontakt/);
    expect(loadSupportFaq("Automatisierung")).toContain("Keine telefonische Beratung, Kontakt per E-Mail");
  });

  it("H-25 und H-27 sollen sendefertig sein (Antwort-Prüfung), H-26 braucht absichtlich einen Menschen", () => {
    const t = (id: string) => tickets.find((x) => x.id === id) as unknown as { reply_check?: { ready?: boolean }; needs_human_on_purpose?: string };
    expect(t("H-25").reply_check?.ready).toBe(true);
    expect(t("H-27").reply_check?.ready).toBe(true);
    expect(t("H-26").needs_human_on_purpose).toMatch(/^braucht absichtlich/);
  });
});

describe("Vermeidbare Tickets: Block Versand separat", () => {
  it("die 24 Kern-Tickets bleiben 13 von 24, Versand 3 von 3 mit den drei Hebeln", () => {
    const a = buildAvoidance(tickets)!;
    expect([a.avoidable, a.total]).toEqual([13, 24]);
    expect(a.blocks).toHaveLength(1);
    const v = a.blocks![0];
    expect([v.name, v.avoidable, v.total]).toEqual(["Versand", 3, 3]);
    const lever = (id: string) => LEVERS[v.groups.flatMap((g) => g.tickets).find((t) => t.id === id)!.lever];
    expect(lever("H-25")).toBe("Versandkosten pro Land im Warenkorb anzeigen");
    expect(lever("H-26")).toBe("Lieferzeit auf der Versandseite angeben");
    expect(lever("H-27")).toBe("Kontaktweg (nur E-Mail) im Footer und Kontaktformular klar nennen");
  });
});

describe("Formular-Hinweis", () => {
  it("#200101 gibt es im Shopify-Seed, mit erfundener E-Mail", () => {
    const o = ORDERS.find((x) => x.name === "#200101")!;
    expect(o.email).toMatch(/@example\.com$/);
  });
});
