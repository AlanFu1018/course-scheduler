import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimateTokens, FallbackLlmService, GroqLlmService, groqOutputTokens, plannerLlm } from '../src/llm.ts';
import { LlmResponseError, LlmUnavailable } from '../src/errors.ts';

const schema = { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false };
const reply = (content = '{"title":"閱讀"}', finish_reason = 'stop') =>
  Response.json({ choices: [{ finish_reason, message: { content } }] });
const missingConfig = { LLM_CONFIG_PATH: 'test/data/missing-llm-config.yaml' };
const keys = { ...missingConfig, GEMINI_API_KEY: 'fake-gemini', GROQ_API_KEY: 'fake-groq' };

test('Groq sends the strict schema, retries the same request using rate limit headers and parses JSON', async t => {
  const waits: number[] = [], messages: string[] = [];
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (resume: () => void, delay: number) => { waits.push(delay); now += delay; queueMicrotask(resume); });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(init.method, 'POST');
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer test-key');
    assert.equal(new Headers(init.headers).get('Content-Type'), 'application/json');
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(String(init.body)), {
      model: 'openai/gpt-oss-120b', messages: [{ role: 'user', content: 'outline' }],
      reasoning_effort: 'low', max_completion_tokens: groqOutputTokens,
      response_format: { type: 'json_schema', json_schema: { name: 'planner_response', strict: true, schema } },
    });
    return calls++ ? reply() : new Response(null, { status: 503, headers: {
      'Retry-After': '3', 'x-ratelimit-remaining-requests': '200', 'x-ratelimit-reset-requests': '12h',
      'x-ratelimit-remaining-tokens': '0', 'x-ratelimit-reset-tokens': '1m2.5s',
    } });
  });
  const llm = new GroqLlmService(' test-key ', undefined, (message, detail) => {
    messages.push(message);
    assert.equal(detail, 'AI 暫時忙碌，約 63 秒後繼續');
  });
  assert.deepEqual(await llm.generate('outline', schema), { title: '閱讀' });
  assert.deepEqual(waits, [62_500]);
  assert.match(messages[0], /Groq HTTP 503，63 秒後重試/);
});

test('mixed-text estimates round up and count the response schema', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('讀A書'), 1);
  assert.equal(estimateTokens('讀A書B'), 2);
  assert.equal(estimateTokens('讀A書B', {}), 2);
});

test('Groq waits only when the next estimate exceeds the tokens left before reset', async t => {
  let now = 0;
  const waits: number[] = [];
  const clock = { now: () => now, async sleep(ms: number) { waits.push(ms); now += ms; } };
  const llm = new GroqLlmService('fake', undefined, (_, detail) => {
    assert.equal(detail, 'AI 暫時忙碌，約 60 秒後繼續');
  }, 7000, clock);
  t.mock.method(globalThis, 'fetch', () => {
    const response = reply();
    response.headers.set('x-ratelimit-remaining-tokens', String(groqOutputTokens + 2)); // the reply budget plus two prompt tokens
    response.headers.set('x-ratelimit-reset-tokens', '1m2.5s');
    return response;
  });
  await llm.generate('abc', {});
  await llm.generate('abcd', {}); // exactly two tokens
  now += 2500;
  await llm.generate('abcde', {});
  now += 63000;
  await llm.generate('abcde', {});
  assert.deepEqual(waits, [60000]);
});

test('Groq rejects invalid JSON, incomplete choices and missing content', async t => {
  for (const response of [reply('broken'), reply('{}', 'length'), reply('{}', 'content_filter'), reply(''), Response.json({ choices: [] })]) {
    const stub = t.mock.method(globalThis, 'fetch', () => response);
    await assert.rejects(new GroqLlmService('fake').generate('outline', schema),
      error => error instanceof LlmResponseError && error.message.startsWith('Groq '));
    assert.equal(stub.mock.callCount(), 1);
    stub.mock.restore();
  }
});

test('Groq reports 503 exhaustion and recognises requests-per-day or tokens-per-day quotas immediately', async t => {
  const timer = t.mock.method(globalThis, 'setTimeout', (resume: () => void) => queueMicrotask(resume));
  for (const [status, body, calls] of [[503, '', 4], [429, 'tokens per day (TPD)', 1], [429, 'RPD limit', 1]] as const) {
    const stub = t.mock.method(globalThis, 'fetch', () => new Response(body, { status }));
    await assert.rejects(new GroqLlmService('fake').generate('outline', schema), error =>
      error instanceof LlmUnavailable && error.status === status && error.retryAfter > 0 &&
      error.message.startsWith(status === 503 ? 'Groq HTTP 503' : 'Groq 每日配額不足'));
    assert.equal(stub.mock.callCount(), calls);
    stub.mock.restore();
  }
  assert.equal(timer.mock.callCount(), 3);
});

test('explicit modes select only their provider and auto selects the available key', async t => {
  for (const provider of ['gemini', 'groq'] as const) {
    const selected = provider === 'gemini' ? { GEMINI_API_KEY: 'fake' } : { GROQ_API_KEY: 'fake' };
    for (const env of [{ ...keys, PLANNER_LLM: provider }, selected]) {
      const llm = plannerLlm({ ...missingConfig, ...env, GROQ_MODEL: 'custom-groq', GEMINI_MODEL: 'custom-gemini' });
      assert.equal(llm.model, 'custom-' + provider);
      const stub = t.mock.method(globalThis, 'fetch', (url: string) => {
        assert.equal(new URL(url).hostname, provider === 'gemini' ? 'generativelanguage.googleapis.com' : 'api.groq.com');
        return new Response('daily quota', { status: 429 });
      });
      await assert.rejects(llm.generate('outline', schema), LlmUnavailable);
      assert.equal(stub.mock.callCount(), 1);
      stub.mock.restore();
    }
  }
  for (const [env, key] of [[{ PLANNER_LLM: 'gemini', GROQ_API_KEY: 'fake' }, 'GEMINI_API_KEY'],
    [{ PLANNER_LLM: 'groq', GEMINI_API_KEY: 'fake' }, 'GROQ_API_KEY'], [{ GROQ_API_KEY: ' ' }, 'GEMINI_API_KEY 或 GROQ_API_KEY']] as const) {
    assert.throws(() => plannerLlm({ ...missingConfig, ...env }), error => error instanceof LlmUnavailable && error.status === 503 && error.message.includes(key));
  }
});

test('auto falls back on exhausted timeouts, and surfaces malformed responses and HTTP 500 from Gemini', async t => {
  t.mock.method(globalThis, 'setTimeout', (resume: () => void) => queueMicrotask(resume));
  for (const kind of ['timeout', 'invalid', '500']) {
    const messages: string[] = [];
    const service = plannerLlm(keys, (message, detail) => {
      if (message.includes('改用')) assert.equal(detail, '改用備用 AI');
      messages.push(message);
    });
    let secondaryCalls = 0;
    const stub = t.mock.method(globalThis, 'fetch', (url: string) => {
      if (new URL(url).hostname === 'api.groq.com') { secondaryCalls++; return reply(); }
      if (kind === 'timeout') throw new DOMException('timeout', 'TimeoutError');
      return kind === 'invalid' ? Response.json({}) : new Response(null, { status: 500 });
    });
    if (kind === 'timeout') {
      assert.deepEqual(await service.generate('outline', schema), { title: '閱讀' });
      assert.equal(messages.at(-1), 'Gemini 暫時無法使用，改用 Groq');
      assert.equal(secondaryCalls, 1);
    } else {
      await assert.rejects(service.generate('outline', schema), LlmResponseError);
      assert.equal(secondaryCalls, 0);
    }
    stub.mock.restore();
  }
});

test('after four Gemini 503s child requests use Groq until the primary can be probed again', async t => {
  let now = 0, geminiCalls = 0, groqCalls = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (resume: () => void) => queueMicrotask(resume));
  t.mock.method(globalThis, 'fetch', (url: string) => {
    if (new URL(url).hostname === 'api.groq.com') {
      groqCalls++;
      return reply();
    }
    if (++geminiCalls <= 4) return new Response(null, { status: 503, headers: { 'retry-after': '120' } });
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"title":"恢復"}' }] } }] });
  });
  const llm = plannerLlm(keys);
  const checkpoint = llm.checkpointKey, primaryLimit = llm.maxRequestTokens;
  await llm.generate('第一次', schema);
  assert.equal(geminiCalls, 4);
  assert.equal(llm.provider, 'Groq');
  assert.equal(llm.responsePromptLimit, new GroqLlmService('fake').maxRequestTokens);
  now = 119_999;
  await llm.generate('第二批', schema);
  assert.deepEqual([geminiCalls, groqCalls], [4, 2]);
  assert.equal(llm.checkpointKey, checkpoint);
  assert.equal(llm.maxRequestTokens, primaryLimit);
  now++;
  assert.deepEqual(await llm.generate('第三批', schema), { title: '恢復' });
  assert.deepEqual([geminiCalls, groqCalls], [5, 2]);
  assert.equal(llm.responsePromptLimit, primaryLimit);
  assert.equal(llm.provider, 'Gemini');
});

test('when both providers are unavailable a later request probes the first ready provider', async t => {
  let now = 100, recovered = false;
  t.mock.method(Date, 'now', () => now);
  const attempts: string[] = [];
  const primaryError = new LlmUnavailable('primary quota', 429, 180);
  const backupError = new LlmUnavailable('backup unavailable', 503, 2);
  const llm = new FallbackLlmService([primaryError, backupError].map((error, index) => ({
    model: index === 0 ? 'primary' : 'backup',
    async generate() {
      attempts.push(this.model);
      if (recovered) return this.model;
      throw error;
    },
  })));
  await assert.rejects(llm.generate('a', {}), error => error === backupError);
  now += 20_000;
  await assert.rejects(llm.generate('b', {}), error => error instanceof LlmUnavailable && error.retryAfter === 40);
  assert.deepEqual(attempts, ['primary', 'backup']);
  recovered = true;
  now += 40_000;
  assert.equal(await llm.generate('c', {}), 'backup');
  now += 120_000;
  assert.equal(await llm.generate('d', {}), 'primary');
  assert.deepEqual(attempts, ['primary', 'backup', 'backup', 'primary']);
});

test('Groq regenerates after json_validate_failed and reports other 400 reasons', async t => {
  const invalid = () => new Response(JSON.stringify({ error: { message: 'Generated JSON does not match the expected schema.', code: 'json_validate_failed' } }), { status: 400 });
  let calls = 0;
  const formats: string[] = [];
  const stub = t.mock.method(globalThis, 'fetch', (_url: string, init: RequestInit) => {
    formats.push(JSON.parse(String(init.body)).response_format.type);
    return calls++ < 2 ? invalid() : reply();
  });
  const notes: string[] = [];
  assert.deepEqual(await new GroqLlmService('fake', undefined, message => notes.push(message)).generate('outline', schema), { title: '閱讀' });
  assert.equal(calls, 3);
  assert.deepEqual(formats, ['json_schema', 'json_schema', 'json_object']);
  assert.match(notes[0], /回傳格式不符，重新產生（1\/2）/);
  stub.mock.restore();

  t.mock.method(globalThis, 'fetch', () => invalid());
  await assert.rejects(new GroqLlmService('fake').generate('outline', schema), /Groq HTTP 400，請求失敗：Generated JSON does not match/);
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', () => new Response(JSON.stringify({ error: { message: 'model not found' } }), { status: 400 }));
  await assert.rejects(new GroqLlmService('fake').generate('outline', schema), /請求失敗：model not found/);
});
