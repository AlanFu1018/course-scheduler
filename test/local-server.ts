import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export async function withLocalServer(cwd: string, dbPaths: Record<string, string>, run: (base: string) => Promise<void>) {
  const env = { ...process.env };
  delete env.SYLLABUS_DB_PATH;
  delete env.PLANNING_DB_PATH;
  const server = spawn(process.execPath, [fileURLToPath(new URL('../src/server.ts', import.meta.url))], {
    cwd, env: { ...env, ...dbPaths, NODE_ENV: 'test', PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const closed = once(server, 'close');
  let stderr = '';
  server.stderr.on('data', chunk => { stderr += chunk; });
  try {
    const lines = createInterface({ input: server.stdout });
    const first = await Promise.race([once(lines, 'line'), closed.then(() => { throw new Error(stderr); })]);
    await run(String(first[0]));
  } finally { server.kill(); await closed; }
}
