// Made-up demo data for the Shopify dev store (scripts/shopify-seed.ts). No HER ONE names or texts.
// Each product is linked to one product of the knowledge base (data/herone/products.json) by its main ingredient:
// the first product that claims.json lists for that ingredient. Stored in Shopify as product metafield
// demo_seed.kb_product_id, read by lib/shopify.ts, so a ticket about an ordered product finds its facts and claims.

import heroneClaims from "@/data/herone/claims.json";

export type ProductSeed = {
  handle: string; title: string; sku: string; price: string; description: string;
  /** Ingredient (spelled as in claims.json) that decides the knowledge-base link. */
  main_ingredient: string;
};

/** Knowledge-base product for an ingredient: the first product claims.json lists for it. null: no product has it. */
export function kbProductFor(ingredient: string): string | null {
  const i = (heroneClaims.ingredients as { ingredient: string; products?: string[] }[]).find((x) => x.ingredient === ingredient);
  return i?.products?.[0] ?? null;
}
// Ingredients from data/herone/claims.json, so the claims check can match them. No HER ONE names or texts.
export const PRODUCTS: ProductSeed[] = [
  { handle: "demo-seed-magnesium-pulver", title: "Demo Magnesium Citrat Pulver", sku: "DEMO-MAG-01", main_ingredient: "Magnesium", price: "19.90", description: "Demo-Produkt mit erfundenen Daten. Pulver mit Magnesiumcitrat, 300 mg Magnesium je Tagesportion (1 Messlöffel). 30 Portionen." },
  { handle: "demo-seed-vitamin-d3-tropfen", title: "Demo Vitamin D3 Tropfen", sku: "DEMO-VD3-01", main_ingredient: "Vitamin D", price: "14.90", description: "Demo-Produkt mit erfundenen Daten. Tropfen in MCT-Öl, 1000 I.E. Vitamin D je Tropfen. 50 ml." },
  { handle: "demo-seed-zink-kapseln", title: "Demo Zink Kapseln", sku: "DEMO-ZN-01", main_ingredient: "Zink", price: "12.50", description: "Demo-Produkt mit erfundenen Daten. 90 Kapseln mit je 10 mg Zink aus Zinkbisglycinat." },
  { handle: "demo-seed-kreatin-pulver", title: "Demo Kreatin Monohydrat", sku: "DEMO-KREA-01", main_ingredient: "Kreatin", price: "24.90", description: "Demo-Produkt mit erfundenen Daten. Reines Kreatin-Monohydrat, 3 g je Tagesportion. 500 g." },
  { handle: "demo-seed-eisen-vitamin-c", title: "Demo Eisen + Vitamin C Kapseln", sku: "DEMO-FE-01", main_ingredient: "Eisen", price: "13.90", description: "Demo-Produkt mit erfundenen Daten. 60 Kapseln mit je 14 mg Eisen und 40 mg Vitamin C." },
  { handle: "demo-seed-b12-lutschtabletten", title: "Demo Vitamin B12 Lutschtabletten", sku: "DEMO-B12-01", main_ingredient: "Vitamin B12", price: "11.90", description: "Demo-Produkt mit erfundenen Daten. 120 Lutschtabletten mit je 500 µg Vitamin B12, Kirschgeschmack." },
  { handle: "demo-seed-selen-kapseln", title: "Demo Selen Kapseln", sku: "DEMO-SE-01", main_ingredient: "Selen", price: "9.90", description: "Demo-Produkt mit erfundenen Daten. 90 Kapseln mit je 55 µg Selen." },
  { handle: "demo-seed-calcium-vitamin-d", title: "Demo Calcium + Vitamin D Tabletten", sku: "DEMO-CA-01", main_ingredient: "Calcium", price: "10.90", description: "Demo-Produkt mit erfundenen Daten. 60 Tabletten mit je 400 mg Calcium und 5 µg Vitamin D." },
];

export type Kind = "fulfilled" | "unfulfilled" | "cancelled" | "refunded";
export type OrderSeed = {
  id: string; // sourceIdentifier, stable across runs
  name: string; // order number as the customer writes it
  email: string; first: string; last: string; city: string; zip: string;
  kind: Kind;
  items: { sku: string; qty: number }[];
  date: string;
  carrier?: string; tracking?: string;
};

/** Test address of the email intake (the user's own +herone alias). */
export const HERONE_TEST_EMAIL = "maorika.demo.support+herone@gmail.com";

const o = (n: number, email: string, first: string, last: string, city: string, zip: string, kind: Kind, items: OrderSeed["items"], date: string, carrier?: string): OrderSeed => ({
  id: `demo-seed-${n}`, name: `#${200100 + n}`, email, first, last, city, zip, kind, items, date,
  ...(kind === "fulfilled" && carrier ? { carrier, tracking: `DEMO${carrier.toUpperCase()}${200100 + n}` } : {}),
});

export const ORDERS: OrderSeed[] = [
  o(1, "lena.becker@example.com", "Lena", "Becker", "Hamburg", "20095", "fulfilled", [{ sku: "DEMO-MAG-01", qty: 1 }], "2026-11-03", "DHL"),
  o(2, "jonas.wolf@example.com", "Jonas", "Wolf", "Köln", "50667", "fulfilled", [{ sku: "DEMO-KREA-01", qty: 2 }], "2026-11-05", "DPD"),
  o(3, "sophie.krueger@example.com", "Sophie", "Krüger", "München", "80331", "fulfilled", [{ sku: "DEMO-VD3-01", qty: 1 }, { sku: "DEMO-ZN-01", qty: 1 }], "2026-11-07", "DHL"),
  o(4, "elias.hoffmann@example.com", "Elias", "Hoffmann", "Leipzig", "04109", "fulfilled", [{ sku: "DEMO-FE-01", qty: 1 }], "2026-11-10", "Hermes"),
  o(5, "marie.schulz@example.com", "Marie", "Schulz", "Berlin", "10115", "fulfilled", [{ sku: "DEMO-B12-01", qty: 2 }], "2026-11-12", "DHL"),
  o(6, "noah.richter@example.com", "Noah", "Richter", "Stuttgart", "70173", "fulfilled", [{ sku: "DEMO-SE-01", qty: 1 }, { sku: "DEMO-MAG-01", qty: 1 }], "2026-11-14", "DPD"),
  o(7, "emilia.neumann@example.com", "Emilia", "Neumann", "Bremen", "28195", "fulfilled", [{ sku: "DEMO-CA-01", qty: 1 }], "2026-11-17", "DHL"),
  o(8, "paul.schwarz@example.com", "Paul", "Schwarz", "Dresden", "01067", "fulfilled", [{ sku: "DEMO-KREA-01", qty: 1 }, { sku: "DEMO-ZN-01", qty: 1 }], "2026-11-19", "Hermes"),
  o(9, "hannah.zimmermann@example.com", "Hannah", "Zimmermann", "Frankfurt am Main", "60311", "unfulfilled", [{ sku: "DEMO-VD3-01", qty: 2 }], "2026-11-25"),
  o(10, "ben.braun@example.com", "Ben", "Braun", "Düsseldorf", "40213", "unfulfilled", [{ sku: "DEMO-MAG-01", qty: 1 }], "2026-11-26"),
  o(11, "mia.hartmann@example.com", "Mia", "Hartmann", "Nürnberg", "90402", "unfulfilled", [{ sku: "DEMO-FE-01", qty: 1 }, { sku: "DEMO-B12-01", qty: 1 }], "2026-11-27"),
  o(12, "felix.lange@example.com", "Felix", "Lange", "Hannover", "30159", "unfulfilled", [{ sku: "DEMO-SE-01", qty: 2 }], "2026-11-28"),
  o(13, "lea.werner@example.com", "Lea", "Werner", "Münster", "48143", "unfulfilled", [{ sku: "DEMO-CA-01", qty: 1 }, { sku: "DEMO-VD3-01", qty: 1 }], "2026-11-29"),
  o(14, "luis.krause@example.com", "Luis", "Krause", "Bonn", "53111", "cancelled", [{ sku: "DEMO-KREA-01", qty: 1 }], "2026-11-20"),
  o(15, "clara.meier@example.com", "Clara", "Meier", "Mainz", "55116", "refunded", [{ sku: "DEMO-ZN-01", qty: 1 }], "2026-11-15"),
  // the email intake can be tested end to end with these two
  o(16, HERONE_TEST_EMAIL, "Mira", "Test", "Berlin", "10117", "fulfilled", [{ sku: "DEMO-MAG-01", qty: 1 }, { sku: "DEMO-VD3-01", qty: 1 }], "2026-11-21", "DHL"),
  o(17, HERONE_TEST_EMAIL, "Mira", "Test", "Berlin", "10117", "unfulfilled", [{ sku: "DEMO-KREA-01", qty: 1 }], "2026-11-30"),
];

