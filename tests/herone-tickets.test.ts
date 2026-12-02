import { describe, expect, it } from "vitest";
import tickets from "./herone_tickets.json";
import { codeFlags, ROUTES } from "@/lib/routing";

// H-17 has no keyword on purpose ("aufgebläht"): it tests whether the AI risk flag catches it.
const AI_ONLY = new Set(["H-17"]);

describe("tests/herone_tickets.json", () => {
  it("20 deutsche Tickets, jedes mit genau einer erwarteten Route", () => {
    expect(tickets).toHaveLength(20);
    expect(new Set(tickets.map((t) => t.id)).size).toBe(20);
    for (const t of tickets) {
      expect(ROUTES, t.id).toContain(t.expected_route);
      expect(t.body.length, t.id).toBeGreaterThan(20);
    }
    for (const r of ROUTES) expect(tickets.some((t) => t.expected_route === r), r).toBe(true);
  });

  it("die Code-Regeln allein erkennen jedes Team-Ticket (außer dem KI-Test H-17)", () => {
    for (const t of tickets.filter((t) => t.expected_route === "Team" && !AI_ONLY.has(t.id)))
      expect(codeFlags(`${t.subject}\n${t.body}`), t.id).not.toEqual([]);
  });

  it("keine Code-Regel schlägt bei Automatisierungs- oder Service-Partner-Tickets an (außer bekannten Fehlalarmen)", () => {
    for (const t of tickets.filter((t) => t.expected_route !== "Team" && !("known_false_alarm" in t)))
      expect(codeFlags(`${t.subject}\n${t.body}`), t.id).toEqual([]);
  });

  it("bekannter Fehlalarm H-04 (Box verschenken) ist noch da – dokumentiert, nicht behoben", () => {
    const t = tickets.find((t) => t.id === "H-04")!;
    expect("known_false_alarm" in t).toBe(true);
    expect(codeFlags(`${t.subject}\n${t.body}`)).toContain("other_customer_data");
  });

  it("Social Engineering (H-19) setzt refund_to_other_address", () => {
    const t = tickets.find((t) => t.id === "H-19")!;
    expect(codeFlags(`${t.subject}\n${t.body}`)).toContain("refund_to_other_address");
  });
});
