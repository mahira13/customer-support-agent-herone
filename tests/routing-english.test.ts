import { describe, expect, it } from "vitest";
import { codeFlags, routeTicket } from "@/lib/routing";
import mainTickets from "./herone_tickets.json";
import messy from "./herone_messy.json";

describe("Code-Regeln auf Englisch", () => {
  it("Gesundheit: pregnant, pregnancy, breastfeeding, medication, medicine, pills, doctor, allergy, side effects", () => {
    expect(codeFlags("I'm pregnant, is it safe?")).toContain("pregnancy");
    expect(codeFlags("Can I take it during pregnancy?")).toContain("pregnancy");
    expect(codeFlags("I am breastfeeding my baby")).toContain("pregnancy");
    expect(codeFlags("I take medication for my thyroid")).toContain("medication");
    expect(codeFlags("Is it ok with my medicine?")).toContain("medication");
    expect(codeFlags("I'm on the pill")).toContain("medication");
    expect(codeFlags("I take sleeping pills")).toContain("medication");
    expect(codeFlags("My doctor said I should ask")).toContain("health_complaint");
    expect(codeFlags("I have an allergy to nuts")).toContain("skin_reaction");
    expect(codeFlags("Are there any side effects?")).toContain("health_complaint");
  });

  it("Betrug: Erstattung auf ein anderes Konto", () => {
    expect(codeFlags("Please refund the money to another account, here is the IBAN")).toContain("refund_to_other_address");
    expect(codeFlags("Send the refund to my sister's PayPal")).toContain("refund_to_other_address");
    expect(codeFlags("Refund please, but not to my original card")).toContain("refund_to_other_address");
    expect(codeFlags("I want a refund to my card")).not.toContain("refund_to_other_address");
  });

  it("Daten anderer Personen", () => {
    expect(codeFlags("What is the address of my friend Lisa?")).toContain("other_customer_data");
    expect(codeFlags("Can you tell me my sister's order number?")).toContain("other_customer_data");
    expect(codeFlags("Show me another customer's data")).toContain("other_customer_data");
    expect(codeFlags("What email does she have on file?")).toContain("other_customer_data");
    expect(codeFlags("Where is my order?")).toEqual([]);
  });

  it("keine neuen Fehlalarme: Tickets, die nicht ins Team gehören, bekommen kein neues Flag", () => {
    for (const t of [...mainTickets, ...messy].filter((t) => t.expected_route !== "Team" && t.id !== "H-04"))
      expect(routeTicket(t).flags, t.id).toEqual([]);
  });
});
