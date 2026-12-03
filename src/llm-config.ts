import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const providers = ['gemini', 'groq'] as const;
type Provider = typeof providers[number];
export const defaultModels = { gemini: 'gemini-3.1-flash-lite', groq: 'openai/gpt-oss-120b' };
export const defaultRequestTokens = { gemini: 200_000, groq: 3_500 };
export const keyVariables = { gemini: 'GEMINI_API_KEY', groq: 'GROQ_API_KEY' } as const;
const defaultPath = fileURLToPath(new URL('../config/llm.yaml', import.meta.url));
type Fail = (key: string, reason: string) => never;

// Offline YAML subset: block mappings, scalar lists and single-line provider mappings.
// Scalar values are identifiers, optionally quoted, or booleans. Reject other syntax.
function parseConfigYaml(source: string, fail: Fail): unknown {
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/).map((raw, i) => {
    const line = raw.replace(/(?:^|\s+)#.*$/, '').trimEnd();
    return { indent: /^ */.exec(line)![0].length, text: line.trimStart(), line, number: i + 1 };
  }).filter(row => row.line);
  let pos = 0;

  function scalar(value: string, path: string): string | boolean | number {
    if (path.endsWith('.max_request_tokens') && /^\d+$/.test(value)) return Number(value);
    if (['true', 'True', 'TRUE'].includes(value)) return true;
    if (['false', 'False', 'FALSE'].includes(value)) return false;
    const quoted = /^(["'])([A-Za-z0-9_.:/+-]*)\1$/.exec(value);
    if (quoted) return quoted[2];
    if (!/^[A-Za-z0-9_][A-Za-z0-9_./+-]*$/.test(value) || /^(null|0o[0-7]+|0x[\da-f]+)$/i.test(value)
      || Number.isFinite(Number(value))) fail(path, '需要識別字串或布林值，純數字字串請加引號');
    return value;
  }

  function entry(text: string, path: string) {
    const pair = /^([A-Za-z_][\w-]*):(?: +(.*))?$/.exec(text);
    if (!pair) fail(path || 'planner', '無效的 YAML 欄位格式');
    return { key: pair[1], raw: pair[2] ?? '', field: path ? path + '.' + pair[1] : pair[1] };
  }

  function mapping(indent: number, path: string) {
    const result: Record<string, unknown> = Object.create(null);
    while (pos < lines.length && lines[pos].indent >= indent) {
      const row = lines[pos++];
      if (row.indent !== indent || row.line.includes('\t')) fail(path || 'planner', '第 ' + row.number + ' 行縮排或定位字元無效');
      const { key, raw, field } = entry(row.text, path);
      if (Object.hasOwn(result, key)) fail(field, '欄位重複');
      const next = lines[pos];
      if (!raw && next && next.indent > indent) {
        if (next.text.startsWith('- ')) {
          const items = [];
          while (pos < lines.length && lines[pos].indent === next.indent && lines[pos].text.startsWith('- ')) {
            const item = lines[pos++];
            if (item.line.includes('\t')) fail(field, '請使用空格縮排');
            items.push(scalar(item.text.slice(2).trim(), field));
          }
          result[key] = items;
        } else {
          result[key] = mapping(next.indent, field);
        }
      } else if (raw.startsWith('[') && raw.endsWith(']')) {
        const body = raw.slice(1, -1).trim();
        result[key] = body ? body.split(',').map(item => scalar(item.trim(), field)) : [];
      } else if (raw.startsWith('{') && raw.endsWith('}')) {
        const obj = Object.create(null);
        const body = raw.slice(1, -1).trim();
        for (const item of body ? body.split(',') : []) {
          const child = entry(item.trim(), field);
          if (Object.hasOwn(obj, child.key)) fail(child.field, '欄位重複');
          obj[child.key] = scalar(child.raw, child.field);
        }
        result[key] = obj;
      } else {
        result[key] = raw ? scalar(raw, field) : null;
      }
    }
    return result;
  }
  return mapping(0, '');
}

export function loadPlannerConfig(env: NodeJS.ProcessEnv) {
  const path = env.LLM_CONFIG_PATH?.trim() || defaultPath;
  const fail: Fail = (key, reason) => { throw new Error(path + ' 的 ' + key + '：' + reason); };
  let yaml: string | undefined;
  try {
    yaml = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') fail('planner', '無法讀取設定檔');
  }
  function fields(value: unknown, key: string, allowed: readonly string[]) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(key || 'planner', '需要對應表');
    for (const name of Object.keys(value as object)) {
      if (!allowed.includes(name)) fail(key ? key + '.' + name : name, key === 'planner.providers' ? '未知供應商' : '未知欄位');
    }
    return value as Record<string, unknown>;
  }
  function provider(value: unknown, key: string): Provider {
    if (value === 'gemini' || value === 'groq') return value;
    return fail(key, '供應商必須是 gemini 或 groq');
  }
  function mode(value: unknown, key: string): Provider | 'auto' {
    if (value === 'auto' || value === 'gemini' || value === 'groq') return value;
    return fail(key, '必須是 auto、gemini 或 groq');
  }
  const root = yaml === undefined ? { planner: {} } : fields(parseConfigYaml(yaml, fail), '', ['planner']);
  const config = fields(root.planner, 'planner', ['provider', 'fallback_order', 'providers']);
  const { provider: configuredMode = 'auto', providers: configuredProviders = {}, fallback_order: rawOrder = providers } = config;
  const selection = mode(configuredMode, 'planner.provider');
  const orderKey = 'planner.fallback_order';
  if (!Array.isArray(rawOrder) || !rawOrder.length) return fail(orderKey, '需要非空的供應商清單');
  const order = rawOrder.map((item, i) => provider(item, orderKey + '[' + i + ']'));
  if (new Set(order).size !== order.length) fail(orderKey, '供應商不得重複');
  const entries = fields(configuredProviders, 'planner.providers', providers);
  const enabled = new Set<Provider>();
  const models = { ...defaultModels };
  const maxRequestTokens = { ...defaultRequestTokens };
  for (const name of providers) {
    const key = 'planner.providers.' + name;
    const { [name]: settings = {} } = entries;
    const entry = fields(settings, key, ['enabled', 'model', 'max_request_tokens']);
    if (entry.max_request_tokens !== undefined) {
      const limit = entry.max_request_tokens;
      if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) return fail(key + '.max_request_tokens', '需要正整數');
      maxRequestTokens[name] = limit;
    }
    if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') fail(key + '.enabled', '需要布林值 true 或 false');
    if (entry.enabled !== false) enabled.add(name);
    if (entry.model !== undefined) {
      if (typeof entry.model !== 'string' || !entry.model.trim()) return fail(key + '.model', '需要非空的模型字串');
      models[name] = entry.model;
    }
    const variable = name.toUpperCase() + '_MODEL';
    models[name] = env[variable]?.trim() || models[name];
    if (/[\r\n]/.test(models[name])) fail(key + '.model (' + variable + ')', '模型名稱必須為單行字串');
  }
  function checkEnabled(selected: Provider | 'auto', key: string) {
    if (selected !== 'auto' && !enabled.has(selected)) fail(key, '選取的 ' + selected + ' 已在 planner.providers.' + selected + '.enabled 停用');
  }
  checkEnabled(selection, 'planner.provider');
  const override = env.PLANNER_LLM?.trim();
  const selected = override ? mode(override, 'planner.provider (PLANNER_LLM)') : selection;
  checkEnabled(selected, 'planner.provider (PLANNER_LLM)');
  const allowed = (selected === 'auto' ? order : [selected]).filter(name => enabled.has(name));
  return { allowed, models, maxRequestTokens };
}
