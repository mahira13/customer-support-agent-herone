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

  it("HTTP 520 (Cloudflare-Fehlerseite) zweimal → 2 Versuche, dann AiUnavailableError", async () => {
    const page = "<!DOCTYPE html><html><head><title>api.openai.com | 520: Web server is returning an unknown error</title></head></html>";
    const fetch = vi.fn().mockImplementation(async () => new Response(page, { status: 520 }));
    vi.stubGlobal("fetch", fetch);
    const { callStructured, AiUnavailableError } = await load();
    const err = await callStructured(opts).catch((e) => e);
    expect(err).toBeInstanceOf(AiUnavailableError);
    expect(err.message).toContain("520");
    expect(err.message).not.toContain("<html");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("HTTP 429 zweimal → 2 Versuche, dann AiUnavailableError", async () => {
    const fetch = vi.fn().mockImplementation(async () => new Response("rate limit", { status: 429 }));
    vi.stubGlobal("fetch", fetch);
    const { callStructured, AiUnavailableError } = await load();
    await expect(callStructured(opts)).rejects.toBeInstanceOf(AiUnavailableError);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("erst 520, dann Antwort → Ergebnis, attempts 2", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response("x", { status: 520 })).mockResolvedValueOnce(answer({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    const { callStructured } = await load();
    const r = await callStructured(opts);
    expect(r.meta.attempts).toBe(2);
  });

  it("andere 4xx (401, 400) werden NICHT wiederholt", async () => {
    for (const status of [401, 400]) {
      const fetch = vi.fn().mockImplementation(async () => new Response("nope", { status }));
      vi.stubGlobal("fetch", fetch);
      const { callStructured, AiUnavailableError } = await load();
      const err = await callStructured(opts).catch((e) => e);
      expect(err).not.toBeInstanceOf(AiUnavailableError);
      expect(err.message).toContain(`OpenAI Fehler ${status}`);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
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

describe("Pipeline mit echter lib/llm.ts: 520 zweimal → Team", () => {
  it("runAgent wirft nicht, Route Team, Grund „KI nicht erreichbar“", async () => {
    process.env.BRAND = "herone";
    const fetch = vi.fn().mockImplementation(async () => new Response("<!DOCTYPE html><title>520</title>", { status: 520 }));
    vi.stubGlobal("fetch", fetch);
    vi.resetModules();
    const { runAgent } = await import("@/lib/pipeline");
    const { getTicket } = await import("@/lib/data");
    const r = await runAgent(getTicket("H-07")!);
    expect(r.routing.route).toBe("Team");
    expect(r.routing.reason).toMatch(/^KI nicht erreichbar/);
    expect(r.status).toBe("needs_review");
    expect(fetch).toHaveBeenCalledTimes(2); // triage: first try + one retry, then stop
    process.env.BRAND = "maorika";
  });
});
