// Data access layer. In this prototype it reads JSON files.
// In production these functions would call the Shopify Admin API, Amazon SP-API
// and the in-house ERP. The rest of the pipeline does not need to change.

import ordersJson from "@/data/orders.json";
import productsJson from "@/data/products.json";
import batchesJson from "@/data/batches.json";
import ticketsJson from "@/data/tickets.json";
import heroneOrdersJson from "@/data/herone/orders.json";
import heroneProductsJson from "@/data/herone/products.json";
import heroneTicketsJson from "@/tests/herone_tickets.json";
import heroneMessyJson from "@/tests/herone_messy.json";
import { brandId } from "./brand";
import { withKnowledge } from "./knowledge";
import { findLatestShopifyOrderByEmail, findShopifyOrder, mapShopifyOrder, productsOfShopifyOrder, ShopifyUnavailableError, useShopify } from "./shopify";
import type { Batch, Context, Order, Product, Ticket } from "./types";

// One data set per brand (see lib/brand.ts). HER ONE has no batch certificates.
const DATA = {
  maorika: {
    orders: ordersJson as Order[],
    products: productsJson as Product[],
    batches: batchesJson as Batch[],
    tickets: ticketsJson as Ticket[],
    // Shopify order numbers (MA-12345 / NE-12345) and Amazon order ids (123-1234567-1234567)
    orderPatterns: [/\b(?:MA|NE)-\d{5}\b/gi, /\b\d{3}-\d{7}-\d{7}\b/g],
  },
  herone: {
    orders: heroneOrdersJson as Order[],
    products: heroneProductsJson as Product[],
    batches: [] as Batch[],
    tickets: heroneTicketsJson as Ticket[],
    // Shopify order numbers as HER ONE writes them: #123456
    orderPatterns: [/#\d{6}\b/g],
  },
};
const d = () => DATA[brandId()];

export function listTickets(): Ticket[] {
  return d().tickets;
}

/** The messy test set (forwarded threads, HTML, English, …). Kept apart from the examples. HER ONE only. */
export type MessyTicket = Ticket & { messy_kind: string; topic: string; why_expected: string };
export function listMessyTickets(): MessyTicket[] {
  return brandId() === "herone" ? (heroneMessyJson as MessyTicket[]) : [];
}

export function getTicket(id: string): Ticket | undefined {
  return d().tickets.find((t) => t.id === id);
}
// Batch ids like M550-2409, SK-2608-B, SKK-2607
const BATCH_PATTERN = /\b[A-Z]{1,4}\d{0,4}-\d{4}(?:-[A-Z])?\b/g;

export function extractOrderNumbers(text: string): string[] {
  const found = d().orderPatterns.flatMap((p) => text.match(p) ?? []);
  return [...new Set(found.map((s) => s.toUpperCase()))];
}

export function extractBatchIds(text: string): string[] {
  return [...new Set(text.match(BATCH_PATTERN) ?? [])];
}

export function findOrder(orderNumber: string): Order | undefined {
  return d().orders.find((o) => o.order_number.toUpperCase() === orderNumber.toUpperCase());
}

export function findLatestOrderByEmail(email: string): Order | undefined {
  return d().orders
    .filter((o) => o.customer_email.toLowerCase() === email.toLowerCase())
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
}

export function findBatch(id: string): Batch | undefined {
  return d().batches.find((b) => b.batch === id);
}

export function findProduct(sku: string): Product | undefined {
  return d().products.find((p) => p.sku === sku);
}

/**
 * Step 2 of the pipeline. Deliberately plain code, not AI:
 * facts like order status or tracking numbers must never be guessed by a model.
 */
export function buildContext(ticket: Ticket): Context {
  const text = `${ticket.subject}\n${ticket.body}`;

  let order: Order | null = null;
  let order_found_by: Context["order_found_by"] = null;
  let order_owner_mismatch = false;
  for (const nr of extractOrderNumbers(text)) {
    const o = findOrder(nr);
    if (!o) continue;
    // Anyone can type an order number. Only attach it (name, tracking, …) if the sender owns it,
    // otherwise a stranger would get another customer's data in the reply.
    if (o.customer_email.toLowerCase() !== ticket.from_email.toLowerCase()) {
      order_owner_mismatch = true;
      continue;
    }
    order = o;
    order_found_by = "order_number";
    break;
  }
  if (!order) {
    const o = findLatestOrderByEmail(ticket.from_email);
    if (o) {
      order = o;
      order_found_by = "email";
    }
  }

  let batch: Batch | null = null;
  for (const id of extractBatchIds(text)) {
    const b = findBatch(id);
    if (b) {
      batch = b;
      break;
    }
  }

  const skus = new Set<string>(order?.items.map((i) => i.sku) ?? []);
  if (batch) skus.add(batch.sku);
  const relevant = [...skus].map(findProduct).filter((p): p is Product => Boolean(p));

  return { order, order_found_by, products: relevant.length ? relevant : d().products, batch, order_owner_mismatch, order_source: "demo" };
}

/** Status reason when ORDER_SOURCE=shopify and Shopify does not answer. */
export const SHOP_UNAVAILABLE = "Shop nicht erreichbar, Bestelldaten fehlen";

/**
 * Step 2: with SHOPIFY_* set, orders come from the Shopify dev store (lib/shopify.ts), otherwise from the JSON demo
 * data (buildContext). Same email check: an order is only attached if the sender owns it.
 * Shopify not reachable: no order (no switch to the demo data: those are other made-up customers),
 * shop_unavailable = true, and the ticket is never ready to send.
 */
export async function buildContextAsync(ticket: Ticket): Promise<Context> {
  if (!useShopify()) return buildContext(ticket);
  const text = `${ticket.subject}\n${ticket.body}`;
  const base = { products: d().products, batch: null, order_source: "shopify" as const };
  try {
    let mismatch = false;
    for (const nr of extractOrderNumbers(text)) {
      const node = await findShopifyOrder(nr);
      if (!node) continue;
      const order = mapShopifyOrder(node);
      if (order.customer_email !== ticket.from_email.toLowerCase()) {
        mismatch = true;
        continue;
      }
      return { ...base, order, order_found_by: "order_number", products: productsOfShopifyOrder(node).map(withKnowledge), order_owner_mismatch: mismatch };
    }
    const node = await findLatestShopifyOrderByEmail(ticket.from_email);
    if (node) return { ...base, order: mapShopifyOrder(node), order_found_by: "email", products: productsOfShopifyOrder(node).map(withKnowledge), order_owner_mismatch: mismatch };
    return { ...base, order: null, order_found_by: null, order_owner_mismatch: mismatch };
  } catch (err) {
    if (!(err instanceof ShopifyUnavailableError)) throw err;
    return { ...base, order: null, order_found_by: null, order_owner_mismatch: false, shop_unavailable: true };
  }
}
