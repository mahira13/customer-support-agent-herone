// Shopify Admin API (dev store, made-up data from scripts/shopify-seed.ts). Tested in tests/shopify.test.ts.
//
// The order source whenever SHOPIFY_STORE_DOMAIN, SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET are set; without them
// the JSON demo data (data/herone/orders.json). ORDER_SOURCE=demo forces the demo data: the eval runs do that, so runs
// stay comparable. Server only: auth is the client-credentials grant, the token lives in this module's memory
// (cached below 24 h), is never logged and never part of a result that goes to the browser.

import type { Order, Product } from "./types";

export const SHOPIFY_API_VERSION = process.env.SHOPIFY_API_VERSION || "2026-10";
const TIMEOUT_MS = () => Number(process.env.SHOPIFY_TIMEOUT_MS || 10_000);

/** Shopify could not be reached or refused us (network, timeout, 5xx, auth). The agent then works without the order. */
export class ShopifyUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShopifyUnavailableError";
  }
}

export function shopifyConfigured(): boolean {
  return Boolean(process.env.SHOPIFY_STORE_DOMAIN && process.env.SHOPIFY_CLIENT_ID && process.env.SHOPIFY_CLIENT_SECRET);
}

/** Shopify credentials set and not forced to the demo data (ORDER_SOURCE=demo). Otherwise: the JSON demo data. */
export function useShopify(): boolean {
  return shopifyConfigured() && process.env.ORDER_SOURCE !== "demo";
}

/** Longest time a token is kept (Shopify gives 86399 s): always below 24 h, and one minute before Shopify's expiry. */
export const TOKEN_MAX_CACHE_S = 23 * 3600;

const shopDomain = () => (process.env.SHOPIFY_STORE_DOMAIN || "").replace(/^https?:\/\//, "").replace(/\/$/, "");

let token: { value: string; until: number } | null = null;
/** Test-only: forget the cached token. */
export function resetShopifyToken() {
  token = null;
}

async function timedFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS()) });
  } catch (err) {
    throw new ShopifyUnavailableError(`Shopify nicht erreichbar: ${err instanceof Error ? err.name : "Fehler"}`);
  }
}

async function accessToken(): Promise<string> {
  if (token && Date.now() < token.until) return token.value;
  const res = await timedFetch(`https://${shopDomain()}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: process.env.SHOPIFY_CLIENT_ID || "",
      client_secret: process.env.SHOPIFY_CLIENT_SECRET || "",
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new ShopifyUnavailableError(`Shopify-Token abgelehnt (HTTP ${res.status})`);
  // at most 23 h, and one minute before Shopify's own expiry
  const ttl = Math.min(TOKEN_MAX_CACHE_S, Math.max(0, Number(data.expires_in ?? 3600) - 60));
  token = { value: data.access_token, until: Date.now() + ttl * 1000 };
  return token.value;
}

export type GqlError = { message: string; path?: (string | number)[]; extensions?: { code?: string } };

/** One GraphQL call. Network, timeout, 5xx and 401/403 throw ShopifyUnavailableError. Field errors are returned. */
export async function shopifyGraphQL<T = Record<string, unknown>>(query: string, variables?: Record<string, unknown>): Promise<{ data: T | null; errors: GqlError[] }> {
  const res = await timedFetch(`https://${shopDomain()}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-shopify-access-token": await accessToken() },
    body: JSON.stringify({ query, variables }),
  });
  if (res.status === 401 || res.status === 403 || res.status >= 500) throw new ShopifyUnavailableError(`Shopify HTTP ${res.status}`);
  const json = await res.json().catch(() => null);
  if (!json) throw new ShopifyUnavailableError("Shopify: keine gültige Antwort");
  return { data: json.data ?? null, errors: json.errors ?? [] };
}

// ---------------- orders → the agent's Order type ----------------

const ORDER_FIELDS = `
  name email createdAt cancelledAt displayFinancialStatus displayFulfillmentStatus
  customer { displayName email }
  shippingAddress { name }
  fulfillments(first: 5) { trackingInfo(first: 1) { number company } }
  trackingNumber: metafield(namespace: "demo_seed", key: "tracking_number") { value }
  trackingCompany: metafield(namespace: "demo_seed", key: "carrier") { value }
  lineItems(first: 20) { nodes { sku title quantity product { title description kb: metafield(namespace: "demo_seed", key: "kb_product_id") { value } } } }
`;

export type ShopifyOrderNode = {
  name: string;
  email: string | null;
  createdAt: string;
  cancelledAt: string | null;
  displayFinancialStatus: string | null;
  displayFulfillmentStatus: string | null;
  customer: { displayName: string | null; email: string | null } | null;
  shippingAddress: { name: string | null } | null;
  fulfillments: { trackingInfo: { number: string | null; company: string | null }[] }[] | null;
  trackingNumber: { value: string } | null;
  trackingCompany: { value: string } | null;
  lineItems: { nodes: { sku: string | null; title: string; quantity: number; product: { title: string; description: string; kb?: { value: string } | null } | null }[] };
};

/** Shopify order → Order. Customer fields may be null (no customer scope / no customer): then the order email and address. */
export function mapShopifyOrder(o: ShopifyOrderNode): Order {
  const tracking = o.fulfillments?.flatMap((f) => f.trackingInfo).find((t) => t.number);
  const status = o.cancelledAt
    ? "cancelled"
    : o.displayFinancialStatus === "REFUNDED"
      ? "refunded"
      : o.displayFulfillmentStatus === "FULFILLED"
        ? "shipped"
        : "processing";
  return {
    order_number: o.name,
    channel: "shopify",
    customer_email: (o.email || o.customer?.email || "").toLowerCase(),
    customer_name: o.customer?.displayName || o.shippingAddress?.name || "",
    created_at: o.createdAt.slice(0, 10),
    status,
    // real fulfillment first; the seed stores the made-up number in a metafield when it cannot create fulfillments
    carrier: tracking?.company ?? o.trackingCompany?.value ?? null,
    tracking_number: tracking?.number ?? o.trackingNumber?.value ?? null,
    invoice_url: null,
    items: o.lineItems.nodes.map((l) => ({ sku: l.sku || l.title, qty: l.quantity, batch: null })),
    subscription: null,
  };
}

/** Products of the order's line items (title and description from Shopify) for the agent's context. */
export function productsOfShopifyOrder(o: ShopifyOrderNode): Product[] {
  return o.lineItems.nodes.map((l) => ({
    sku: l.sku || l.title,
    brand: "demo",
    name: l.product?.title || l.title,
    type: "food_supplement",
    usage_note: l.product?.description || "",
    ...(l.product?.kb?.value ? { kb_product_id: l.product.kb.value } : {}),
  })) as Product[];
}

const ORDERS_QUERY = `query($q: String!) { orders(first: 5, query: $q, sortKey: CREATED_AT, reverse: true) { nodes { ${ORDER_FIELDS} } } }`;

async function ordersWhere(q: string): Promise<ShopifyOrderNode[]> {
  const { data, errors } = await shopifyGraphQL<{ orders: { nodes: ShopifyOrderNode[] } }>(ORDERS_QUERY, { q });
  // Field errors (e.g. ACCESS_DENIED on customer) still come with data; only no data at all is a failure.
  if (!data?.orders) throw new ShopifyUnavailableError(`Shopify-Abfrage fehlgeschlagen: ${errors.map((e) => e.extensions?.code ?? e.message).join(", ")}`);
  return data.orders.nodes;
}

/** Order by its number as the customer writes it ("#200101"). */
export async function findShopifyOrder(orderNumber: string): Promise<ShopifyOrderNode | null> {
  const name = orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`;
  const nodes = await ordersWhere(`name:${JSON.stringify(name)} status:any`);
  return nodes.find((n) => n.name === name) ?? null;
}

/** Newest order of an email address. */
export async function findLatestShopifyOrderByEmail(email: string): Promise<ShopifyOrderNode | null> {
  if (!email.trim()) return null;
  const nodes = await ordersWhere(`email:${JSON.stringify(email.trim().toLowerCase())} status:any`);
  return nodes.find((n) => mapShopifyOrder(n).customer_email === email.trim().toLowerCase()) ?? null;
}
