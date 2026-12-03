import { LlmRequestTooLarge, LlmResponseError, LlmUnavailable } from './errors.ts';
import { defaultModels, defaultRequestTokens, keyVariables, loadPlannerConfig } from './llm-config.ts';
export { LlmUnavailable as GeminiUnavailable } from './errors.ts';

type Notify = (message: string, detail: string) => void;
type Debug = (message: string) => void;
const busyDetail = (seconds: number) => `AI 暫時忙碌，約 ${seconds} 秒後繼續`;

export interface LlmService {
  readonly model: string;
  readonly provider?: string;
  readonly checkpointKey?: readonly string[];
  readonly maxRequestTokens?: number;
  readonly responsePromptLimit?: number;
  readonly primaryProvider?: string;
  generate(prompt: string, schema: object, debug?: Debug): Promise<unknown>;
}

export function estimateTokens(prompt: string, schema?: object) {
  return Math.ceil((prompt.length + (schema ? JSON.stringify(schema).length : 0)) / 3);
}

function missingKey(variable: string): LlmUnavailable {
  return new LlmUnavailable(`請在 .env 設定 ${variable}，並重新啟動本機伺服器。`, 503, 0);
}

// Groq reset headers use durations such as "2m59.56s".
function resetMs(value: string | null) {
  if (!value || !/^(?:\d+(?:\.\d+)?(?:ms|s|m|h|d))+$/.test(value)) return 0;
  const units: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  return Array.from(value.matchAll(/([\d.]+)(ms|s|m|h|d)/g))
    .reduce((sum, [, amount, unit]) => sum + Number(amount) * units[unit], 0);
}

function retryDelay(response: Response | undefined, body: string, attempt: number) {
  const headers = response?.headers;
  const header = headers?.get('retry-after');
  const retryAfter = header && /^\d+(\.\d+)?$/.test(header) ? Number(header) * 1000 : Date.parse(header ?? '') - Date.now();
  const hint = /"retryDelay"\s*:\s*"([\d.]+)s"/.exec(body);
  const resets = ['requests', 'tokens'].map(resource => {
    const remaining = headers?.get('x-ratelimit-remaining-' + resource);
    if (remaining && Number(remaining) > 0) return 0;
    return resetMs(headers?.get('x-ratelimit-reset-' + resource) ?? null);
  });
  return Math.max(Number.isFinite(retryAfter) ? retryAfter : 0, Number(hint?.[1] ?? 0) * 1000,
    ...resets, 1000 * 2 ** attempt + Math.random() * 500);
}

abstract class HttpLlmService implements LlmService {
  abstract readonly provider: string;
  readonly model: string;
  protected readonly apiKey: string;
  protected readonly notify: Notify;
  readonly maxRequestTokens: number;
  get checkpointKey() { return [this.provider, this.model, String(this.maxRequestTokens)]; }

  constructor(apiKey: string | undefined, variable: string, model: string, notify: Notify, maxRequestTokens: number) {
    if (!apiKey?.trim()) throw missingKey(variable);
    this.apiKey = apiKey.trim();
    this.model = model;
    this.notify = notify;
    this.maxRequestTokens = maxRequestTokens;
  }

  // relaxed: the provider may drop strict schema enforcement; our validators still check the result.
  protected abstract request(prompt: string, schema: object, relaxed?: boolean): Promise<Response>;
  protected abstract decode(response: Response): Promise<unknown>;

  async generate(prompt: string, schema: object, debug?: Debug): Promise<unknown> {
    const tokens = estimateTokens(prompt, schema);
    if (tokens > this.maxRequestTokens) throw new LlmRequestTooLarge(this.provider, tokens, this.maxRequestTokens);
    let invalidOutputs = 0;
    for (let attempt = 0; ; attempt++) {
      let response: Response | undefined;
      let body = '';
      try {
        debug?.(`${this.provider} 提示 ${prompt.length} 字元，含 schema 約 ${tokens} tokens`);
        response = await this.request(prompt, schema, invalidOutputs >= 2);
        if (response.ok) return await this.decode(response);
        if (![429, 500, 503].includes(response.status)) {
          const detail = (await response.text().catch(() => '')).slice(0, 2000);
          // Strict structured output: the model sometimes produces JSON that misses the schema.
          // Groq reports that as HTTP 400 json_validate_failed; a fresh generation usually succeeds.
          if (response.status === 400 && invalidOutputs < 2
            && /json_validate_failed|does not match the expected schema|failed to generate json/i.test(detail)) {
            invalidOutputs++;
            this.notify(`${this.provider} 回傳格式不符，重新產生（${invalidOutputs}/2${invalidOutputs >= 2 ? '，改用一般 JSON 模式' : ''}）`);
            attempt--;
            continue;
          }
          const reason = /"message"\s*:\s*"([^"]{1,200})/.exec(detail)?.[1];
          if (detail) debug?.(`${this.provider} HTTP ${response.status}：${detail.slice(0, 500)}`);
          throw new LlmResponseError(`${this.provider} HTTP ${response.status}，請求失敗${reason ? '：' + reason : ''}。`);
        }
        body = await response.text();
      } catch (error) {
        if (error instanceof LlmResponseError) throw error;
        if (!(error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name))) {
          throw new LlmResponseError(`${this.provider} 請求或回應格式錯誤。`, { cause: error });
        }
        response = undefined;
      }
      const status = response?.status;
      const failure = status ? `HTTP ${status}` : '請求逾時';
      const daily = status === 429 && (/per.?day|daily|\b[rt]pd\b/i.test(body)
        || response?.headers.get('x-ratelimit-remaining-requests') === '0');
      const delay = retryDelay(response, body, attempt);
      const seconds = Math.ceil(delay / 1000);
      if (daily || attempt >= 3) {
        if (status === 500) throw new LlmResponseError(`${this.provider} ${failure}。`);
        const reason = daily ? '每日配額不足' : `${failure}，建議等待 ${seconds} 秒`;
        throw new LlmUnavailable(`${this.provider} ${reason}。已保留批次進度，稍後用相同設定重新產生即可續跑。`,
          status ?? 503, seconds);
      }
      this.notify(`${this.provider} ${failure}，${seconds} 秒後重試（${attempt + 1}/3）`, busyDetail(seconds));
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
}

export class GeminiLlmService extends HttpLlmService {
  readonly provider = 'Gemini';

  constructor(apiKey: string | undefined, model = defaultModels.gemini, notify: Notify = () => {}, limit = defaultRequestTokens.gemini) {
    super(apiKey, 'GEMINI_API_KEY', model, notify, limit);
  }

  protected request(prompt: string, schema: object) {
    return fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
        signal: AbortSignal.timeout(90_000),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema },
        }),
      },
    );
  }

  protected async decode(response: Response) {
    const body = await response.json() as {
      candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
    };
    const candidate = body.candidates?.[0];
    const text = candidate?.content?.parts?.filter(part => !part.thought).map(part => part.text).join('');
    if (!text || candidate?.finishReason !== 'STOP') {
      throw new LlmResponseError(`Gemini 未回傳完整結果（${candidate?.finishReason ?? '無候選回應'}）。`);
    }
    return JSON.parse(text);
  }
}

const systemClock = { now: () => Date.now(), sleep: (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)) };
// Output budget per Groq request. Groq counts prompt + max_completion_tokens against the per-minute limit.
export const groqOutputTokens = 4096;
const groqQuota = () => ({ remaining: Infinity, resetAt: 0, queue: Promise.resolve() });

export class GroqLlmService extends HttpLlmService {
  readonly provider = 'Groq';
  private readonly clock: typeof systemClock;
  private readonly quota: ReturnType<typeof groqQuota>;
  constructor(apiKey: string | undefined, model = defaultModels.groq, notify: Notify = () => {},
    limit = defaultRequestTokens.groq, clock = systemClock, quota = groqQuota()) {
    super(apiKey, 'GROQ_API_KEY', model, notify, limit);
    this.clock = clock;
    this.quota = quota;
  }

  protected request(prompt: string, schema: object, relaxed = false) {
    // Runs using the same configured key share the last headers and wait their turn.
    const pending = this.quota.queue.then(() => this.send(prompt, schema, relaxed));
    this.quota.queue = pending.then(() => {}, () => {});
    return pending;
  }

  private async send(prompt: string, schema: object, relaxed = false) {
    const tokens = estimateTokens(prompt, schema) + groqOutputTokens;
    const wait = this.quota.resetAt - this.clock.now();
    if (tokens > this.quota.remaining && wait > 0) {
      const seconds = Math.ceil(wait / 1000);
      this.notify(`Groq 本分鐘剩餘 tokens 不足，等待 ${seconds} 秒`, busyDetail(seconds));
      await this.clock.sleep(wait);
    }
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      signal: AbortSignal.timeout(90_000),
      body: JSON.stringify({
        model: this.model,
        messages: [{ role: 'user', content: relaxed
          ? prompt + '\n只輸出一個 JSON 物件，必須符合這個 JSON Schema：' + JSON.stringify(schema) : prompt }],
        reasoning_effort: 'low',
        max_completion_tokens: groqOutputTokens,
        response_format: relaxed ? { type: 'json_object' }
          : { type: 'json_schema', json_schema: { name: 'planner_response', strict: true, schema } },
      }),
    });
    const remaining = response.headers.get('x-ratelimit-remaining-tokens');
    const reset = resetMs(response.headers.get('x-ratelimit-reset-tokens'));
    if (remaining !== null && Number.isFinite(Number(remaining)) && reset > 0) {
      this.quota.remaining = Number(remaining);
      this.quota.resetAt = this.clock.now() + reset;
    } else if (response.ok) {
      this.quota.remaining -= tokens;
    }
    if (response.status === 413) {
      const body = await response.text();
      if (/rate_limit_exceeded|"tokens"|tokens per minute|\bTPM\b/i.test(body)) {
        throw new LlmRequestTooLarge(this.provider, tokens, this.maxRequestTokens, true);
      }
    }
    return response;
  }

  protected async decode(response: Response) {
    const body = await response.json() as { choices?: { finish_reason?: string; message?: { content?: string } }[] };
    const choice = body.choices?.[0];
    if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string' || !choice.message.content) {
      throw new LlmResponseError(`Groq 未回傳完整結果（${choice?.finish_reason ?? '無候選回應'}）。`);
    }
    return JSON.parse(choice.message.content);
  }
}

// Keep outages local to this planning run. Honor a provider's longer retry hint.
const minimumCooldownSeconds = 60;

export class FallbackLlmService implements LlmService {
  private readonly services: readonly LlmService[];
  private readonly notify: Notify;
  private last: LlmService;
  private readonly unavailable = new Map<LlmService, { until: number; error: LlmUnavailable }>();
  readonly checkpointKey: readonly string[];

  constructor(services: readonly LlmService[], notify: Notify = () => {}) {
    if (!services.length) throw new Error('至少需要一個排程模型');
    this.services = [...services];
    this.last = services[0];
    this.notify = notify;
    this.checkpointKey = ['auto', ...services.flatMap(service => service.checkpointKey ?? [service.provider ?? '', service.model])];
  }

  get provider() { return this.last.provider; }
  get model() { return this.last.model; }
  get maxRequestTokens() { return this.services[0].maxRequestTokens; }
  get responsePromptLimit() { return this.last.maxRequestTokens; }
  get primaryProvider() { return this.services[0].provider; }

  async generate(prompt: string, schema: object, debug?: Debug) {
    const now = Date.now();
    const candidates = this.services.filter(service => (this.unavailable.get(service)?.until ?? 0) <= now);
    if (!candidates.length) {
      const next = Array.from(this.unavailable.values()).reduce((a, b) => a.until <= b.until ? a : b);
      const seconds = Math.ceil((next.until - now) / 1000);
      throw new LlmUnavailable(`AI 供應商暫時無法使用，建議等待 ${seconds} 秒後重試。`, next.error.status, seconds);
    }
    for (let index = 0; ; index++) {
      const service = candidates[index];
      try {
        const result = await service.generate(prompt, schema, debug);
        this.unavailable.delete(service);
        this.last = service;
        return result;
      } catch (error) {
        if (!(error instanceof LlmUnavailable)) throw error;
        const until = Date.now() + Math.max(minimumCooldownSeconds, error.retryAfter) * 1000;
        this.unavailable.set(service, { until, error });
        const next = candidates[index + 1];
        if (!next) throw error;
        this.notify(`${service.provider ?? service.model} 暫時無法使用，改用 ${next.provider ?? next.model}`, '改用備用 AI');
      }
    }
  }
}

export function configurePlannerLlm(env: NodeJS.ProcessEnv) {
  const { allowed, models, maxRequestTokens } = loadPlannerConfig(env);
  const quota = groqQuota();
  const active = allowed.flatMap(name => {
    const key = env[keyVariables[name]]?.trim();
    return key ? [{ name, model: models[name], key }] : [];
  });
  return {
    description: active.map(({ name, model }) => name + '/' + model).join(' → ') || '無可用供應商',
    create(notify?: Notify): LlmService {
      if (!allowed.length) throw new LlmUnavailable('排程設定中沒有啟用的候選供應商。', 503, 0);
      if (!active.length) throw missingKey(allowed.map(name => keyVariables[name]).join(' 或 '));
      const services = active.map(({ name, model, key }) => name === 'gemini'
        ? new GeminiLlmService(key, model, notify, maxRequestTokens.gemini)
        : new GroqLlmService(key, model, notify, maxRequestTokens.groq, systemClock, quota));
      return services.length === 1 ? services[0] : new FallbackLlmService(services, notify);
    },
  };
}

export function plannerLlm(env: NodeJS.ProcessEnv, notify?: Notify): LlmService {
  return configurePlannerLlm(env).create(notify);
}
