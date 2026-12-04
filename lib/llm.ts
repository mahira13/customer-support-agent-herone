// One function for all AI calls: callStructured().
// The rest of the project does not know which model runs behind it.
//
//   LLM_PROVIDER=gemini     Google Gemini (free tier for own testing, no credit card)
//   LLM_PROVIDER=ollama     local open model on your laptop (free, offline)
//   LLM_PROVIDER=anthropic  Claude API (paid)
//   LLM_PROVIDER=openai     OpenAI API (paid, prepaid credit)
//
// Every provider must return JSON that matches the schema. The JSON is then checked
// with zod: if the model returns something unexpected, we fail loudly instead of
// sending a broken reply to a customer.

import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";
import type { StepMeta } from "./types";
import { AiHttpError, AiNetworkError, AiUnavailableError, isRetryableStatus } from "./ai-errors";

export { AiUnavailableError } from "./ai-errors";

/** Time limit per AI call (one attempt). Default 90 s, well under Vercel's 300 s for a whole ticket. */
export const aiTimeoutMs = () => Number(process.env.AI_TIMEOUT_MS || 90_000);
/** Cost cap: no AI call may ask for more output tokens than this (default 2000). Each step sets its own lower value. */
export const MAX_OUTPUT_TOKENS = () => Number(process.env.AI_MAX_OUTPUT_TOKENS || 2000);
/** Output tokens for one call: the step's value (default 1500), never above the cap. */
export const outputTokens = (requested?: number) => Math.min(requested ?? 1500, MAX_OUTPUT_TOKENS());
/** One retry, only for a timeout, a network error, HTTP 5xx or 429. */
const MAX_ATTEMPTS = 2;

type Provider = "anthropic" | "gemini" | "ollama" | "openai";

export const PROVIDER: Provider = (() => {
  const p = (process.env.LLM_PROVIDER || "").toLowerCase();
  if (p === "anthropic" || p === "gemini" || p === "ollama" || p === "openai") return p;
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  return "gemini";
})();

const MODELS: Record<Provider, string> = {
  anthropic: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5",
  gemini: process.env.GEMINI_MODEL || "gemini-3.8-flash",
  ollama: process.env.OLLAMA_MODEL || "qwen3:8b",
  openai: process.env.OPENAI_MODEL || "gpt-5-mini",
};
export const MODEL = `${PROVIDER} · ${MODELS[PROVIDER]}`;

/** True when this server can run the AI (key set or Ollama chosen). */
export function aiConfigured(): boolean {
  if (PROVIDER === "anthropic") return Boolean(process.env.ANTHROPIC_API_KEY);
  if (PROVIDER === "gemini") return Boolean(process.env.GEMINI_API_KEY);
  if (PROVIDER === "openai") return Boolean(process.env.OPENAI_API_KEY);
  return true;
}

type CallOpts<T> = {
  system: string;
  user: string;
  toolName: string;
  toolDescription: string;
  inputSchema: Record<string, unknown>;
  validator: z.ZodType<T, z.ZodTypeDef, unknown>;
  maxTokens?: number;
};

type Raw = { json: unknown; input_tokens?: number; output_tokens?: number };

/** Timeout, network error, HTTP 5xx or 429: worth one more try. Other 4xx (401, 400) and bad content are not. */
function isTransient(err: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true; // our own time limit ran out (also while reading the body)
  if (err instanceof AiNetworkError) return true;
  if (err instanceof AiHttpError) return isRetryableStatus(err.status);
  // Anthropic SDK: APIError carries the HTTP status (maxRetries is 0, so this is our only retry)
  if (err instanceof Anthropic.APIError && typeof err.status === "number") return isRetryableStatus(err.status);
  if (err instanceof Anthropic.APIConnectionError) return true; // includes APIConnectionTimeoutError
  const name = (err as Error)?.name;
  return name === "AbortError" || name === "TimeoutError";
}

function callProvider<T>(opts: CallOpts<T>, signal: AbortSignal): Promise<Raw> {
  return PROVIDER === "anthropic"
    ? callAnthropic(opts, signal)
    : PROVIDER === "openai"
      ? callOpenAI(opts, signal)
      : PROVIDER === "gemini"
        ? callGemini(opts, signal)
        : callOllama(opts, signal);
}

/** Short error text: an HTML error page (e.g. Cloudflare 520) becomes its title, not 300 characters of markup. */
export function errorText(body: string): string {
  if (/^\s*<(!doctype|html)/i.test(body)) {
    const title = body.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim();
    return `HTML-Fehlerseite${title ? `: ${title}` : ""}`;
  }
  return body.slice(0, 300);
}

/** fetch with our time limit. A failed connection becomes AiNetworkError (retried once). */
async function post(url: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal });
  } catch (err) {
    if (signal.aborted) throw err;
    throw new AiNetworkError(err instanceof Error ? `${err.name}: ${err.message}` : String(err));
  }
}

export async function callStructured<T>(opts: CallOpts<T>): Promise<{ data: T; meta: StepMeta }> {
  const started = Date.now();
  let raw: Raw | undefined;
  let attempts = 0;
  let last = "";
  while (!raw && attempts < MAX_ATTEMPTS) {
    attempts++;
    const signal = AbortSignal.timeout(aiTimeoutMs());
    try {
      raw = await callProvider(opts, signal);
    } catch (err) {
      if (!isTransient(err, signal)) throw err; // other 4xx or bad content: no retry
      last = signal.aborted ? `Zeitlimit ${aiTimeoutMs() / 1000} s überschritten` : err instanceof Error ? err.message : String(err);
      console.warn(`[llm] ${opts.toolName}: Versuch ${attempts} fehlgeschlagen (${last})`);
    }
  }
  if (!raw) throw new AiUnavailableError(opts.toolName, attempts, last);

  // Checked once, after the call: invalid content is never retried.

  const parsed = opts.validator.safeParse(raw.json);
  if (!parsed.success) {
    throw new Error(`Ungültiges JSON vom Modell (${opts.toolName}): ${parsed.error.message}`);
  }
  return {
    data: parsed.data,
    meta: { ms: Date.now() - started, input_tokens: raw.input_tokens, output_tokens: raw.output_tokens, ...(attempts > 1 ? { attempts } : {}) },
  };
}

// ---------------- Claude (paid) ----------------

let anthropic: Anthropic | null = null;
async function callAnthropic<T>(opts: CallOpts<T>, signal: AbortSignal): Promise<Raw> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY fehlt (.env.local).");
  anthropic ??= new Anthropic({ maxRetries: 0 });
  const res = await anthropic.messages.create({
    model: MODELS.anthropic,
    max_tokens: outputTokens(opts.maxTokens),
    system: opts.system,
    messages: [{ role: "user", content: opts.user }],
    tools: [{ name: opts.toolName, description: opts.toolDescription, input_schema: opts.inputSchema as Anthropic.Tool.InputSchema }],
    tool_choice: { type: "tool", name: opts.toolName },
  }, { signal, maxRetries: 0 }); // our own retry (callStructured), only on timeout/network
  const block = res.content.find((b) => b.type === "tool_use");
  if (!block || block.type !== "tool_use") throw new Error(`Kein strukturiertes Ergebnis für ${opts.toolName}.`);
  return { json: block.input, input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens };
}

// ---------------- OpenAI (paid, prepaid credit) ----------------

async function callOpenAI<T>(opts: CallOpts<T>, signal: AbortSignal): Promise<Raw> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY fehlt (.env.local).");
  const base = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
  // Reasoning models (gpt-5*, o1/o3/o4…) think before answering; "low" keeps a ticket well under
  // Vercel's 60 s limit. Other models reject the parameter, so it is only sent for these.
  const reasoning = /^(gpt-5|o)/i.test(MODELS.openai)
    ? { reasoning_effort: process.env.OPENAI_REASONING_EFFORT || "low" }
    : {};
  const res = await post(`${base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: MODELS.openai,
      ...reasoning,
      // Newer OpenAI models count hidden reasoning tokens here too, so leave headroom
      max_completion_tokens: outputTokens(opts.maxTokens) * 3,
      messages: [
        { role: "system", content: opts.system },
        { role: "user", content: opts.user },
      ],
      tools: [
        {
          type: "function",
          function: { name: opts.toolName, description: opts.toolDescription, parameters: opts.inputSchema },
        },
      ],
      tool_choice: { type: "function", function: { name: opts.toolName } },
    }),
  }, signal);
  if (res.status === 429) throw new AiHttpError(429, "OpenAI: Limit oder Guthaben erreicht (429).");
  if (!res.ok) throw new AiHttpError(res.status, `OpenAI Fehler ${res.status}: ${errorText(await res.text())}`);
  const data = await res.json();
  const args = data?.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
  if (!args) throw new Error(`OpenAI hat kein strukturiertes Ergebnis für ${opts.toolName} geliefert.`);
  let json: unknown;
  try {
    json = JSON.parse(args);
  } catch {
    throw new Error(`OpenAI hat ungültiges JSON für ${opts.toolName} geliefert.`);
  }
  return { json, input_tokens: data?.usage?.prompt_tokens, output_tokens: data?.usage?.completion_tokens };
}

// ---------------- Gemini (free tier for own testing) ----------------

// Gemini accepts a subset of JSON Schema with upper-case type names.
function toGeminiSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(toGeminiSchema);
  if (!s || typeof s !== "object") return s;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
    if (k === "minimum" || k === "maximum" || k === "additionalProperties") continue;
    if (k === "type" && typeof v === "string") out.type = v.toUpperCase();
    else if (k === "properties" && v && typeof v === "object")
      out.properties = Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, toGeminiSchema(pv)]));
    else out[k] = toGeminiSchema(v);
  }
  return out;
}

async function callGemini<T>(opts: CallOpts<T>, signal: AbortSignal): Promise<Raw> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY fehlt (.env.local). Kostenlos unter aistudio.google.com.");
  const base = process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com";
  const res = await post(`${base}/v1beta/models/${MODELS.gemini}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: [{ role: "user", parts: [{ text: opts.user }] }],
      tools: [
        {
          functionDeclarations: [
            { name: opts.toolName, description: opts.toolDescription, parameters: toGeminiSchema(opts.inputSchema) },
          ],
        },
      ],
      toolConfig: { functionCallingConfig: { mode: "ANY", allowedFunctionNames: [opts.toolName] } },
      generationConfig: { maxOutputTokens: outputTokens(opts.maxTokens), temperature: 0.2 },
    }),
  }, signal);
  if (res.status === 429) throw new AiHttpError(429, "Gemini: kostenloses Limit erreicht (429).");
  if (!res.ok) throw new AiHttpError(res.status, `Gemini Fehler ${res.status}: ${errorText(await res.text())}`);
  const data = await res.json();
  const parts: { functionCall?: { name: string; args: unknown } }[] = data?.candidates?.[0]?.content?.parts ?? [];
  const call = parts.find((p) => p.functionCall)?.functionCall;
  if (!call) throw new Error(`Gemini hat kein strukturiertes Ergebnis für ${opts.toolName} geliefert.`);
  return {
    json: call.args,
    input_tokens: data?.usageMetadata?.promptTokenCount,
    output_tokens: data?.usageMetadata?.candidatesTokenCount,
  };
}

// ---------------- Ollama (local, free, offline) ----------------

async function callOllama<T>(opts: CallOpts<T>, signal: AbortSignal): Promise<Raw> {
  const base = process.env.OLLAMA_URL || "http://localhost:11434";
  const res = await post(`${base}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: MODELS.ollama,
      stream: false,
      format: opts.inputSchema, // Ollama structured output: JSON Schema
      options: { temperature: 0.2, num_predict: outputTokens(opts.maxTokens) },
      messages: [
        { role: "system", content: `${opts.system}\n\nAntworte nur mit JSON nach dem vorgegebenen Schema.` },
        { role: "user", content: opts.user },
      ],
    }),
  }, signal).catch((err) => {
    if (err instanceof AiNetworkError) throw new AiNetworkError(`Ollama nicht erreichbar unter ${base}. Läuft "ollama serve"?`);
    throw err;
  });
  if (!res.ok) throw new AiHttpError(res.status, `Ollama Fehler ${res.status}: ${errorText(await res.text())}`);
  const data = await res.json();
  let json: unknown;
  try {
    json = JSON.parse(data?.message?.content ?? "");
  } catch {
    throw new Error(`Ollama hat kein gültiges JSON für ${opts.toolName} geliefert.`);
  }
  return { json, input_tokens: data?.prompt_eval_count, output_tokens: data?.eval_count };
}
