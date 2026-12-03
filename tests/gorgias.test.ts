import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixedTexts } from "@/lib/brand";
import { flagTag, GORGIAS_NOTE, gorgiasMapping, routeTag, RULE_GROUPS } from "@/lib/gorgias";
import { ROUTES, type RouteFlag } from "@/lib/routing";

// Every flag codeFlags() can set (lib/routing.ts). A new flag without a Gorgias rule must fail here.
const ALL_FLAGS: RouteFlag[] = ["refund_to_other_address", "other_customer_data", "prompt_injection", "pregnancy", "medication", "skin_reaction", "health_complaint"];

describe("Gorgias-Abbildung (Konzept)", () => {
  beforeAll(() => { process.env.BRAND = "herone"; });
  afterAll(() => { process.env.BRAND = "maorika"; });

  it("jede Route hat Tag und View", () => {
    const rows = gorgiasMapping();
    for (const r of ROUTES) {
      const row = rows.find((x) => x.part === `Route ${r}`)!;
      expect(row.gorgias).toContain(routeTag(r));
      expect(row.gorgias).toContain("View");
    }
    expect(routeTag("Service-Partner")).toBe("route-service-partner");
  });

  it("jeder Code-Flag hat genau eine Regel; Betrug, Gesundheit, fremde Kundin sind dabei", () => {
    const covered = RULE_GROUPS.flatMap((g) => g.flags);
    expect([...covered].sort()).toEqual([...ALL_FLAGS].sort());
    expect(new Set(covered).size).toBe(covered.length);
    const rules = gorgiasMapping().filter((r) => r.group === "Code-Regeln");
    for (const name of ["Betrugsverdacht", "Gesundheit", "Daten anderer Kundinnen"]) expect(rules.some((r) => r.part === name && r.gorgias.startsWith("Regel"))).toBe(true);
    for (const f of ALL_FLAGS) expect(rules.some((r) => r.how.includes(flagTag(f)))).toBe(true);
  });

  it("feste Sätze als Makros, wörtlich aus dem Code", () => {
    const t = fixedTexts("de");
    const macros = gorgiasMapping().filter((r) => r.group === "Feste Sätze und Vorlagen").map((r) => r.how).join(" ");
    for (const s of [t.securityReply, t.healthReferral, t.teamFollowUp]) expect(macros).toContain(s);
  });

  it("Service-Partner ist eine Team-Zuweisung, die Claims-Prüfung läuft nur über die HTTP-Integration", () => {
    const rows = gorgiasMapping();
    expect(rows.find((r) => r.part === "Service-Partner")).toMatchObject({ group: "Zuweisung" });
    expect(rows.find((r) => r.part === "Service-Partner")!.gorgias).toContain("Assign team");
    const claims = rows.find((r) => r.part.startsWith("Claims-Prüfung"))!;
    expect(claims.fit).toBe("nur über HTTP-Integration");
    expect(claims.how).toContain("Ticket message created");
    expect(claims.how).toContain("internal-note");
  });

  it("README und Tab: als Konzept markiert, README nennt jede Zeile", () => {
    expect(GORGIAS_NOTE).toBe("Konzept, nicht in Gorgias getestet");
    const readme = fs.readFileSync("README.md", "utf8");
    const section = readme.slice(readme.indexOf("## Gorgias-Abbildung"), readme.indexOf("## Shopify-Dev-Store"));
    expect(section).toContain(GORGIAS_NOTE);
    for (const r of gorgiasMapping()) expect(section).toContain(`| ${r.part} | ${r.gorgias.replace(/\|/g, "\\|")} | ${r.fit} |`);
    const page = fs.readFileSync("app/page.tsx", "utf8");
    expect(page).toContain("<GorgiasTab");
    expect(page).toContain('import type { Fit, GorgiasRow } from "@/lib/gorgias"');
  });
});
