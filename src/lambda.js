// AWS Lambda entry points.
import { createDynamoStore } from './store/dynamo.js';
import { createCognitoAuth } from './auth.js';
import { createService } from './service.js';
import { handle } from './api.js';

const store = createDynamoStore();
const svc = createService(store, { auth: createCognitoAuth() });

// API Gateway HTTP API (payload format 2.0).
export async function handler(event) {
  const method = event.requestContext?.http?.method || 'GET';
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
