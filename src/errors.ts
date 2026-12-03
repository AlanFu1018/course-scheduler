export class RequestError extends Error {}
export class ConflictError extends RequestError {}
export class LlmResponseError extends Error {}
export class LlmRequestTooLarge extends LlmResponseError {
  readonly provider: string;
  readonly limit: number;
  readonly providerRejected: boolean;
  constructor(provider: string, tokens: number, limit: number, providerRejected = false, courseKey?: string) {
    const context = courseKey ? `課程「${courseKey}」：` : '';
    super(context + (providerRejected
      ? `${provider} 拒絕這次請求（HTTP 413）。輸入加上預留輸出估計約 ${tokens} tokens，超過供應商允許的請求大小。`
      : `${provider} 提示與回應格式估計約 ${tokens} tokens，超過本機設定的單次輸入上限 ${limit} tokens。`));
    this.provider = provider;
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
