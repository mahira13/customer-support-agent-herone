import { describe, expect, it } from "vitest";
import { removedParts } from "@/lib/removed";

describe("removedParts", () => {
  it("findet den gelöschten Satz", () => {
    const draft = "Hallo Lena, danke dir. INNER BEAUTY hilft gegen Akne. Dein Paket ist unterwegs.";
    const final = "Hallo Lena, danke dir. Dein Paket ist unterwegs.";
    expect(removedParts(draft, final)).toEqual(["INNER BEAUTY hilft gegen Akne."]);
  });
  it("nichts entfernt → leer", () => {
    expect(removedParts("Dein Paket ist unterwegs.", "Dein Paket ist unterwegs.")).toEqual([]);
  });
  it("blockiert (leere Antwort) → alles entfernt", () => {
    expect(removedParts("Unser Honig heilt Krebs.", "")).toEqual(["Unser Honig heilt Krebs."]);
  });
  it("mehrere Stellen", () => {
    expect(removedParts("A ist gut. B ist schlecht. C ist da. D ist falsch.", "A ist gut. C ist da.")).toEqual(["B ist schlecht.", "D ist falsch."]);
  });
  it("ganze Sätze statt Wortsalat, auch wenn ein Wort wie „du“ mehrfach vorkommt", () => {
    const draft = "Hi Lena,\n\ndu kannst kündigen. Die Mindestlaufzeit hast du erfüllt. Laut AGB gilt: 21 Tage. Du kannst das im Portal machen.";
    const final = "Hi Lena,\n\ndu kannst kündigen. Du kannst das im Portal machen.";
    expect(removedParts(draft, final)).toEqual(["Die Mindestlaufzeit hast du erfüllt. Laut AGB gilt: 21 Tage."]);
  });

  it("kein reines Löschen → nichts behaupten", () => {
    expect(removedParts("Dein Paket ist unterwegs.", "Ganz anderer Text.")).toEqual([]);
  });
});
