import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Shopify lookup (on whenever SHOPIFY_* are set), with a fake Shopify (fetch) and a fake AI. No network.
// The eval sets do not use this: they set ORDER_SOURCE=demo (scripts/run-herone-tests.ts), as vitest.config.ts does
// for all other tests.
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
import { resetShopifyToken, shopifyGraphQL, TOKEN_MAX_CACHE_S } from "@/lib/shopify";
import type { Ticket } from "@/lib/types";

// Made-up order as scripts/shopify-seed.ts creates it: fulfilled, tracking on the real fulfillment
// (fulfillmentTrackingInfoUpdate); the demo_seed metafields keep a copy as fallback. Here the metafield differs on
// purpose, so the test shows which one the lookup reads.
const ORDER_200101 = {
  name: "#200101",
  email: "lena.becker@example.com",
  createdAt: "2026-11-03T10:00:00Z",
  cancelledAt: null,
  displayFinancialStatus: "PAID",
  displayFulfillmentStatus: "FULFILLED",
  customer: { displayName: "Lena Becker", email: "lena.becker@example.com" },
  shippingAddress: { name: "Lena Becker" },
  fulfillments: [{ trackingInfo: [{ number: "DEMODHL200101", company: "DHL" }] }],
  trackingNumber: { value: "METAFELD-NICHT-NEHMEN" },
  trackingCompany: { value: "Metafeld-Versand" },
  lineItems: { nodes: [{ sku: "DEMO-MAG-01", title: "Demo Magnesium Citrat Pulver", quantity: 1, product: { title: "Demo Magnesium Citrat Pulver", description: "Demo-Produkt." } }] },
};

/** Fake Shopify: token endpoint + orders search (by name or by email). down = network error. */
function fakeShopify(down = false, order: Record<string, unknown> = ORDER_200101) {
  const queries: string[] = [];
  const tokenCalls = { n: 0 };
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (down) throw new TypeError("fetch failed");
    if (url.endsWith("/admin/oauth/access_token")) {
      tokenCalls.n++;
      return Response.json({ access_token: "fake-token-secret", expires_in: 86399 });
    }
    if (!JSON.parse(String(init.body)).variables) return Response.json({ data: { shop: { name: "x" } } });
    const q: string = JSON.parse(String(init.body)).variables.q;
    queries.push(q);
    const hit = q.includes('"#200101"') || q.includes('"lena.becker@example.com"');
    return Response.json({ data: { orders: { nodes: hit ? [order] : [] } } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, queries, tokenCalls };
}

const ticket = (from_email: string, body: string): Ticket => ({ id: "SHOP-T", channel: "email", from_email, subject: "Bestellung", body, received_at: "2026-12-03T09:00:00Z" });

const SHOP_ENV = { SHOPIFY_STORE_DOMAIN: "demo-test.myshopify.com", SHOPIFY_CLIENT_ID: "id", SHOPIFY_CLIENT_SECRET: "secret" };

describe("Shopify-Bestellung (SHOPIFY_* gesetzt)", () => {
  beforeAll(() => {
    process.env.BRAND = "herone";
    delete process.env.ORDER_SOURCE; // vitest.config.ts forces "demo" for the other tests
    Object.assign(process.env, SHOP_ENV);
  });
  afterAll(() => {
    process.env.BRAND = "maorika";
    process.env.ORDER_SOURCE = "demo";
    for (const k of Object.keys(SHOP_ENV)) delete process.env[k];
  });
  beforeEach(() => resetShopifyToken());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("passende E-Mail: Bestellung mit Status, Sendungsnummer und Produkten wird angehängt", async () => {
    fakeShopify();
    const c = await buildContextAsync(ticket("Lena.Becker@example.com", "Wo ist meine Bestellung #200101?"));
    expect(c.order_found_by).toBe("order_number");
    expect(c.order).toMatchObject({ order_number: "#200101", status: "shipped", carrier: "DHL", tracking_number: "DEMODHL200101", customer_name: "Lena Becker" });
    expect(c.products.map((p) => p.name)).toEqual(["Demo Magnesium Citrat Pulver"]);
    expect(c.order_owner_mismatch).toBe(false);
    expect(c.shop_unavailable).toBeUndefined();
    expect(c.order_source).toBe("shopify");
  });

  it("Lieferung ohne Sendungsnummer: Sendungsnummer aus dem Metafeld (Fallback)", async () => {
    fakeShopify(false, { ...ORDER_200101, fulfillments: [{ trackingInfo: [] }], trackingNumber: { value: "DEMODHL200101" }, trackingCompany: { value: "DHL" } });
    const c = await buildContextAsync(ticket("lena.becker@example.com", "Wo ist meine Bestellung #200101?"));
    expect(c.order).toMatchObject({ carrier: "DHL", tracking_number: "DEMODHL200101" });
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
    expect(r.compliance.final_reply_de).not.toMatch(/Lena|Becker|DEMODHL200101|METAFELD/);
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

  it("Token: einmal geholt, unter 24 h im Speicher, danach neu; nie im Ergebnis", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T08:00:00Z"));
    const { tokenCalls } = fakeShopify();
    await shopifyGraphQL("{ shop { name } }");
    await shopifyGraphQL("{ shop { name } }");
    expect(tokenCalls.n).toBe(1);
    expect(TOKEN_MAX_CACHE_S).toBeLessThan(24 * 3600);
    vi.setSystemTime(new Date(Date.parse("2026-12-03T08:00:00Z") + TOKEN_MAX_CACHE_S * 1000 + 1000));
    await shopifyGraphQL("{ shop { name } }");
    expect(tokenCalls.n).toBe(2);
    vi.useRealTimers();
    const r = await runAgent(ticket("lena.becker@example.com", "Wo ist meine Bestellung #200101?"));
    expect(JSON.stringify(r)).not.toContain("fake-token-secret");
  });

  it("ohne SHOPIFY_*: Demodaten, kein Aufruf bei Shopify", async () => {
    const { fetchMock } = fakeShopify();
    for (const k of Object.keys(SHOP_ENV)) delete process.env[k];
    try {
      const c = await buildContextAsync(ticket("lena.becker@example.com", "Wo ist meine Bestellung #200101?"));
      expect(c.order_source).toBe("demo");
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      Object.assign(process.env, SHOP_ENV);
    }
  });
});
