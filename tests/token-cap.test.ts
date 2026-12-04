import { afterEach, describe, expect, it } from "vitest";
import { MAX_OUTPUT_TOKENS, aiTimeoutMs, outputTokens } from "@/lib/llm";

// Step 13: cost cap per AI call. The 90 s timeout and the one retry stay (tests/ai-timeout.test.ts).
describe("Kostendeckel pro KI-Aufruf", () => {
  afterEach(() => { delete process.env.AI_MAX_OUTPUT_TOKENS; delete process.env.AI_TIMEOUT_MS; });

  it("Standard 2000; der Wert des Schritts gilt, nie mehr als der Deckel", () => {
    expect(MAX_OUTPUT_TOKENS()).toBe(2000);
    expect(outputTokens(500)).toBe(500);
    expect(outputTokens()).toBe(1500);
    expect(outputTokens(9000)).toBe(2000);
  });
  it("per AI_MAX_OUTPUT_TOKENS einstellbar", () => {
    process.env.AI_MAX_OUTPUT_TOKENS = "800";
    expect(outputTokens(1200)).toBe(800);
  });
  it("Zeitlimit bleibt 90 s", () => {
    expect(aiTimeoutMs()).toBe(90_000);
  });
});
