import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import worker from './worker.mjs';

try { process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))); }
catch (error) { if (error.code !== 'ENOENT') throw new Error('릴레이 환경 파일을 읽을 수 없습니다.'); }
const port = Number(process.env.PORT || 8787);
const env = {
  LLM_API_KEY: process.env.LLM_API_KEY, LLM_MODEL: process.env.LLM_MODEL,
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS ?? 'http://127.0.0.1:8765,http://localhost:8000,http://127.0.0.1:8000',
};
createServer(async (req, res) => {
  try {
    const headers = new Headers();
    for (const key of ['origin', 'content-type', 'content-length']) {
      if (req.headers[key]) headers.set(key, req.headers[key]);
    }
    headers.set('CF-Connecting-IP', req.socket.remoteAddress || 'local');
    const init = { method: req.method, headers };
    if (req.method === 'POST') Object.assign(init, { body: req, duplex: 'half' });
    const result = await worker.fetch(new Request(new URL(req.url, 'http://localhost'), init), env);
    res.writeHead(result.status, Object.fromEntries(result.headers));
    res.end(Buffer.from(await result.arrayBuffer()));
  } catch { res.writeHead(400).end(); }
}).listen(port, '127.0.0.1', () => console.log(`로컬 릴레이 http://127.0.0.1:${port}/api/answer`));
