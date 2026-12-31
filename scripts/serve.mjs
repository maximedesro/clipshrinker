import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../public', import.meta.url));
const rules = (await readFile(resolve(root, '_headers'), 'utf8')).trim().split('\n');
const headers = {};
for (const line of rules.slice(1, rules.indexOf('/engine/*'))) {
  const colon = line.indexOf(':');
  headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
}
if (process.env.FOLD_SINGLE_THREAD === '1') delete headers['Cross-Origin-Embedder-Policy'];

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
  '.gz': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8',
  '.xz': 'application/octet-stream',
};
const port = Number(process.env.PORT || 8787);
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    if (process.env.FOLD_TEST_AUDIT === '1') console.log(JSON.stringify([request.method, request.url]));
    const path = resolve(root, '.' + (pathname.endsWith('/') ? pathname + 'index.html' : pathname));
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    if (!path.startsWith(root + sep) || pathname.startsWith('/_')) throw new Error();
    const asset = await stat(path);
    if (!asset.isFile()) throw new Error();
    response.writeHead(200, {
      ...headers,
      'Content-Type': types[extname(path)] || 'application/octet-stream',
      'Content-Length': asset.size,
      'Cache-Control': pathname.startsWith('/engine/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(path).on('error', () => response.destroy()).pipe(response);
  } catch {
    response.writeHead(404, headers).end();
  }
});
server.listen(port, '127.0.0.1', () => console.log(`ClipShrinker at http://127.0.0.1:${server.address().port}/`));
