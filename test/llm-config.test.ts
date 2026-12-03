import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { configurePlannerLlm, FallbackLlmService } from '../src/llm.ts';
import { LlmUnavailable } from '../src/errors.ts';

const serverEntry = fileURLToPath(new URL('../src/server.ts', import.meta.url));

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'planner-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'llm.yaml');
  return { dir, path, write: (yaml: string) => writeFileSync(path, yaml),
    env: { LLM_CONFIG_PATH: path, GEMINI_API_KEY: 'fake-gemini', GROQ_API_KEY: 'fake-groq' } };
}

test('missing YAML uses default provider order, models and budgets in checkpoint identity', t => {
  const { env } = fixture(t);
  const plan = configurePlannerLlm(env);
  assert.equal(plan.description, 'gemini/gemini-3.1-flash-lite → groq/openai/gpt-oss-120b');
  assert.deepEqual(plan.create().checkpointKey, ['auto', 'Gemini', 'gemini-3.1-flash-lite', '200000', 'Groq', 'openai/gpt-oss-120b', '3500']);
});

test('YAML selects the provider and models, with one-off environment overrides', t => {
  const { write, env } = fixture(t);
  write(`planner:
  provider: groq
  fallback_order: [groq, gemini]  # 先用 Groq
  providers:
    groq: { enabled: true, model: team/groq, max_request_tokens: 5400 }
    gemini:
      model: 'team-gemini'
`);
  const team = configurePlannerLlm(env);
  assert.equal(team.create().provider, 'Groq');
  assert.equal(team.create().model, 'team/groq');
  const once = configurePlannerLlm({ ...env, PLANNER_LLM: 'auto', GEMINI_MODEL: 'once-gemini', GROQ_MODEL: 'once-groq' });
  assert.equal(once.description, 'groq/once-groq → gemini/once-gemini');
  assert.equal(once.create().maxRequestTokens, 5400);
  assert.deepEqual(once.create().checkpointKey, ['auto', 'Groq', 'once-groq', '5400', 'Gemini', 'once-gemini', '200000']);
  write('invalid');
  assert.equal(team.create().model, 'team/groq');
});

test('auto skips disabled and unkeyed providers and respects a single-entry order', t => {
  const { write, env } = fixture(t);
  write('planner:\n  fallback_order:\n    - groq\n    - gemini\n  providers:\n    groq: { enabled: false }');
  assert.equal(configurePlannerLlm(env).create().provider, 'Gemini');
  const unavailable = configurePlannerLlm({ ...env, GEMINI_API_KEY: ' ' });
  assert.equal(unavailable.description, '無可用供應商');
  assert.throws(() => unavailable.create(), /設定 GEMINI_API_KEY，/);
  write('planner:\n  fallback_order: [groq, gemini]');
  assert.equal(configurePlannerLlm({ ...env, GROQ_API_KEY: '' }).create().provider, 'Gemini');
  write('planner:\n  fallback_order: [groq]');
  assert.throws(() => configurePlannerLlm({ ...env, GROQ_API_KEY: '' }).create(), /設定 GROQ_API_KEY，/);
});

test('invalid settings name the file and field without echoing values', t => {
  const { write, path, env } = fixture(t);
  for (const [content, field] of [
    ['provider: other', 'planner.provider'], ['fallback_order: []', 'planner.fallback_order'],
    ['fallback_order: [other]', 'planner.fallback_order[0]'], ['fallback_order: gemini', 'planner.fallback_order'],
    ['fallback_order: [groq, groq]', 'planner.fallback_order'], ['providers: false', 'planner.providers'],
    ['providers:\n    other: {}', 'planner.providers.other'], ['providers:\n    groq: { enabled: "false" }', 'planner.providers.groq.enabled'],
    ['providers:\n    groq: { model: 42 }', 'planner.providers.groq.model'],
    ['providers:\n    groq: { model: "" }', 'planner.providers.groq.model'],
    ...['0', '-2', '1.5', '"7000"', 'true', '9007199254740992'].map(value =>
      [`providers:\n    groq: { max_request_tokens: ${value} }`, 'planner.providers.groq.max_request_tokens']),
    ['providers:\n    gemini: { api_key: private-value }', 'planner.providers.gemini.api_key'],
    ['provder: groq', 'planner.provder'], ['provider: auto\n  provider: groq', 'planner.provider'],
    ['provider: groq\n  providers:\n    groq: { enabled: false }', 'planner.provider'],
    ['fallback_order: [groq', 'planner.fallback_order'],
  ]) {
    write('planner:\n  ' + content);
    assert.throws(() => configurePlannerLlm(env), (e: Error) =>
      e.message.includes(path) && e.message.includes(field) && !e.message.includes('private-value'), content);
  }
  write('planner:\n  providers:\n    groq: { enabled: false }');
  for (const mode of ['other', 'groq']) {
    assert.throws(() => configurePlannerLlm({ ...env, PLANNER_LLM: mode }), /planner\.provider \(PLANNER_LLM\)/);
  }
});

test('server exits before listening when the configuration is invalid', t => {
  const { dir, write, path, env } = fixture(t);
  write('planner:\n  fallback_order: []');
  const child = spawnSync(process.execPath, [serverEntry], { cwd: dir, encoding: 'utf8', timeout: 10000,
    env: { ...process.env, ...env, PLANNING_DB_PATH: '', PORT: '0' } });
  assert.ifError(child.error);
  assert.equal(child.status, 1);
  assert.ok(child.stderr.includes(path) && child.stderr.includes('planner.fallback_order'));
  assert.doesNotMatch(child.stdout, /127\.0\.0\.1/);
});

test('startup prints the URL followed by the active models without exposing keys', async t => {
  const { dir, write, env } = fixture(t);
  write('planner:\n  fallback_order: [groq, gemini]');
  const child = spawn(process.execPath, [serverEntry], { cwd: dir, timeout: 10000, windowsHide: true,
    env: { ...process.env, ...env, PLANNER_LLM: 'auto', GROQ_MODEL: 'g', GEMINI_MODEL: 'm', PLANNING_DB_PATH: '', PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  try {
    const lines = [];
    for await (const line of createInterface({ input: child.stdout })) {
      lines.push(line);
      if (lines.length === 2) break;
    }
    assert.match(lines[0], /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.equal(lines[1], '排程模型順序：groq/g → gemini/m');
  } finally {
    child.kill();
    await closed;
  }
});

test('fallback tries three services in configured order again after cooldown and propagates the last failure', async t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const attempts: string[] = [];
  const unavailable = new LlmUnavailable('配額不足', 429, 9);
  let success = true;
  const services = ['A', 'B', 'C'].map(provider => ({
    provider, model: provider.toLowerCase(), async generate(prompt: string, schema: object) {
      assert.equal(prompt, 'prompt');
      assert.deepEqual(schema, { type: 'object' });
      attempts.push(provider);
      if (provider === 'C' && success) return { ok: true };
      throw unavailable;
    },
  }));
  const messages: string[] = [];
  const llm = new FallbackLlmService(services, msg => messages.push(msg));
  const run = () => llm.generate('prompt', { type: 'object' });
  assert.deepEqual(await run(), { ok: true });
  assert.deepEqual(messages, ['A 暫時無法使用，改用 B', 'B 暫時無法使用，改用 C']);
  assert.equal(llm.provider, 'C');
  assert.equal(llm.model, 'c');
  success = false;
  now += 61_000;
  await assert.rejects(run(), error => error === unavailable);
  assert.deepEqual(attempts, ['A', 'B', 'C', 'A', 'B', 'C']);
});
