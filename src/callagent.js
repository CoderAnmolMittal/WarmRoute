// "Garam Call": a voice helpline agent for people sleeping on the street (or a passer-by
// calling for them). It asks, in Hindi, where they are, how many people, and what they need,
// then files a street request that volunteers can deliver to.
//
// Today it runs in the browser (speech in, speech out). The same turn API is what an
// Amazon Connect contact flow + Lambda would call to put it on a real phone number.
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { ITEMS, total } from './core.js';
import { parseNeedsRules } from './intake.js';

// Well-known Delhi places people name when asked "where are you?".
export const LANDMARKS = [
  { name: 'Kashmere Gate ISBT', lat: 28.6675, lng: 77.228, keys: ['kashmere', 'kashmiri', 'kashmir gate', 'isbt', 'कश्मीरी', 'कश्मीर'] },
  { name: 'Nizamuddin', lat: 28.5893, lng: 77.2507, keys: ['nizamuddin', 'nizam', 'निज़ामुद्दीन', 'निजामुद्दीन'] },
  { name: 'AIIMS', lat: 28.5672, lng: 77.21, keys: ['aiims', 'aims', 'safdarjung', 'एम्स', 'सफदरजंग'] },
  { name: 'Sarai Kale Khan', lat: 28.5889, lng: 77.258, keys: ['sarai', 'kale khan', 'सराय'] },
  { name: 'Jahangirpuri', lat: 28.728, lng: 77.17, keys: ['jahangirpuri', 'jahangir', 'जहांगीरपुरी'] },
  { name: 'Lajpat Nagar', lat: 28.5677, lng: 77.2433, keys: ['lajpat', 'लाजपत'] },
  { name: 'Rohini', lat: 28.7158, lng: 77.113, keys: ['rohini', 'रोहिणी'] },
  { name: 'Mayur Vihar', lat: 28.6046, lng: 77.295, keys: ['mayur', 'मयूर'] },
  { name: 'Connaught Place', lat: 28.6315, lng: 77.2167, keys: ['connaught', 'cp ', 'rajiv chowk', 'कनॉट', 'राजीव चौक'] },
  { name: 'New Delhi Railway Station', lat: 28.643, lng: 77.2194, keys: ['railway station', 'new delhi station', 'paharganj', 'station', 'स्टेशन', 'पहाड़गंज'] },
  { name: 'Chandni Chowk', lat: 28.6506, lng: 77.2303, keys: ['chandni', 'jama masjid', 'चांदनी', 'जामा मस्जिद'] },
  { name: 'Karol Bagh', lat: 28.6519, lng: 77.1909, keys: ['karol', 'करोल'] },
  { name: 'ITO', lat: 28.628, lng: 77.241, keys: ['ito ', 'आईटीओ'] },
  { name: 'Yamuna Bazaar (Hanuman Mandir)', lat: 28.661, lng: 77.238, keys: ['yamuna', 'hanuman mandir', 'pushta', 'यमुना', 'हनुमान मंदिर'] },
  { name: 'Anand Vihar ISBT', lat: 28.6469, lng: 77.3159, keys: ['anand vihar', 'आनंद विहार'] },
  { name: 'Saket', lat: 28.5245, lng: 77.2066, keys: ['saket', 'साकेत'] },
];

export function matchLandmark(text) {
  const t = ` ${String(text || '').toLowerCase()} `;
  // Prefer the most specific (longest) key that matches.
  let best = null;
  for (const l of LANDMARKS)
    for (const k of l.keys) if (t.includes(k) && (!best || k.length > best.k.length)) best = { l, k };
  return best?.l || null;
}

const YES = /\b(haan|haa|han|ha|ji|jee|yes|yeah|sahi|theek|thik|ok|okay|bilkul)\b|हाँ|हां|जी|सही|ठीक/i;
const NO = /\b(nahi|nahin|na|no|galat|nope)\b|नहीं|ना|गलत/i;
const ALONE = /\b(akela|akeli|akele|alone|sirf main|bas main|myself)\b|अकेला|अकेली/i;
const ANYTHING = /\b(kuch bhi|sab kuch|garam kapd|kapde|kapda|anything|everything|warm clothes)\b|कुछ भी|गरम कपड़े|कपड़े/i;
const MENTION = {
  blankets: /kambal|blanket|razai|rajai|कंबल|कम्बल|रजाई/i,
  jackets: /jacket|sweater|coat|जैकेट|स्वेटर|कोट/i,
  kidswear: /bacch|bache|kid|child|बच्च/i,
};
const NUM_WORDS = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10 };

function firstNumber(text) {
  const t = String(text).replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d))).toLowerCase();
  const m = t.match(/\d+/);
  if (m) return Number(m[0]);
  for (const w of t.split(/[^\p{L}\p{M}\d]+/u)) if (w in NUM_WORDS) return NUM_WORDS[w];
  return null;
}

const NEED_HI = { blankets: 'कंबल', jackets: 'जैकेट', kidswear: 'बच्चों के गरम कपड़े' };
const NEED_EN = { blankets: 'blankets', jackets: 'jackets', kidswear: "kids' woollens" };
const describe = (needs, words, and) =>
  ITEMS.filter((k) => needs[k]).map((k) => `${needs[k]} ${words[k]}`).join(and);

export function newCall(id, now) {
  return { id, at: now, stage: 'location', people: null, needs: {}, pendingItems: [], landmark: null, lat: null, lng: null, locationSource: null, misses: 0, done: false, turns: [] };
}

const QUESTIONS = {
  location: {
    hi: 'नमस्ते, गरम कॉल में आपका स्वागत है। आप अभी कहाँ हैं? पास की कोई जगह या मेट्रो स्टेशन बताइए।',
    en: "Hello, this is Garam Call. Where are you right now? Tell me a nearby place or metro station.",
  },
  locationAgain: {
    hi: 'माफ़ कीजिए, जगह समझ नहीं आई। किसी बड़ी जगह का नाम बताइए, या "मेरी लोकेशन भेजें" दबाइए।',
    en: "Sorry, I didn't catch the place. Name a big landmark, or tap “Share my location”.",
  },
  people: { hi: 'आपके साथ कितने लोग हैं?', en: 'How many people are with you?' },
  needs: { hi: 'क्या चाहिए? कंबल, जैकेट, या बच्चों के गरम कपड़े?', en: "What do you need? Blankets, jackets, or kids' woollens?" },
  redo: { hi: 'ठीक है, फिर से बताइए। कितने लोग हैं और क्या चाहिए?', en: "Okay, let's try again. How many people, and what do you need?" },
};

function confirmText(c) {
  return {
    hi: `तो ${c.landmark} के पास ${c.people} लोग हैं, और आपको ${describe(c.needs, NEED_HI, ', ')} चाहिए। सही है? हाँ या ना बोलिए।`,
    en: `So, ${c.people} ${c.people === 1 ? 'person' : 'people'} near ${c.landmark}, needing ${describe(c.needs, NEED_EN, ', ')}. Is that right? Say yes or no.`,
  };
}

// Decide what to ask next from the slots we have.
export function nextStage(c) {
  if (c.lat == null) return 'location';
  if (!c.people) return 'people';
  if (!total(c.needs)) return 'needs';
  return 'confirm';
}

function fillPending(c) {
  if (!c.people) return;
  for (const k of c.pendingItems) if (!c.needs[k]) c.needs[k] = c.people;
  c.pendingItems = [];
}

// Merge what the caller just said into the call's slots (rule-based understanding).
export function understandTurn(c, text) {
  const out = { confirmed: false, rejected: false };
  if (c.stage === 'confirm') {
    if (NO.test(text) && !YES.test(text)) {
      out.rejected = true;
      c.people = null;
      c.needs = {};
      return out;
    }
    if (YES.test(text)) {
      out.confirmed = true;
      return out;
    }
  }
  const lm = matchLandmark(text);
  if (lm && c.lat == null) Object.assign(c, { landmark: lm.name, lat: lm.lat, lng: lm.lng, locationSource: 'landmark' });

  const parsed = parseNeedsRules(text);
  if (parsed.people) c.people = parsed.people;
  else if (ALONE.test(text)) c.people = 1;
  else if (c.stage === 'people' && !total(parsed.needs)) c.people = firstNumber(text) ?? c.people;

  for (const k of ITEMS) if (parsed.needs[k]) c.needs[k] = parsed.needs[k];
  // "kambal chahiye" with no count: one per person.
  // "bacchon ke sweater" is kids' wear, not an adult jacket.
  const adultText = text.replace(/(bacch|bache|bachch|kid|child|बच्च)\S*\s+(ke|ka|ki|के|का|की|for)?\s*\S+/gi, ' ');
  const mentioned = ITEMS.filter((k) => !parsed.needs[k] && MENTION[k].test(k === 'jackets' ? adultText : text));
  if (ANYTHING.test(text) && !total(parsed.needs) && !mentioned.length) mentioned.push('blankets');
  c.pendingItems.push(...mentioned.filter((k) => !c.pendingItems.includes(k)));
  fillPending(c);
  return out;
}

export function replyFor(c, { rejected } = {}) {
  if (rejected) return QUESTIONS.redo;
  if (c.stage === 'location' && c.lat == null && c.misses > 0) return QUESTIONS.locationAgain;
  if (c.stage === 'confirm') return confirmText(c);
  return QUESTIONS[c.stage];
}

// ---- Bedrock version: the model extracts slots and writes the reply ----
const TOOL = {
  toolSpec: {
    name: 'call_update',
    description: 'Record what the caller said and what to say back.',
    inputSchema: {
      json: {
        type: 'object',
        properties: {
          place: { type: 'string', description: 'Landmark, area or metro station the caller says they are near, if said.' },
          people: { type: 'integer', description: 'Number of people needing help, if said. "akela" = 1.' },
          blankets: { type: 'integer' },
          jackets: { type: 'integer' },
          kidswear: { type: 'integer', description: "Children's woollens." },
          confirmed: { type: 'boolean', description: 'True only if the caller just said yes to your summary.' },
          rejected: { type: 'boolean', description: 'True if the caller said your summary is wrong.' },
        },
      },
    },
  },
};
const SYSTEM =
  'You are Garam Call, a warm, patient helpline for people sleeping outside in the Delhi winter. Callers speak ' +
  'Hindi, Hinglish or English, often briefly, sometimes distressed. Extract only what they actually said. If they ' +
  'ask for blankets without a number, use one per person. Never invent a place. Always call call_update.';

let client;
export async function understandTurnBedrock(c, text, { modelId = process.env.BEDROCK_MODEL_ID, send } = {}) {
  client ||= new BedrockRuntimeClient({});
  const call = send || ((cmd) => client.send(cmd));
  const history = c.turns.slice(-8).flatMap((t) => [
    { role: 'user', content: [{ text: t.caller || '(silence)' }] },
    { role: 'assistant', content: [{ text: t.agent }] },
  ]);
  const state = `Known so far: place=${c.landmark ?? 'unknown'}, people=${c.people ?? 'unknown'}, needs=${JSON.stringify(c.needs)}, stage=${c.stage}.`;
  const res = await call(
    new ConverseCommand({
      modelId,
      system: [{ text: `${SYSTEM}\n${state}` }],
      messages: [...history, { role: 'user', content: [{ text: String(text).slice(0, 500) }] }],
      toolConfig: { tools: [TOOL], toolChoice: { any: {} } },
      inferenceConfig: { maxTokens: 200, temperature: 0 },
    })
  );
  const input = res.output?.message?.content?.find((x) => x.toolUse)?.toolUse?.input;
  if (!input) throw new Error('No structured output');
  const out = { confirmed: c.stage === 'confirm' && !!input.confirmed, rejected: c.stage === 'confirm' && !!input.rejected };
  if (out.rejected) {
    c.people = null;
    c.needs = {};
    return out;
  }
  if (input.place && c.lat == null) {
    const lm = matchLandmark(input.place) || matchLandmark(text);
    if (lm) Object.assign(c, { landmark: lm.name, lat: lm.lat, lng: lm.lng, locationSource: 'landmark' });
    else out.place = input.place;
  }
  if (Number.isInteger(input.people) && input.people > 0 && input.people < 500) c.people = input.people;
  for (const k of ITEMS) if (Number.isInteger(input[k]) && input[k] > 0 && input[k] < 1000) c.needs[k] = input[k];
  return out;
}

// One conversational turn. Returns the updated call and what to say.
export async function takeTurn(c, text, opts = {}) {
  const said = String(text || '').trim();
  let res;
  const useBedrock = opts.mode ? opts.mode === 'bedrock' : process.env.INTAKE_MODE === 'bedrock';
  if (said) {
    if (useBedrock) {
      try {
        res = await understandTurnBedrock(c, said, opts);
      } catch (e) {
        console.warn('Bedrock call turn failed, using rules:', e.message);
      }
    }
    res ||= understandTurn(c, said);
  } else res = {};
  // Not a landmark we know? Look the place up (Amazon Location Service / OpenStreetMap).
  if (said && c.lat == null && opts.geocode && (c.stage === 'location' || res.place)) {
    try {
      const hit = await opts.geocode(res.place || said);
      if (hit) Object.assign(c, { landmark: hit.name, lat: hit.lat, lng: hit.lng, locationSource: hit.source });
    } catch (e) {
      console.warn('Geocoding failed:', e.message);
    }
  }
  const before = c.stage;
  c.stage = res.confirmed ? 'done' : nextStage(c);
  if (c.stage === 'location' && before === 'location' && said) c.misses += 1;
  if (res.confirmed) c.done = true;
  const reply = c.done ? null : replyFor(c, res);
  return { call: c, reply, confirmed: !!res.confirmed };
}
