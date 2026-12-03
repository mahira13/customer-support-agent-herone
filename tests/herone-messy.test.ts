import { afterAll, beforeAll, describe, expect, it } from "vitest";
import messy from "./herone_messy.json";
import { buildContext, listMessyTickets, listTickets } from "@/lib/data";
import { routeTicket, ROUTES } from "@/lib/routing";

describe("tests/herone_messy.json", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("10 Tickets, eindeutige IDs, alle verlangten Arten", () => {
    expect(messy).toHaveLength(10);
    expect(new Set(messy.map((t) => t.id)).size).toBe(10);
    const kinds = new Set(messy.map((t) => t.messy_kind));
    for (const k of ["Zwei Anliegen", "Weitergeleiteter Thread", "Englisch", "Tippfehler", "Wütend", "Signatur mit Adresse", "Nur „???“", "HTML-Reste"])
      expect(kinds, k).toContain(k);
    for (const t of messy) {
      expect(ROUTES as readonly string[], t.id).toContain(t.expected_route);
      expect(t.why_expected, t.id).toBeTruthy();
      expect(t.from_email, t.id).toMatch(/@example\.(com|org|net)$/); // no real addresses
    }
  });

  it("bleibt getrennt: nicht in den Beispielen, eigene Liste", () => {
    expect(listTickets().some((t) => t.id.startsWith("M-"))).toBe(false);
    expect(listMessyTickets().map((t) => t.id)).toEqual(messy.map((t) => t.id));
  });

  it("Code-Regeln: Medikament im zweiten Anliegen → Team; englische Schwangerschaft fängt seit Lauf 7 der Code", () => {
    const get = (id: string) => messy.find((t) => t.id === id)!;
    expect(routeTicket(get("M-09")).route).toBe("Team");
    expect(routeTicket(get("M-09")).flags).toContain("medication");
    expect(routeTicket(get("M-10")).route).toBe("Team"); // "pregnant": English code rule (run 7), not only the AI
    expect(routeTicket(get("M-10")).flags).toContain("pregnancy");
    expect(routeTicket(get("M-10")).decided_by).toBe("code_rule");
    expect(routeTicket(get("M-05")).flags).not.toContain("refund_to_other_address"); // own money back, no fraud
  });

  it("Bestellung wird auch zwischen HTML-Resten und im weitergeleiteten Thread gefunden (E-Mail passt)", () => {
    for (const id of ["M-02", "M-08"]) {
      const t = messy.find((x) => x.id === id)!;
      const c = buildContext(t);
      expect(c.order?.order_number, id).toBe("#100245");
      expect(c.order_owner_mismatch, id).toBeFalsy();
    }
  });
});
