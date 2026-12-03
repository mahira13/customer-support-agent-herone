import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Shopify lookup (ORDER_SOURCE=shopify), with a fake Shopify (fetch) and a fake AI. No network.
// The eval sets do not use this: they stay on the JSON demo data (scripts/run-herone-tests.ts).
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string }) => {
    if (opts.toolName === "save_triage")
      return { data: { category: "order_status", brand: "herone", sentiment: "neutral", risk_flags: [], summary_de: "", confidence: 0.95 }, meta: { ms: 1 } };
    if (opts.toolName === "save_draft")
      return { data: { reply_de: "Deine Bestellung ist unterwegs.", facts_used: [], agent_wants_human: false, note_for_team: "" }, meta: { ms: 1 } };
    return { data: { verdict: "pass", issues: [], revised_reply_de: "Deine Bestellung ist unterwegs." }, meta: { ms: 1 } };
  }),
}));

import { buildContextAsync, SHOP_UNAVAILABLE } from "@/lib/data";
import { runAgent } from "@/lib/pipeline";
import { resetShopifyToken } from "@/lib/shopify";
import type { Ticket } from "@/lib/types";

// Made-up order as scripts/shopify-seed.ts creates it: fulfilled, tracking number in the demo_seed metafields.
const ORDER_200101 = {
  name: "#200101",
  email: "lena.becker@example.com",
  createdAt: "2026-11-03T10:00:00Z",
  cancelledAt: null,
  displayFinancialStatus: "PAID",
  displayFulfillmentStatus: "FULFILLED",
  customer: { displayName: "Lena Becker", email: "lena.becker@example.com" },
  shippingAddress: { name: "Lena Becker" },
  fulfillments: [],
  trackingNumber: { value: "DEMODHL200101" },
  trackingCompany: { value: "DHL" },
  lineItems: { nodes: [{ sku: "DEMO-MAG-01", title: "Demo Magnesium Citrat Pulver", quantity: 1, product: { title: "Demo Magnesium Citrat Pulver", description: "Demo-Produkt." } }] },
};

/** Fake Shopify: token endpoint + orders search (by name or by email). down = network error. */
function fakeShopify(down = false) {
  const queries: string[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (down) throw new TypeError("fetch failed");
    if (url.endsWith("/admin/oauth/access_token")) return Response.json({ access_token: "fake-token", expires_in: 86399 });
    const q: string = JSON.parse(String(init.body)).variables.q;
    queries.push(q);
    const hit = q.includes('"#200101"') || q.includes('"lena.becker@example.com"');
    return Response.json({ data: { orders: { nodes: hit ? [ORDER_200101] : [] } } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, queries };
}

const ticket = (from_email: string, body: string): Ticket => ({ id: "SHOP-T", channel: "email", from_email, subject: "Bestellung", body, received_at: "2026-12-03T09:00:00Z" });

describe("Shopify-Bestellung (ORDER_SOURCE=shopify)", () => {
  beforeAll(() => {
    process.env.BRAND = "herone";
    Object.assign(process.env, { ORDER_SOURCE: "shopify", SHOPIFY_STORE_DOMAIN: "demo-test.myshopify.com", SHOPIFY_CLIENT_ID: "id", SHOPIFY_CLIENT_SECRET: "secret" });
  });
  afterAll(() => {
    process.env.BRAND = "maorika";
    for (const k of ["ORDER_SOURCE", "SHOPIFY_STORE_DOMAIN", "SHOPIFY_CLIENT_ID", "SHOPIFY_CLIENT_SECRET"]) delete process.env[k];
  });
  beforeEach(() => resetShopifyToken());
  afterEach(() => vi.unstubAllGlobals());

  it("passende E-Mail: Bestellung mit Status, Sendungsnummer und Produkten wird angehängt", async () => {
    fakeShopify();
    const c = await buildContextAsync(ticket("Lena.Becker@example.com", "Wo ist meine Bestellung #200101?"));
    expect(c.order_found_by).toBe("order_number");
    expect(c.order).toMatchObject({ order_number: "#200101", status: "shipped", carrier: "DHL", tracking_number: "DEMODHL200101", customer_name: "Lena Becker" });
    expect(c.products.map((p) => p.name)).toEqual(["Demo Magnesium Citrat Pulver"]);
    expect(c.order_owner_mismatch).toBe(false);
    expect(c.shop_unavailable).toBeUndefined();
  });

  it("fremde Bestellnummer: nichts von der Bestellung wird angehängt, Absender wird nicht als Besitzer behandelt", async () => {
    const { queries } = fakeShopify();
    const c = await buildContextAsync(ticket("fremd@example.com", "Wo ist Bestellung #200101?"));
    expect(c.order).toBeNull();
    expect(c.order_owner_mismatch).toBe(true);
    // also looked up by the sender's own email (found nothing)
    expect(queries.some((q) => q.includes('"fremd@example.com"'))).toBe(true);
    const r = await runAgent(ticket("fremd@example.com", "Wo ist Bestellung #200101?"));
    expect(r.status).not.toBe("ready_to_send");
    expect(r.compliance.final_reply_de).not.toMatch(/Lena|Becker|DEMODHL200101/);
  });

  it("Shopify nicht erreichbar: keine Bestellung, Ticket nie sendefertig, Grund steht dabei", async () => {
    const { fetchMock } = fakeShopify(true);
    const c = await buildContextAsync(ticket("lena.becker@example.com", "Wo ist meine Bestellung #200101?"));
    expect(c).toMatchObject({ order: null, order_found_by: null, shop_unavailable: true });
    const r = await runAgent(ticket("lena.becker@example.com", "Wo ist meine Bestellung #200101?"));
    expect(fetchMock).toHaveBeenCalled();
    expect(r.status).toBe("needs_review");
    expect(r.status_reasons).toContain(SHOP_UNAVAILABLE);
  });
});
