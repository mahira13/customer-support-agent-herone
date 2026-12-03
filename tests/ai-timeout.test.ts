import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// Real lib/llm.ts with a fake fetch (OpenAI path): no network, a small time limit instead of 90 s.
beforeAll(() => {
  process.env.LLM_PROVIDER = "openai";
  process.env.OPENAI_API_KEY = "test-key";
  process.env.AI_TIMEOUT_MS = "50";
});
afterEach(() => vi.unstubAllGlobals());

const opts = {
  system: "s", user: "u", toolName: "save_x", toolDescription: "d", inputSchema: {},
  validator: z.object({ ok: z.boolean() }),
};
/** Never answers; rejects only when our time limit aborts the request. */
const hang = (_url: string, init: RequestInit) =>
  new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)));
const answer = (args: unknown) =>
  new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { arguments: JSON.stringify(args) } }] } }], usage: {} }), { status: 200 });

async function load() {
  vi.resetModules();
  return import("@/lib/llm");
}

describe("KI-Aufrufe: Zeitlimit und ein Wiederholungsversuch", () => {
  it("Zeitlimit zweimal → AiUnavailableError nach genau 2 Versuchen", async () => {
    const fetch = vi.fn(hang);
    vi.stubGlobal("fetch", fetch);
    const { callStructured, AiUnavailableError } = await load();
    const err = await callStructured(opts).catch((e) => e);
    expect(err).toBeInstanceOf(AiUnavailableError);
    expect(err.attempts).toBe(2);
    expect(err.message).toContain("KI nicht erreichbar");
    expect(err.message).toContain("Zeitlimit");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("erster Versuch Zeitlimit, zweiter antwortet → Ergebnis, attempts 2", async () => {
    const fetch = vi.fn().mockImplementationOnce(hang).mockResolvedValueOnce(answer({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    const { callStructured } = await load();
    const r = await callStructured(opts);
    expect(r.data).toEqual({ ok: true });
    expect(r.meta.attempts).toBe(2);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("Netzwerkfehler wird einmal wiederholt", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetch);
    const { callStructured, AiUnavailableError } = await load();
    await expect(callStructured(opts)).rejects.toBeInstanceOf(AiUnavailableError);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("ungültiger Inhalt wird NICHT wiederholt", async () => {
    const fetch = vi.fn().mockResolvedValue(answer({ ok: "nein" }));
    vi.stubGlobal("fetch", fetch);
    const { callStructured, AiUnavailableError } = await load();
    const err = await callStructured(opts).catch((e) => e);
    expect(err).not.toBeInstanceOf(AiUnavailableError);
    expect(err.message).toContain("Ungültiges JSON");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("HTTP-Fehler (500, 429) wird NICHT wiederholt", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("boom", { status: 500 }));
    vi.stubGlobal("fetch", fetch);
    const { callStructured } = await load();
    await expect(callStructured(opts)).rejects.toThrow("OpenAI Fehler 500");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("ohne Antwort ein Ergebnis, das erste Versuch ok: kein attempts-Feld", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer({ ok: true })));
    const { callStructured } = await load();
    expect((await callStructured(opts)).meta.attempts).toBeUndefined();
  });
});

describe("Fehlertext", () => {
  it("HTML-Fehlerseite (Cloudflare 520) wird zum Titel gekürzt", async () => {
    const { errorText } = await load();
    expect(errorText("<!DOCTYPE html>\n<html><head><title>api.openai.com | 520: Web server is returning an unknown error</title></head><body>…</body></html>"))
      .toBe("HTML-Fehlerseite: api.openai.com | 520: Web server is returning an unknown error");
    expect(errorText('{"error":"bad"}')).toBe('{"error":"bad"}');
  });
});
