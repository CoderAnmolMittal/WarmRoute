// AWS Lambda entry points.
import { createDynamoStore } from './store/dynamo.js';
import { createCognitoAuth } from './auth.js';
import { createService } from './service.js';
import { handle } from './api.js';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const store = createDynamoStore();
const svc = createService(store, { auth: createCognitoAuth() });

// The web app ships inside this function, so the API Gateway URL serves the whole site over HTTPS
// on one origin (no CloudFront needed; new AWS accounts can't create CloudFront until verified).
const webRoot = fileURLToPath(new URL('../web/', import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

export async function serveStatic(path) {
  let file = normalize(join(webRoot, path === '/' || !path ? 'index.html' : decodeURIComponent(path)));
  if (!file.startsWith(webRoot)) return { statusCode: 403, body: 'Forbidden' };
  let data;
  try {
    data = await readFile(file);
  } catch {
    // Single-page app: unknown paths get the app shell.
    file = join(webRoot, 'index.html');
    data = await readFile(file);
  }
  const type = types[extname(file)] || 'application/octet-stream';
  const text = type.startsWith('text/') || type.includes('svg') || type.includes('json');
  return {
    statusCode: 200,
    headers: { 'content-type': type, 'cache-control': extname(file) === '.html' ? 'no-cache' : 'public, max-age=300' },
    body: text ? data.toString('utf8') : data.toString('base64'),
    isBase64Encoded: !text,
  };
}

// API Gateway HTTP API (payload format 2.0).
export async function handler(event) {
  const method = event.requestContext?.http?.method || 'GET';
  if (!event.rawPath?.startsWith('/api/')) return serveStatic(event.rawPath);
  let body = {};
  if (event.body) {
    try {
      body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body);
    } catch {
      return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) };
    }
  }
  const res = await handle(svc, method, event.rawPath, body, event.headers || {});
  return {
    statusCode: res.status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify(res.body),
  };
}

// EventBridge schedule: refresh tonight's forecast lows for Cold Night Priority.
export async function weatherHandler() {
  const result = await svc.refreshWeather();
  console.log('Weather refreshed', JSON.stringify(result));
  return result;
}

// Amazon Connect: the Garam Call agent behind a real phone number. In a contact flow, capture
// what the caller said (e.g. an Amazon Lex V2 free-text slot), then "Invoke AWS Lambda function"
// with parameter `text`. Play back `say`; loop until `done` is "true".
export async function connectHandler(event) {
  const contactId = event?.Details?.ContactData?.ContactId;
  const text = event?.Details?.Parameters?.text || '';
  const callId = contactId ? `CALL-${contactId.slice(0, 30)}` : undefined;
  try {
    const r = await svc.callTurnForPhone({ callId, text });
    return { say: r.reply.hi, sayEn: r.reply.en, stage: r.stage, done: String(r.stage === 'done'), reference: r.request?.id?.toUpperCase() || '' };
  } catch (e) {
    console.error(e);
    return { say: 'माफ़ कीजिए, कुछ गड़बड़ हो गई। कृपया फिर से कॉल करें।', done: 'true' };
  }
}
