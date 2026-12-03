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
