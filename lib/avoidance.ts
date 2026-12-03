// Self-service levers per test ticket (field "avoid" in tests/herone_tickets.json). Pure code, no file access,
// so the page can use the labels too. Tested in tests/earlier-fixes.test.ts.

export const LEVERS = {
  tracking: "Tracking-Link in der Versandmail",
  portal: "Self-Service im Abo-Portal",
  purchase_choice: "Klare Wahl Einmalkauf/Abo beim Kauf",
  checkout_discount: "Rabattfeld im Checkout gut sichtbar",
  faq: "FAQ",
  product_page: "Klarere Produktseite",
  cart_shipping: "Versandkosten pro Land im Warenkorb anzeigen",
  delivery_time: "Lieferzeit auf der Versandseite angeben",
  contact_channel: "Kontaktweg (nur E-Mail) im Footer und Kontaktformular klar nennen",
  none: "Nicht vermeidbar",
} as const;
export type Lever = keyof typeof LEVERS;
export type Avoidance = {
  total: number;
  avoidable: number;
  levers: { lever: Lever; label: string; count: number }[];
  groups: { group: string; total: number; avoidable: number; tickets: { id: string; topic: string; lever: Lever; how: string }[] }[];
  /** Extra blocks (field "block", e.g. "Versand"): counted apart, so total/avoidable stay the 24 core tickets. */
  blocks?: (Omit<Avoidance, "blocks"> & { name: string })[];
};

type T = { id: string; avoid?: { group: string; lever: Lever; how: string }; topic?: string; block?: string };

function summarize(list: T[]): Omit<Avoidance, "blocks"> {
  const groups = new Map<string, Avoidance["groups"][number]>();
  for (const t of list) {
    const g = groups.get(t.avoid!.group) ?? { group: t.avoid!.group, total: 0, avoidable: 0, tickets: [] };
    g.total++;
    if (t.avoid!.lever !== "none") g.avoidable++;
    g.tickets.push({ id: t.id, topic: t.topic ?? "", lever: t.avoid!.lever, how: t.avoid!.how });
    groups.set(g.group, g);
  }
  const count = (l: Lever) => list.filter((t) => t.avoid!.lever === l).length;
  return {
    total: list.length,
    avoidable: list.filter((t) => t.avoid!.lever !== "none").length,
    levers: (Object.keys(LEVERS) as Lever[]).map((lever) => ({ lever, label: LEVERS[lever], count: count(lever) })),
    groups: [...groups.values()].sort((a, b) => b.avoidable / b.total - a.avoidable / a.total || b.total - a.total),
  };
}

/**
 * Which test tickets self-service could have prevented (tests/herone_tickets.json, field "avoid").
 * The headline numbers count the core tickets; tickets with a "block" (H-25 to H-27, "Versand") are in blocks.
 */
export function buildAvoidance(tickets: unknown[]): Avoidance | null {
  const list = (tickets as T[]).filter((t) => t.avoid);
  const core = list.filter((t) => !t.block);
  if (!core.length) return null;
  const names = [...new Set(list.filter((t) => t.block).map((t) => t.block!))];
  const blocks = names.map((name) => ({ name, ...summarize(list.filter((t) => t.block === name)) }));
  return { ...summarize(core), ...(blocks.length ? { blocks } : {}) };
}
