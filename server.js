// Local dev server: serves the web app and the same API the Lambda serves.
// Uses an in-memory store by default, or DynamoDB when TABLE_NAME is set
// (point DYNAMODB_ENDPOINT at DynamoDB Local or LocalStack to stay offline).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { createMemoryStore } from './src/store/memory.js';
import { createDynamoStore } from './src/store/dynamo.js';
import { createService } from './src/service.js';
import { handle } from './src/api.js';

const root = join(fileURLToPath(new URL('.', import.meta.url)), 'web');
const port = Number(process.env.PORT || 3000);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

const store = process.env.TABLE_NAME
  ? createDynamoStore({
      client: new DynamoDBClient(process.env.DYNAMODB_ENDPOINT ? { endpoint: process.env.DYNAMODB_ENDPOINT } : {}),
    })
  : createMemoryStore();
const svc = createService(store);
if (store.kind === 'memory') await svc.reset();

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        res.writeHead(400).end('{"error":"Invalid JSON"}');
        return;
      }
      const out = await handle(svc, req.method, url.pathname, body, { allowReset: true });
      res.writeHead(out.status, { 'content-type': 'application/json' }).end(JSON.stringify(out.body));
      return;
    }
    const file = normalize(join(root, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!file.startsWith(root)) return res.writeHead(403).end();
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' }).end(data);
    } catch {
      res.writeHead(404).end('Not found');
    }
  })
  .listen(port, () => console.log(`WarmRoute running on http://localhost:${port} (${store.kind} store)`));
