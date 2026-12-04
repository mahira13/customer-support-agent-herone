// Field check on one Shopify order: are order email, customer name and customer email readable with the app's scopes?
//
//   npx tsx scripts/shopify-check.ts            order #200101 (made-up @example.com customer from shopify-seed.ts)
//   npx tsx scripts/shopify-check.ts "#200109"
//   npx tsx scripts/shopify-check.ts --all      also every demo-seed order as the agent sees it (status, tracking)
//   npx tsx scripts/shopify-check.ts --scopes   also the access scopes of the current token (names only)
//
// Each field is reported as present, empty or ACCESS_DENIED. Values are masked; the token is never printed.
import "./load-env";
import { findShopifyOrder, mapShopifyOrder, shopifyConfigured, shopifyGraphQL } from "../lib/shopify";

const name = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "#200101";

const mask = (v: string) => (v.includes("@") ? `${v[0]}…@${v.split("@")[1]}` : `${v[0]}…`);

async function main() {
  if (!shopifyConfigured()) throw new Error("Shopify-Variablen fehlen in .env.");
  // Each field on its own, so one ACCESS_DENIED does not hide the others.
  const fields: Record<string, string> = {
    "order email": "email",
    "customer name": "customer { displayName }",
    "customer email": "customer { email }",
    "shipping name": "shippingAddress { name }",
  };
  if (process.argv.includes("--scopes")) {
    const { data, errors } = await shopifyGraphQL<{ currentAppInstallation: { accessScopes: { handle: string }[] } }>(`{ currentAppInstallation { accessScopes { handle } } }`);
    const scopes = data?.currentAppInstallation?.accessScopes.map((x) => x.handle).sort() ?? [];
    console.log(`Scopes des Tokens (${scopes.length}): ${scopes.join(", ") || errors.map((e) => e.message).join(", ")}`);
    const write = scopes.filter((x) => x.startsWith("write_"));
    console.log(`  Schreib-Scopes: ${write.length ? write.join(", ") : "keine"}\n`);
  }
  console.log(`Bestellung ${name}`);
  for (const [label, sel] of Object.entries(fields)) {
    const { data, errors } = await shopifyGraphQL<{ orders: { nodes: Record<string, unknown>[] } }>(
      `query($q: String!) { orders(first: 1, query: $q) { nodes { name ${sel} } } }`,
      { q: `name:${JSON.stringify(name)} status:any` },
    );
    const denied = errors.find((e) => e.extensions?.code === "ACCESS_DENIED");
    const node = data?.orders?.nodes[0];
    if (!denied && !node) {
      console.log(`  ${label.padEnd(15)} Bestellung nicht gefunden (${errors.map((e) => e.extensions?.code ?? e.message).join(", ")})`);
      continue;
    }
    const v = node ? (sel.includes("{") ? (Object.values(node).find((x) => x && typeof x === "object") as Record<string, string> | null) : node) : null;
    const value = v ? Object.entries(v).find(([k]) => k !== "name" || sel.startsWith("shipping"))?.[1] : null;
    const state = denied ? "ACCESS_DENIED" : value ? "present" : "empty";
    console.log(`  ${label.padEnd(15)} ${state}${state === "present" ? `  (${mask(String(value))})` : ""}`);
  }

  if (process.argv.includes("--all")) {
    const { data } = await shopifyGraphQL<{ orders: { nodes: { name: string }[] } }>(`{ orders(first: 50, query: "tag:demo-seed status:any", sortKey: CREATED_AT) { nodes { name } } }`);
    console.log("\nSo sieht der Agent die Demo-Bestellungen (lib/shopify.ts):");
    for (const { name: n } of data?.orders.nodes ?? []) {
      const node = await findShopifyOrder(n);
      if (!node) continue;
      const o = mapShopifyOrder(node);
      console.log(`  ${o.order_number}  ${o.status.padEnd(10)}  ${(o.carrier ?? "-").padEnd(6)}  ${(o.tracking_number ?? "-").padEnd(18)}  ${o.customer_name ? "Name da" : "kein Name"}  ${mask(o.customer_email)}`);
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
