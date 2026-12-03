// Errors of the AI calls, in their own file so tests that mock lib/llm.ts can still use them.

/** The AI did not answer: timeout or network error, twice in a row (lib/llm.ts retries once). */
export class AiUnavailableError extends Error {
  constructor(
    public readonly step: string,
    public readonly attempts: number,
    public readonly lastError: string,
  ) {
    super(`KI nicht erreichbar (${step}, ${attempts} Versuche): ${lastError}`);
    this.name = "AiUnavailableError";
  }
}

/** The request did not get through (connection refused, reset, DNS, …). Retried once. */
export class AiNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiNetworkError";
  }
}

/** The AI provider answered with an HTTP error. 5xx and 429 are retried once, other 4xx (401, 400, …) are not. */
export class AiHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "AiHttpError";
  }
}

/** Server error (5xx, e.g. Cloudflare 520) or rate limit (429): worth one more try. */
export const isRetryableStatus = (status: number) => status === 429 || (status >= 500 && status <= 599);
