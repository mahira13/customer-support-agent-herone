// Saved agent results for the example tickets (created with `npm run precompute`).
// They let the demo show the examples instantly, without spending API credit.

import fs from "node:fs";
import path from "node:path";
import type { AgentResult } from "./types";

import { brandId } from "./brand";

// One file per brand: data/demo-results.json (maorika) and data/herone/demo-results.json.
// The messy test set (tests/herone_messy.json) has its own file, so it never mixes with the examples.
export type ResultSet = "main" | "messy";
const file = (set: ResultSet = "main") =>
  brandId() === "maorika"
    ? path.join(process.cwd(), "data", "demo-results.json")
    : path.join(process.cwd(), "data", "herone", set === "messy" ? "demo-results-messy.json" : "demo-results.json");

export function loadSavedResults(set: ResultSet = "main"): Record<string, AgentResult> {
  try {
    return JSON.parse(fs.readFileSync(file(set), "utf8"));
  } catch {
    return {};
  }
}

export function writeSavedResults(results: Record<string, AgentResult>, set: ResultSet = "main") {
  fs.writeFileSync(file(set), JSON.stringify(results, null, 2) + "\n", "utf8");
}
