export class RequestError extends Error {}
export class ConflictError extends RequestError {}
export class LlmResponseError extends Error {}
export class LlmRequestTooLarge extends LlmResponseError {
  readonly limit: number;
  readonly providerRejected: boolean;
  constructor(provider: string, tokens: number, limit: number, providerRejected = false, courseKey?: string) {
    const context = courseKey ? `單門課「${courseKey}」已超過設定的單次上限 ${limit} tokens。` : '';
    super(context + (provider === 'Groq'
      ? `Groq 免費方案每分鐘最多 8000 tokens，這次請求約 ${tokens} tokens。請減少本次排的課程，或改用 Gemini／升級 Groq。`
      : `${provider} 單次請求上限為 ${limit} tokens，這次請求約 ${tokens} tokens。請縮短規劃期間或調整請求上限。`));
    this.limit = limit;
    this.providerRejected = providerRejected;
  }
}
export class SyllabusUnavailable extends Error {}

export class LlmUnavailable extends Error {
  readonly status: number;
  readonly retryAfter: number;
  constructor(message: string, status: number, retryAfter: number) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export { LlmResponseError as GeminiResponseError, LlmUnavailable as GeminiUnavailable };

export function errorStatus(error: unknown) {
  if (error instanceof LlmRequestTooLarge) return 413;
  if (error instanceof SyllabusUnavailable) return 503;
  if (error instanceof ConflictError) return 409;
  if (error instanceof RequestError) return 400;
  if (error instanceof LlmResponseError) return 502;
  if (error instanceof LlmUnavailable) return error.status;
  return 500;
}
