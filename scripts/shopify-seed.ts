// Fills the Shopify dev store with made-up demo data. Safe to run twice: everything carries the tag "demo-seed",
// and what already exists is skipped (products by handle, orders by sourceIdentifier).
//
//   npx tsx scripts/shopify-seed.ts            create what is missing
//   npx tsx scripts/shopify-seed.ts --dry-run  only show what would be created
//
// No emails: orderCreate with sendReceipt / sendFulfillmentReceipt = false, orderCancel with notifyCustomer = false.
// Inventory is not tracked (inventoryItem.tracked = false, inventoryBehaviour BYPASS).
// Tracking: "fulfilled" orders are created with fulfillmentStatus FULFILLED (Shopify creates one real fulfillment),
// then the made-up tracking number + carrier is written onto that fulfillment (fulfillmentTrackingInfoUpdate,
// notifyCustomer false). A fulfilled order without a fulfillment gets one from its open fulfillment orders
// (fulfillmentCreate, notifyCustomer false). Scopes: write_merchant_managed_fulfillment_orders (+ read_…).
// The same number also stays in order metafields (namespace demo_seed): the lookup's fallback.
// The access token is never printed.
import "./load-env";
import { shopifyConfigured, shopifyGraphQL, type GqlError } from "../lib/shopify";
import { kbProductFor, ORDERS, PRODUCTS, type OrderSeed, type ProductSeed } from "../lib/shopify-demo-data";

const TAG = "demo-seed";
const DRY = process.argv.includes("--dry-run");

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
  const existing = await gql<{ products: { nodes: { id: string; handle: string; title: string; kb: { value: string } | null; variants: { nodes: { id: string; sku: string | null; price: string }[] } }[] } }>(
    `{ products(first: 50, query: "tag:${TAG}") { nodes { id handle title kb: metafield(namespace: "demo_seed", key: "kb_product_id") { value } variants(first: 1) { nodes { id sku price } } } } }`,
  );
  const byHandle = new Map(existing.products.nodes.map((p) => [p.handle, p]));
  const variants = new Map<string, { variantId: string; price: string; title: string }>();

  for (const p of PRODUCTS) {
    const have = byHandle.get(p.handle);
    if (have) {
      console.log(`  Produkt ${p.title}: schon da, übersprungen`);
      variants.set(p.sku, { variantId: have.variants.nodes[0].id, price: p.price, title: p.title });
      await linkKnowledge(have.id, p, have.kb?.value ?? null);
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
    await linkKnowledge(product.id, p, null);
  }
  return variants;
}

/**
 * Product metafield demo_seed.kb_product_id = the knowledge-base product (lib/shopify-demo-data.ts kbProductFor).
 * Only written if missing or different. No knowledge-base product for the ingredient: no metafield.
 */
async function linkKnowledge(productId: string, p: ProductSeed, current: string | null) {
  const kb = kbProductFor(p.main_ingredient);
  if (!kb) {
    console.log(`    Wissensbasis: kein Produkt mit ${p.main_ingredient} in claims.json, nicht verknüpft`);
    return;
  }
  if (current === kb) return;
  if (DRY) {
    console.log(`    Wissensbasis: würde ${kb} verknüpfen`);
    return;
  }
  const res = await gql<{ metafieldsSet: { userErrors: { field: string[]; message: string }[] } }>(
    `mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { field message } } }`,
    { m: [{ ownerId: productId, namespace: "demo_seed", key: "kb_product_id", type: "single_line_text_field", value: kb }] },
  );
  userErrors(`metafieldsSet ${p.handle}`, res.metafieldsSet.userErrors);
  console.log(`    Wissensbasis: ${kb} verknüpft`);
}

// ---------------- orders ----------------

let customerUpsert = true; // falls back to email + address names if the app may not write customers

function orderInput(s: OrderSeed, variants: Map<string, { variantId: string; price: string; title: string }>) {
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
    ...(s.kind === "fulfilled" ? { fulfillmentStatus: "FULFILLED" } : {}),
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

async function createOrder(s: OrderSeed, variants: Map<string, { variantId: string; price: string; title: string }>) {
  const run = () =>
    shopifyGraphQL<{ orderCreate: { order: { id: string; name: string } | null; userErrors: { field: string[]; message: string }[] } }>(
      `mutation($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) { orderCreate(order: $order, options: $options) { order { id name } userErrors { field message } } }`,
      { order: orderInput(s, variants), options: NO_EMAILS },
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
async function createOrderThrottled(s: OrderSeed, variants: Map<string, { variantId: string; price: string; title: string }>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await createOrder(s, variants);
    } catch (err) {
      if (attempt >= 6 || !/too many attempts/i.test(String(err))) throw err;
      console.log(`  Shopify-Limit erreicht, warte 60 s (Versuch ${attempt}) …`);
      await sleep(60_000);
    }
  }
}

type Tracking = { number: string | null; company: string | null };
type OrderFulfillment = {
  fulfillments: { id: string; trackingInfo: Tracking[] }[];
  fulfillmentOrders: { nodes: { id: string; status: string }[] };
};

/**
 * Puts the seed's made-up tracking on the order's real fulfillment. Never notifies the customer.
 * Returns what it did, for the log.
 */
async function ensureTracking(orderId: string, name: string, s: OrderSeed): Promise<string> {
  if (s.kind !== "fulfilled" || !s.tracking || !s.carrier) return "";
  const d = await gql<{ order: OrderFulfillment }>(
    `query($id: ID!) { order(id: $id) { fulfillments(first: 5) { id trackingInfo(first: 1) { number company } } fulfillmentOrders(first: 5) { nodes { id status } } } }`,
    { id: orderId },
  );
  const tracking = { number: s.tracking, company: s.carrier };
  const f = d.order.fulfillments[0];
  if (f) {
    const now = f.trackingInfo[0];
    if (now?.number === s.tracking && now?.company === s.carrier) return "Sendungsnummer schon da";
    if (DRY) return "Sendungsnummer würde gesetzt";
    const r = await gql<{ fulfillmentTrackingInfoUpdate: { userErrors: { field: string[]; message: string }[] } }>(
      `mutation($id: ID!, $t: FulfillmentTrackingInput!) { fulfillmentTrackingInfoUpdate(fulfillmentId: $id, trackingInfoInput: $t, notifyCustomer: false) { userErrors { field message } } }`,
      { id: f.id, t: tracking },
    );
    userErrors(`fulfillmentTrackingInfoUpdate ${name}`, r.fulfillmentTrackingInfoUpdate.userErrors);
    return "Sendungsnummer gesetzt (ohne Kundenmail)";
  }
  const open = d.order.fulfillmentOrders.nodes.filter((n) => n.status === "OPEN" || n.status === "IN_PROGRESS");
  if (!open.length) return "keine Lieferung und kein offener Fulfillment-Auftrag, Sendungsnummer nur im Metafeld";
  if (DRY) return "Lieferung mit Sendungsnummer würde angelegt";
  const r = await gql<{ fulfillmentCreate: { userErrors: { field: string[]; message: string }[] } }>(
    `mutation($f: FulfillmentInput!) { fulfillmentCreate(fulfillment: $f) { fulfillment { id } userErrors { field message } } }`,
    { f: { lineItemsByFulfillmentOrder: open.map((n) => ({ fulfillmentOrderId: n.id })), trackingInfo: tracking, notifyCustomer: false } },
  );
  userErrors(`fulfillmentCreate ${name}`, r.fulfillmentCreate.userErrors);
  return "Lieferung mit Sendungsnummer angelegt (ohne Kundenmail)";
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
  const result: { seed: OrderSeed; name: string }[] = [];
  for (const s of ORDERS) {
    let order = have.get(s.id);
    if (order) {
      console.log(`  Bestellung ${order.name} (${s.kind}): schon da, übersprungen`);
    } else if (DRY) {
      console.log(`  Bestellung ${s.name} (${s.kind}, ${s.email}): würde angelegt`);
      continue;
    } else {
      const created = await createOrderThrottled(s, variants);
      order = { id: created.id, name: created.name, sourceIdentifier: s.id, cancelledAt: null };
      console.log(`  Bestellung ${created.name} (${s.kind}, ${s.email.endsWith("@example.com") ? "example.com" : "+herone"}): angelegt`);
    }
    if (s.kind === "cancelled" && !order.cancelledAt && !DRY) {
      await cancelOrder(order.id, order.name);
      console.log(`  Bestellung ${order.name}: storniert (ohne Kundenmail)`);
    }
    const done = await ensureTracking(order.id, order.name, s);
    if (done) console.log(`  Bestellung ${order.name}: ${done}`);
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
