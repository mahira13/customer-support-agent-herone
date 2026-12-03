import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Fake AI. Its draft would invent a dosage and a Vitamin D claim: the no-product-data rule must never ask it.
const ai = vi.hoisted(() => ({ calls: [] as string[], category: "product_question" }));
vi.mock("@/lib/llm", () => ({
  aiConfigured: () => true,
  MODEL: "fake · test-model",
  callStructured: vi.fn(async (opts: { toolName: string }) => {
    ai.calls.push(opts.toolName);
    if (opts.toolName === "save_triage")
      return { data: { category: ai.category, brand: "herone", sentiment: "neutral", risk_flags: [], summary_de: "", confidence: 0.95 }, meta: { ms: 1 } };
    const invented = "Nimm täglich 2 Tropfen zum Frühstück. Vitamin D trägt zur Erhaltung normaler Knochen bei.";
    if (opts.toolName === "save_draft") return { data: { reply_de: invented, facts_used: [], agent_wants_human: false, note_for_team: "" }, meta: { ms: 1 } };
    return { data: { verdict: "pass", issues: [], revised_reply_de: invented }, meta: { ms: 1 } };
  }),
}));
import heroneProducts from "@/data/herone/products.json";
import { buildContextAsync } from "@/lib/data";
import { knowledgeForProduct } from "@/lib/knowledge";
import { NO_PRODUCT_DATA, runAgent } from "@/lib/pipeline";
import { resetShopifyToken } from "@/lib/shopify";
import { kbProductFor, PRODUCTS } from "@/lib/shopify-demo-data";

// Shopify demo product → knowledge-base product (metafield demo_seed.kb_product_id). Fake Shopify, no network.
const SHOP_ENV = { SHOPIFY_STORE_DOMAIN: "demo-test.myshopify.com", SHOPIFY_CLIENT_ID: "id", SHOPIFY_CLIENT_SECRET: "secret" };

const order = (lineItems: unknown[]) => ({
  name: "#200101", email: "lena.becker@example.com", createdAt: "2026-11-03T10:00:00Z", cancelledAt: null,
  displayFinancialStatus: "PAID", displayFulfillmentStatus: "FULFILLED",
  customer: { displayName: "Lena Becker", email: "lena.becker@example.com" }, shippingAddress: { name: "Lena Becker" },
  fulfillments: [], trackingNumber: null, trackingCompany: null, lineItems: { nodes: lineItems },
});

describe("Shopify-Demoprodukt → Produkt der Wissensbasis", () => {
  beforeAll(() => {
    process.env.BRAND = "herone";
    delete process.env.ORDER_SOURCE;
    Object.assign(process.env, SHOP_ENV);
  });
  afterAll(() => {
    process.env.BRAND = "maorika";
    process.env.ORDER_SOURCE = "demo";
    for (const k of Object.keys(SHOP_ENV)) delete process.env[k];
  });
  afterEach(() => { vi.unstubAllGlobals(); resetShopifyToken(); });

  it("Verknüpfung kommt aus claims.json (erstes Produkt mit dem Hauptinhaltsstoff); Vitamin D hat keins", () => {
    const links = Object.fromEntries(PRODUCTS.map((p) => [p.sku, kbProductFor(p.main_ingredient)]));
    expect(links).toEqual({
      "DEMO-MAG-01": "HO-MAG-KOMP", "DEMO-VD3-01": null, "DEMO-ZN-01": "HO-IB-AIO", "DEMO-KREA-01": "HO-KREA-120",
      "DEMO-FE-01": "HO-NO-DRAMA", "DEMO-B12-01": "HO-IB-AIO", "DEMO-SE-01": "HO-IB-AIO", "DEMO-CA-01": "HO-IB-AIO",
    });
    // every linked id exists in the knowledge base and really contains the ingredient
    for (const p of PRODUCTS) {
      const kb = kbProductFor(p.main_ingredient);
      if (kb) expect(knowledgeForProduct(kb)!.claims.some((c) => c.ingredient === p.main_ingredient)).toBe(true);
    }
  });

  it("Namen bleiben neutral: kein Shop-Produkt trägt einen Namen der Wissensbasis oder HER ONE", () => {
    const kbNames = heroneProducts.map((p) => p.name.toLowerCase().replace(/,.*$/, ""));
    for (const p of PRODUCTS) {
      const text = `${p.title} ${p.description}`.toLowerCase();
      expect(text).toContain("demo");
      expect(text).not.toMatch(/her ?one/);
      for (const n of kbNames) expect(text).not.toContain(n);
    }
  });

  it("Ticket zu einem bestellten Produkt findet dessen Fakten und Wirkaussagen", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/admin/oauth/access_token")) return Response.json({ access_token: "t", expires_in: 86399 });
      return Response.json({ data: { orders: { nodes: [order([
        { sku: "DEMO-MAG-01", title: "Demo Magnesium Citrat Pulver", quantity: 1, product: { title: "Demo Magnesium Citrat Pulver", description: "Demo.", kb: { value: "HO-MAG-KOMP" } } },
        { sku: "DEMO-VD3-01", title: "Demo Vitamin D3 Tropfen", quantity: 1, product: { title: "Demo Vitamin D3 Tropfen", description: "Demo.", kb: null } },
      ])] } } });
    }));
    const c = await buildContextAsync({ id: "T", channel: "email", from_email: "lena.becker@example.com", subject: "Magnesium", body: "Was bringt das Magnesium aus #200101?", received_at: "" });
    const [mag, vd3] = c.products;
    expect(mag.name).toBe("Demo Magnesium Citrat Pulver"); // shop name stays
    expect(mag.kb_product_id).toBe("HO-MAG-KOMP");
    const kb = knowledgeForProduct("HO-MAG-KOMP")!;
    expect(mag.wissensbasis).toEqual({
      produkt_id: "HO-MAG-KOMP",
      name_in_wissensbasis: "MAGNESIUM KOMPLEX",
      fakten: [kb.product.usage_note, ...kb.facts.map((f) => f.text)],
      inhaltsstoffe_mit_wirkaussagen: ["Magnesium"],
    });
    expect(kb.claims.length).toBe(10);
    expect(kb.claims.every((c) => c.ingredient === "Magnesium")).toBe(true);
    // no link: no knowledge attached, nothing invented
    expect(vd3.kb_product_id).toBeUndefined();
    expect(vd3.wissensbasis).toBeUndefined();
  });

  it("Testticket: Vitamin-D3-Bestellung, Frage zur Einnahme → Team, feste Antwort, nichts erfunden, keine Vitamin-D-Aussage", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/admin/oauth/access_token")) return Response.json({ access_token: "t", expires_in: 86399 });
      return Response.json({ data: { orders: { nodes: [{ ...order([
        { sku: "DEMO-VD3-01", title: "Demo Vitamin D3 Tropfen", quantity: 1, product: { title: "Demo Vitamin D3 Tropfen", description: "Demo-Produkt mit erfundenen Daten. 1000 I.E. Vitamin D je Tropfen.", kb: null } },
      ]), name: "#200103", email: "sophie.krueger@example.com", customer: { displayName: "Sophie Krüger", email: "sophie.krueger@example.com" } }] } } });
    }));
    ai.calls = [];
    ai.category = "product_question";
    const r = await runAgent({ id: "SHOP-VD3", channel: "email", from_email: "sophie.krueger@example.com", subject: "Vitamin D3 Tropfen", body: "Hallo, ich habe die Vitamin D3 Tropfen aus #200103 bekommen. Wie nehme ich die am besten ein?", received_at: "" });

    expect(r.routing.route).toBe("Team");
    expect(r.routing.reason).toBe(`${NO_PRODUCT_DATA}: Demo Vitamin D3 Tropfen`);
    expect(r.status_reasons.some((x) => x.includes(NO_PRODUCT_DATA))).toBe(true);
    expect(r.status).toBe("needs_review");
    // no AI draft and no AI review: only the triage was asked
    expect(ai.calls).toEqual(["save_triage"]);
    const reply = r.compliance.final_reply_de;
    expect(reply).toContain("keine geprüften Produktdaten");
    expect(reply).toContain("Unser Team meldet sich bei dir.");
    expect(reply).not.toMatch(/tropfen|einnahme|täglich|frühstück|i\.e\.|1000/i); // no product facts, no dosage
    expect(reply).not.toMatch(/vitamin\s*d|knochen|trägt .* bei/i); // no Vitamin D claim
  });

  it("verknüpftes Produkt: die Regel greift nicht, die KI schreibt wie sonst", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/admin/oauth/access_token")) return Response.json({ access_token: "t", expires_in: 86399 });
      return Response.json({ data: { orders: { nodes: [order([
        { sku: "DEMO-MAG-01", title: "Demo Magnesium Citrat Pulver", quantity: 1, product: { title: "Demo Magnesium Citrat Pulver", description: "Demo.", kb: { value: "HO-MAG-KOMP" } } },
      ])] } } });
    }));
    ai.calls = [];
    const r = await runAgent({ id: "SHOP-MAG", channel: "email", from_email: "lena.becker@example.com", subject: "Magnesium", body: "Wie nehme ich das Magnesium aus #200101 ein?", received_at: "" });
    expect(r.routing.reason).not.toContain(NO_PRODUCT_DATA);
    expect(ai.calls).toContain("save_draft");
  });
});
