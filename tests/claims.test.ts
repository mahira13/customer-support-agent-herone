import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Fake review that lets everything pass: the code must still remove unapproved effect claims.
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { user: string }) => {
    const draft = opts.user.split("ANTWORTENTWURF:\n")[1].split("\n\nAUTOMATISCHE WORTLISTE")[0].split("\n\nTREFFER DER")[0];
    return { data: { verdict: "pass", issues: [], revised_reply_de: draft }, meta: { ms: 1 } };
  }),
}));

import claims from "@/data/herone/claims.json";
import { findClaimProblems } from "@/lib/claims";
import { checkCompliance } from "@/lib/compliance";

const kinds = (s: string) => findClaimProblems(s).map((f) => f.kind);
const ticket = { id: "X", channel: "web", from_email: "a@b.c", subject: "", body: "Was bringt das Vitamin C?", received_at: "" };
const draft = (reply_de: string) => ({ reply_de, facts_used: [], agent_wants_human: false, note_for_team: "" });
const SIG = "\n\nDein HER ONE Kundenservice (Demo)";

describe("claims.json", () => {
  it("jeder Inhaltsstoff hat eine Quelle, jede Aussage nennt den Inhaltsstoff", () => {
    for (const i of claims.ingredients) {
      expect(i.source, i.ingredient).toMatch(/her\.one|EU/);
      for (const c of i.claims) expect(c.startsWith(i.ingredient), c).toBe(true);
    }
  });
});

describe("findClaimProblems (HER ONE)", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("zugelassener Wortlaut bleibt, auch mit Produktname oder zwei Aussagen in einem Satz", () => {
    expect(kinds("Vitamin C trägt zu einer normalen Kollagenbildung für eine normale Funktion der Haut bei.")).toEqual([]);
    expect(kinds("Das Vitamin C in deinem Pulver trägt zu einer normalen Kollagenbildung für eine normale Funktion der Haut und zu einer normalen Funktion des Immunsystems bei.")).toEqual([]);
    expect(kinds("INNER BEAUTY enthält Vitamin C, das zu einer normalen Kollagenbildung für eine normale Funktion der Haut beiträgt.")).toEqual([]);
    expect(kinds("Vitamin B6 trägt zur Regulierung der Hormontätigkeit bei.")).toEqual([]);
  });

  it("frei formulierte oder halbe Wirkaussagen werden entfernt", () => {
    expect(kinds("Vitamin C trägt zur Haut bei.")).toEqual(["unapproved_claim"]);
    expect(kinds("LIQUID KOLLAGEN strafft deine Haut.")).toEqual(["unapproved_claim"]);
    expect(kinds("Vitamin B6 sorgt für einen ausgeglichenen Zyklus.")).toEqual(["unapproved_claim"]);
  });

  it("Krankheitsbezug wird immer entfernt", () => {
    expect(kinds("NO DRAMA hilft gegen PMS-Krämpfe.")).toEqual(["disease_claim"]);
    expect(kinds("Das Pulver heilt Akne in 4 Wochen.")).toEqual(["disease_claim"]);
  });

  it("normale Sätze ohne Wirkaussage bleiben", () => {
    expect(kinds("Bei Fragen zu INNER BEAUTY hilft dir unser Team gern.")).toEqual([]);
    expect(kinds("INNER BEAUTY ist laktosefrei und ohne Zuckerzusatz.")).toEqual([]);
    expect(kinds("Nahrungsergänzungsmittel sind keine Arzneimittel. Bei Hautproblemen ist eine Hautärztin die richtige Ansprechpartnerin.")).toEqual([]);
  });

  it("checkCompliance: KI sagt pass, der Code löscht nur den nicht zugelassenen Satz", async () => {
    const reply = `Hi,\n\nVitamin C trägt zu einer normalen Kollagenbildung für eine normale Funktion der Haut bei. Vitamin C macht deine Haut strahlend.${SIG}`;
    const { result } = await checkCompliance(ticket, draft(reply));
    expect(result.final_reply_de).toBe(`Hi,\n\nVitamin C trägt zu einer normalen Kollagenbildung für eine normale Funktion der Haut bei.${SIG}`);
    expect(result.review.verdict).toBe("revised");
    expect(result.review.issues.map((i) => i.category)).toEqual(["unapproved_claim"]);
    expect(result.claims_removed?.[0].kind).toBe("unapproved_claim");
  });

  it("checkCompliance: nur zugelassene Aussage → bleibt unverändert, pass", async () => {
    const reply = `Hi,\n\nVitamin C trägt zu einer normalen Funktion des Immunsystems bei.${SIG}`;
    const { result } = await checkCompliance(ticket, draft(reply));
    expect(result.final_reply_de).toBe(reply);
    expect(result.review.verdict).toBe("pass");
  });
});
