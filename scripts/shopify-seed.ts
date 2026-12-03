// Fills the Shopify dev store with made-up demo data. Safe to run twice: everything carries the tag "demo-seed",
// and what already exists is skipped (products by handle, orders by sourceIdentifier).
//
//   npx tsx scripts/shopify-seed.ts            create what is missing
//   npx tsx scripts/shopify-seed.ts --dry-run  only show what would be created
//
// No emails: orderCreate with sendReceipt / sendFulfillmentReceipt = false, orderCancel with notifyCustomer = false.
// Inventory is not tracked (inventoryItem.tracked = false, inventoryBehaviour BYPASS).
// The app has no read_locations scope, so it cannot create real fulfillments: "fulfilled" orders get
// fulfillmentStatus FULFILLED and the made-up tracking number + carrier in order metafields (namespace demo_seed).
// If locations are readable, a real fulfillment with tracking is created instead.
// The access token is never printed.
import "./load-env";
import { shopifyConfigured, shopifyGraphQL, type GqlError } from "../lib/shopify";

const TAG = "demo-seed";
const DRY = process.argv.includes("--dry-run");

// ---------------- data (all made up) ----------------

type ProductSeed = { handle: string; title: string; sku: string; price: string; description: string };
// Ingredients from data/herone/claims.json, so the claims check can match them. No HER ONE names or texts.
export const PRODUCTS: ProductSeed[] = [
  { handle: "demo-seed-magnesium-pulver", title: "Demo Magnesium Citrat Pulver", sku: "DEMO-MAG-01", price: "19.90", description: "Demo-Produkt mit erfundenen Daten. Pulver mit Magnesiumcitrat, 300 mg Magnesium je Tagesportion (1 Messlöffel). 30 Portionen." },
  { handle: "demo-seed-vitamin-d3-tropfen", title: "Demo Vitamin D3 Tropfen", sku: "DEMO-VD3-01", price: "14.90", description: "Demo-Produkt mit erfundenen Daten. Tropfen in MCT-Öl, 1000 I.E. Vitamin D je Tropfen. 50 ml." },
  { handle: "demo-seed-zink-kapseln", title: "Demo Zink Kapseln", sku: "DEMO-ZN-01", price: "12.50", description: "Demo-Produkt mit erfundenen Daten. 90 Kapseln mit je 10 mg Zink aus Zinkbisglycinat." },
  { handle: "demo-seed-kreatin-pulver", title: "Demo Kreatin Monohydrat", sku: "DEMO-KREA-01", price: "24.90", description: "Demo-Produkt mit erfundenen Daten. Reines Kreatin-Monohydrat, 3 g je Tagesportion. 500 g." },
  { handle: "demo-seed-eisen-vitamin-c", title: "Demo Eisen + Vitamin C Kapseln", sku: "DEMO-FE-01", price: "13.90", description: "Demo-Produkt mit erfundenen Daten. 60 Kapseln mit je 14 mg Eisen und 40 mg Vitamin C." },
  { handle: "demo-seed-b12-lutschtabletten", title: "Demo Vitamin B12 Lutschtabletten", sku: "DEMO-B12-01", price: "11.90", description: "Demo-Produkt mit erfundenen Daten. 120 Lutschtabletten mit je 500 µg Vitamin B12, Kirschgeschmack." },
  { handle: "demo-seed-selen-kapseln", title: "Demo Selen Kapseln", sku: "DEMO-SE-01", price: "9.90", description: "Demo-Produkt mit erfundenen Daten. 90 Kapseln mit je 55 µg Selen." },
  { handle: "demo-seed-calcium-vitamin-d", title: "Demo Calcium + Vitamin D Tabletten", sku: "DEMO-CA-01", price: "10.90", description: "Demo-Produkt mit erfundenen Daten. 60 Tabletten mit je 400 mg Calcium und 5 µg Vitamin D." },
];

type Kind = "fulfilled" | "unfulfilled" | "cancelled" | "refunded";
type OrderSeed = {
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

// ---------------- helpers ----------------

const codes = (errors: GqlError[]) => errors.map((e) => e.extensions?.code ?? e.message).join(", ");

async function gql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const { data, errors } = await shopifyGraphQL<T>(query, variables);
  if (!data) throw new Error(`GraphQL: ${codes(errors)}`);
  return data;
}

function userErrors(label: string, errs: { field?: string[] | null; message: string }[] | undefined) {
  if (errs?.length) throw new Error(`${label}: ${errs.map((e) => `${(e.field ?? []).join(".")} ${e.message}`).join("; ")}`);
}

// ---------------- products ----------------

async function seedProducts(): Promise<Map<string, { variantId: string; price: string; title: string }>> {
  const existing = await gql<{ products: { nodes: { handle: string; title: string; variants: { nodes: { id: string; sku: string | null; price: string }[] } }[] } }>(
    `{ products(first: 50, query: "tag:${TAG}") { nodes { handle title variants(first: 1) { nodes { id sku price } } } } }`,
  );
  const byHandle = new Map(existing.products.nodes.map((p) => [p.handle, p]));
  const variants = new Map<string, { variantId: string; price: string; title: string }>();

  for (const p of PRODUCTS) {
    const have = byHandle.get(p.handle);
    if (have) {
      console.log(`  Produkt ${p.title}: schon da, übersprungen`);
      variants.set(p.sku, { variantId: have.variants.nodes[0].id, price: p.price, title: p.title });
      continue;
    }
    if (DRY) {
      console.log(`  Produkt ${p.title}: würde angelegt (${p.price} EUR)`);
      continue;
    }
    const created = await gql<{ productCreate: { product: { id: string; variants: { nodes: { id: string }[] } } | null; userErrors: { field: string[]; message: string }[] } }>(
      `mutation($product: ProductCreateInput!) { productCreate(product: $product) { product { id variants(first: 1) { nodes { id } } } userErrors { field message } } }`,
      {
        product: {
          title: p.title, handle: p.handle, vendor: "Demo Labor (erfunden)", productType: "Nahrungsergänzungsmittel (Demo)",
          descriptionHtml: `<p>${p.description}</p>`, tags: [TAG, "Demo"], status: "ACTIVE",
        },
      },
    );
    userErrors(`productCreate ${p.handle}`, created.productCreate.userErrors);
    const product = created.productCreate.product!;
    const variantId = product.variants.nodes[0].id;
    const upd = await gql<{ productVariantsBulkUpdate: { userErrors: { field: string[]; message: string }[] } }>(
      `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) { productVariantsBulkUpdate(productId: $productId, variants: $variants) { userErrors { field message } } }`,
      { productId: product.id, variants: [{ id: variantId, price: p.price, inventoryItem: { sku: p.sku, tracked: false } }] },
    );
    userErrors(`productVariantsBulkUpdate ${p.handle}`, upd.productVariantsBulkUpdate.userErrors);
    variants.set(p.sku, { variantId, price: p.price, title: p.title });
    console.log(`  Produkt ${p.title}: angelegt (${p.price} EUR, Bestand nicht verfolgt)`);
  }
  return variants;
}

// ---------------- orders ----------------

async function locationId(): Promise<string | null> {
  const { data, errors } = await shopifyGraphQL<{ locations: { nodes: { id: string }[] } }>(`{ locations(first: 1) { nodes { id } } }`);
  if (errors.length || !data?.locations?.nodes.length) {
    console.log(`  Standorte nicht lesbar (${codes(errors) || "keine"}): Sendungsnummer kommt in Metafelder (demo_seed).`);
    return null;
  }
  return data.locations.nodes[0].id;
}

let customerUpsert = true; // falls back to email + address names if the app may not write customers

function orderInput(s: OrderSeed, variants: Map<string, { variantId: string; price: string; title: string }>, location: string | null) {
  const address = { firstName: s.first, lastName: s.last, address1: "Musterstraße 1", city: s.city, zip: s.zip, countryCode: "DE" };
  const paid = s.kind !== "cancelled";
  return {
    name: s.name,
    email: s.email,
    sourceIdentifier: s.id,
    currency: "EUR",
    processedAt: `${s.date}T10:00:00Z`,
    tags: [TAG],
    note: "Demo-Bestellung mit erfundenen Daten (scripts/shopify-seed.ts).",
    financialStatus: s.kind === "refunded" ? "REFUNDED" : paid ? "PAID" : "PENDING",
    ...(s.kind === "fulfilled" && !location ? { fulfillmentStatus: "FULFILLED" } : {}),
    ...(s.kind === "fulfilled" && location
      ? { fulfillment: { locationId: location, notifyCustomer: false, trackingNumber: s.tracking, trackingCompany: s.carrier } }
      : {}),
    shippingAddress: address,
    billingAddress: address,
    ...(customerUpsert ? { customer: { toUpsert: { email: s.email, firstName: s.first, lastName: s.last, tags: [TAG] } } } : {}),
    lineItems: s.items.map((i) => {
      const v = variants.get(i.sku)!;
      return { variantId: v.variantId, quantity: i.qty, priceSet: { shopMoney: { amount: v.price, currencyCode: "EUR" } } };
    }),
    metafields: s.tracking
      ? [
          { namespace: "demo_seed", key: "tracking_number", type: "single_line_text_field", value: s.tracking },
          { namespace: "demo_seed", key: "carrier", type: "single_line_text_field", value: s.carrier },
        ]
      : [],
  };
}

const NO_EMAILS = { sendReceipt: false, sendFulfillmentReceipt: false, inventoryBehaviour: "BYPASS" };

async function createOrder(s: OrderSeed, variants: Map<string, { variantId: string; price: string; title: string }>, location: string | null) {
  const run = () =>
    shopifyGraphQL<{ orderCreate: { order: { id: string; name: string } | null; userErrors: { field: string[]; message: string }[] } }>(
      `mutation($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) { orderCreate(order: $order, options: $options) { order { id name } userErrors { field message } } }`,
      { order: orderInput(s, variants, location), options: NO_EMAILS },
    );
  let { data, errors } = await run();
  const denied = errors.some((e) => e.extensions?.code === "ACCESS_DENIED") || data?.orderCreate.userErrors.some((e) => /customer/i.test(`${e.field} ${e.message}`) && /access|permission|denied/i.test(e.message));
  if (customerUpsert && denied) {
    customerUpsert = false;
    console.log("  Kunde anlegen nicht erlaubt (kein write_customers): Bestellungen nur mit E-Mail und Name in der Adresse.");
    ({ data, errors } = await run());
  }
  if (!data) throw new Error(`orderCreate ${s.name}: ${codes(errors)}`);
  userErrors(`orderCreate ${s.name}`, data.orderCreate.userErrors);
  return data.orderCreate.order!;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Dev stores allow only a few orderCreate calls per minute ("Too many attempts"): wait a minute and try again. */
async function createOrderThrottled(s: OrderSeed, variants: Map<string, { variantId: string; price: string; title: string }>, location: string | null) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await createOrder(s, variants, location);
    } catch (err) {
      if (attempt >= 6 || !/too many attempts/i.test(String(err))) throw err;
      console.log(`  Shopify-Limit erreicht, warte 60 s (Versuch ${attempt}) …`);
      await sleep(60_000);
    }
  }
}

async function cancelOrder(id: string, name: string) {
  const { data, errors } = await shopifyGraphQL<{ orderCancel: { orderCancelUserErrors: { field: string[]; message: string }[] } }>(
    `mutation($orderId: ID!) { orderCancel(orderId: $orderId, reason: CUSTOMER, restock: false, notifyCustomer: false, refundMethod: { originalPaymentMethodsRefund: false }, staffNote: "Demo: storniert") { orderCancelUserErrors { field message } } }`,
    { orderId: id },
  );
  if (!data) throw new Error(`orderCancel ${name}: ${codes(errors)}`);
  userErrors(`orderCancel ${name}`, data.orderCancel.orderCancelUserErrors);
}

type Existing = { id: string; name: string; sourceIdentifier: string | null; cancelledAt: string | null };

async function existingOrders(): Promise<Map<string, Existing>> {
  const d = await gql<{ orders: { nodes: Existing[] } }>(`{ orders(first: 100, query: "tag:${TAG} status:any") { nodes { id name sourceIdentifier cancelledAt } } }`);
  return new Map(d.orders.nodes.filter((n) => n.sourceIdentifier).map((n) => [n.sourceIdentifier!, n]));
}

async function seedOrders(variants: Map<string, { variantId: string; price: string; title: string }>) {
  const have = await existingOrders();
  const location = await locationId();
  const result: { seed: OrderSeed; name: string }[] = [];
  for (const s of ORDERS) {
    let order = have.get(s.id);
    if (order) {
      console.log(`  Bestellung ${order.name} (${s.kind}): schon da, übersprungen`);
    } else if (DRY) {
      console.log(`  Bestellung ${s.name} (${s.kind}, ${s.email}): würde angelegt`);
      continue;
    } else {
      const created = await createOrderThrottled(s, variants, location);
      order = { id: created.id, name: created.name, sourceIdentifier: s.id, cancelledAt: null };
      console.log(`  Bestellung ${created.name} (${s.kind}, ${s.email.endsWith("@example.com") ? "example.com" : "+herone"}): angelegt`);
    }
    if (s.kind === "cancelled" && !order.cancelledAt && !DRY) {
      await cancelOrder(order.id, order.name);
      console.log(`  Bestellung ${order.name}: storniert (ohne Kundenmail)`);
    }
    result.push({ seed: s, name: order.name });
  }
  return result;
}

async function main() {
  if (!shopifyConfigured()) {
    console.error("SHOPIFY_STORE_DOMAIN, SHOPIFY_CLIENT_ID und SHOPIFY_CLIENT_SECRET fehlen in .env.");
    process.exit(1);
  }
  console.log(DRY ? "Probelauf, nichts wird angelegt." : "Lege Demo-Daten an (Tag demo-seed). Keine E-Mails.");
  console.log("Produkte:");
  const variants = await seedProducts();
  if (DRY && variants.size < PRODUCTS.length) {
    console.log("Bestellungen: brauchen die Produkte, im Probelauf nur gezählt:", ORDERS.length);
    return;
  }
  console.log("Bestellungen:");
  const orders = await seedOrders(variants);
  console.log("\nBestellnummern im Dev-Store:");
  for (const { seed, name } of orders) console.log(`  ${name}  ${seed.kind.padEnd(11)}  ${seed.email}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
