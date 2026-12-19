// "Bas bol do" intake: turn a caretaker's free-text message (Hindi, Hinglish or English)
// into structured needs. Uses an AI model on Amazon Bedrock when enabled, and a
// rule-based Hinglish parser otherwise (and as a fallback if Bedrock is unavailable).
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { ITEMS } from './core.js';

const KEYWORDS = {
  blankets: ['kambal', 'kambl', 'kamble', 'kammal', 'blanket', 'razai', 'rajai', 'rajaai', 'razaai', 'quilt', 'कंबल', 'कम्बल', 'रजाई'],
  jackets: ['jacket', 'jackit', 'jaket', 'jakit', 'coat', 'sweater', 'swetar', 'sweatar', 'hoodie', 'जैकेट', 'स्वेटर', 'कोट'],
  kidswear: ['bacch', 'bachch', 'bache', 'bachon', 'baccho', 'kid', 'child', 'baby', 'बच्च', 'बच्चे', 'बच्चों'],
  people: ['log', 'logon', 'logo', 'people', 'person', 'persons', 'लोग', 'लोगों', 'आदमी'],
};

const WORD_NUMBERS = {
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chah: 6, saat: 7,
  aath: 8, nau: 9, das: 10, gyarah: 11, barah: 12, baarah: 12, pandrah: 15, bees: 20, pachees: 25,
  pachchis: 25, tees: 30, chalis: 40, chaalis: 40, pachas: 50, pachaas: 50, sau: 100,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  twelve: 12, dozen: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
  'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'दस': 10, 'बीस': 20, 'पच्चीस': 25,
  'तीस': 30, 'चालीस': 40, 'पचास': 50, 'सौ': 100,
};

const toAsciiDigits = (s) => s.replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)));

function categoryOf(token) {
  for (const [cat, words] of Object.entries(KEYWORDS)) {
    if (words.some((w) => token.startsWith(w))) return cat;
  }
  return null;
}

export function parseNeedsRules(text) {
  const tokens = toAsciiDigits(String(text).toLowerCase())
    .split(/[^\p{L}\p{M}\d]+/u)
    .filter(Boolean);
  const nums = tokens.map((t, i) => {
    if (/^\d+$/.test(t)) return { i, n: Number(t), word: false };
    if (t in WORD_NUMBERS) return { i, n: WORD_NUMBERS[t], word: true };
    return null;
  }).filter(Boolean);
  const used = new Set();
  const found = {};
  const mentioned = new Set();

  tokens.forEach((t, i) => {
    const cat = categoryOf(t);
    if (!cat || cat in found) return;
    // "bacchon ke sweater" is kidswear, not an adult jacket.
    if (cat === 'jackets' && tokens.slice(Math.max(0, i - 2), i).some((x) => categoryOf(x) === 'kidswear')) return;
    mentioned.add(cat);
    // Prefer a number just before the keyword ("30 kambal"), then just after ("kambal 30").
    // Word numbers like "do" must sit right before the keyword, since "de do" means "give".
    const candidates = nums
      .filter((x) => !used.has(x.i))
      .filter((x) => (x.word ? x.i === i - 1 : Math.abs(x.i - i) <= 3))
      .sort((a, b) => (a.i < i ? 0 : 1) - (b.i < i ? 0 : 1) || Math.abs(a.i - i) - Math.abs(b.i - i));
    if (candidates[0]) {
      used.add(candidates[0].i);
      found[cat] = Math.min(candidates[0].n, 10000);
    }
  });

  const needs = {};
  for (const k of ITEMS) if (k in found) needs[k] = found[k];
  const notes = [];
  const label = { blankets: 'Blankets', jackets: 'Jackets', kidswear: "Children's woollens" };
  for (const k of ITEMS) if (mentioned.has(k) && !(k in found)) notes.push(`${label[k]} mentioned, but no count given`);
  return { needs, people: found.people ?? null, notes, source: 'rules' };
}

const TOOL = {
  toolSpec: {
    name: 'record_needs',
    description: "Record tonight's winter-clothing needs of a night shelter, parsed from the caretaker's message.",
    inputSchema: {
      json: {
        type: 'object',
        properties: {
          blankets: { type: 'integer', description: 'Blankets / kambal / razai needed. Omit if not mentioned.' },
          jackets: { type: 'integer', description: 'Adult jackets, coats or sweaters needed. Omit if not mentioned.' },
          kidswear: { type: 'integer', description: "Children's woollens needed. Omit if no number is given." },
          people: { type: 'integer', description: 'People expected at the shelter tonight, if stated.' },
          notes: { type: 'array', items: { type: 'string' }, description: 'Short English notes a volunteer should know (max 3).' },
        },
      },
    },
  },
};

const SYSTEM =
  'You help night shelters in India ask for winter clothing. Caretakers write in Hindi, Hinglish or English, ' +
  'often informally. Extract only what they need tonight. Map kambal/razai/रजाई to blankets, sweater/coat to jackets, ' +
  "and anything for bacche/children to kidswear. Never invent numbers. Always call record_needs.";

let client;
export async function parseNeedsBedrock(text, { modelId = process.env.BEDROCK_MODEL_ID, send } = {}) {
  client ||= new BedrockRuntimeClient({});
  const call = send || ((cmd) => client.send(cmd));
  const res = await call(
    new ConverseCommand({
      modelId,
      system: [{ text: SYSTEM }],
      messages: [{ role: 'user', content: [{ text: String(text).slice(0, 1000) }] }],
      toolConfig: { tools: [TOOL], toolChoice: { any: {} } },
      inferenceConfig: { maxTokens: 300, temperature: 0 },
    })
  );
  const use = res.output?.message?.content?.find((c) => c.toolUse)?.toolUse;
  if (!use) throw new Error('Model did not return structured needs');
  const input = use.input || {};
  const needs = {};
  for (const k of ITEMS) {
    const n = Math.floor(Number(input[k]));
    if (Number.isFinite(n) && n >= 0) needs[k] = Math.min(n, 10000);
  }
  const people = Number.isFinite(Number(input.people)) ? Math.floor(Number(input.people)) : null;
  const notes = Array.isArray(input.notes) ? input.notes.slice(0, 3).map((n) => String(n).slice(0, 120)) : [];
  return { needs, people, notes, source: 'bedrock' };
}

export async function parseNeeds(text, opts = {}) {
  if (!String(text || '').trim()) return { needs: {}, people: null, notes: [], source: 'rules' };
  const useBedrock = opts.mode ? opts.mode === 'bedrock' : process.env.INTAKE_MODE === 'bedrock';
  if (useBedrock) {
    try {
      return await parseNeedsBedrock(text, opts);
    } catch (e) {
      console.warn('Bedrock intake failed, using rules:', e.message);
    }
  }
  return parseNeedsRules(text);
}
