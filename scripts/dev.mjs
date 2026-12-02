import { spawn, spawnSync } from 'node:child_process';
import { delimiter, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const env = { ...process.env, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1' };
const children = new Set();
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(false);
    process.stdin.pause();
  }
  for (const child of children) child.kill();
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
if (process.stdin.isTTY) {
  // Windows terminals can deliver Ctrl+C as input to the npm script.
  process.stdin.setRawMode(true);
  process.stdin.on('data', chunk => { if (chunk.includes(3)) stop(0); });
}

function run(label, command, args) {
  const child = spawn(command, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  for (const [stream, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    createInterface({ input: stream }).on('line', line => output.write(`[${label}] ${line}\n`));
  }
  return new Promise((done, fail) => {
    child.once('error', fail);
    child.once('close', code => {
      children.delete(child);
      done(code ?? 1);
    });
  });
}

function findPython() {
  const probe = 'import sys,json; assert sys.version_info >= (3,10); print(json.dumps([sys.executable, sys.implementation.cache_tag]))';
  for (const [command, args] of [['python', []], ['py', ['-3']], ['python3', []]]) {
    const result = spawnSync(command, [...args, '-c', probe], { env, encoding: 'utf8', windowsHide: true });
    if (result.status === 0) return JSON.parse(result.stdout);
  }
  throw new Error('找不到 Python 3.10 以上版本，請確認 python、py 或 python3 可執行。');
}

async function main() {
  const [python, tag] = findPython();
  if (env.SYLLABUS_SERVICE_URL) {
    const target = new URL(env.SYLLABUS_SERVICE_URL);
    const port = target.port || '80';
    if (target.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(target.hostname) ||
        (env.NCU_PLANNER_PORT && port !== env.NCU_PLANNER_PORT)) {
      throw new Error('npm run dev 的 SYLLABUS_SERVICE_URL 須指向本機 HTTP 服務，埠號須與 NCU_PLANNER_PORT 一致。');
    }
    env.NCU_PLANNER_PORT = port;
  }
  if (env.GROQ_API_KEY?.trim()) {
    const packages = resolve('.local', 'python-packages', tag);
    env.PYTHONPATH = [packages, env.PYTHONPATH].filter(Boolean).join(delimiter);
    if (spawnSync(python, ['-c', 'from groq import Groq'], { env, stdio: 'ignore', windowsHide: true }).status !== 0) {
      console.log('[dev] 首次使用 Groq，正在安裝專案本機的 Python 套件。');
      const code = await run('pip', python, ['-m', 'pip', 'install', '--target', packages, 'groq']);
      if (stopping) return;
      if (code !== 0) throw new Error('Groq 套件安裝失敗，請確認 pip 與網路連線後重試。');
    }
  }

  const base = `http://127.0.0.1:${env.PORT || 3000}`;
  console.log(`[dev] 讀書規劃器 ${base}/planner/\n[dev] 排程檢視頁 ${base}/`);
  const code = await Promise.race([
    run('python', python, ['syllabus_extracting/web.py']),
    run('node', process.execPath, ['src/server.ts']),
  ]);
  stop(code);
}

main().catch(error => {
  console.error('[dev]', error.message);
  stop(1);
});
