// Local dev server: serves the web app and the same API the Lambda serves.
// In-memory store and built-in sign-in by default. Set TABLE_NAME (and DYNAMODB_ENDPOINT for
// DynamoDB Local) to use DynamoDB, and USER_POOL_ID + USER_POOL_CLIENT_ID to use Cognito.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { createMemoryStore } from './src/store/memory.js';
import { createDynamoStore } from './src/store/dynamo.js';
import { createCognitoAuth, createLocalAuth } from './src/auth.js';
import { createService } from './src/service.js';
import { handle } from './src/api.js';

const root = join(fileURLToPath(new URL('.', import.meta.url)), 'web');
const port = Number(process.env.PORT || 3000);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

const store = process.env.TABLE_NAME
  ? createDynamoStore({ client: new DynamoDBClient(process.env.DYNAMODB_ENDPOINT ? { endpoint: process.env.DYNAMODB_ENDPOINT } : {}) })
  : createMemoryStore();
const auth = process.env.USER_POOL_ID ? createCognitoAuth() : createLocalAuth(store);
process.env.ALLOW_DEMO_RESET ??= 'true';
process.env.ADMIN_EMAILS ??= 'admin@demo.warmroute.app';
const svc = createService(store, { auth });
if ((await store.list('shelter')).length === 0) await svc.reset();
if (auth.kind === 'local') await auth.ensureUser({ email: 'admin@demo.warmroute.app', password: 'WarmRoute2026', name: 'Demo Admin' });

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
      const out = await handle(svc, req.method, url.pathname, body, req.headers);
      res.writeHead(out.status, { 'content-type': 'application/json' }).end(JSON.stringify(out.body));
      return;
    }
    let file = normalize(join(root, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)));
    if (!file.startsWith(root)) return res.writeHead(403).end();
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' }).end(data);
    } catch {
      // Single-page app: unknown paths get the app shell.
      res.writeHead(200, { 'content-type': types['.html'] }).end(await readFile(join(root, 'index.html')));
    }
  })
  .listen(port, () => console.log(`WarmRoute running on http://localhost:${port} (${store.kind} store, ${auth.kind} sign-in)`));
