import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';

// Each connection negotiates its own transport headers.
function endToEndHeaders(headers: IncomingHttpHeaders) {
  const copy = { ...headers };
  const connection = headers.connection?.toLowerCase().split(',').map(name => name.trim()) ?? [];
  for (const name of [...connection, 'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
    'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade']) delete copy[name];
  return copy;
}

export function proxySyllabus(request: IncomingMessage, response: ServerResponse, target: URL, path: string) {
  const headers = endToEndHeaders(request.headers);
  headers.host = target.host;
  delete headers.origin; // The server already checked the browser's origin.
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  const upstream = send(target, { method: request.method, path, headers }, incoming => {
    const headers = endToEndHeaders(incoming.headers);
    if (path.startsWith('/api/')) headers['cache-control'] = 'no-store';
    response.writeHead(incoming.statusCode!, headers);
    incoming.on('error', () => response.destroy());
    response.on('close', () => incoming.destroy());
    incoming.pipe(response);
  });
  upstream.on('error', () => {
    if (response.destroyed) return;
    if (response.headersSent) return response.destroy();
    response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ error: '無法連線至課綱服務，請確認 Python 服務已啟動。' }));
  });
  response.on('close', () => upstream.destroy());
  request.on('error', () => upstream.destroy());
  request.pipe(upstream);
}
