import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNeeds, parseNeedsBedrock, parseNeedsRules } from '../src/intake.js';

test('Hinglish message', () => {
  const r = parseNeedsRules('aaj raat 30 kambal aur 10 jacket chahiye, bacche bhi hain');
  assert.deepEqual(r.needs, { blankets: 30, jackets: 10 });
  assert.match(r.notes[0], /no count/);
});

test('Devanagari digits and Hindi number words', () => {
  assert.deepEqual(parseNeedsRules('आज रात ४० कंबल और बीस जैकेट चाहिए').needs, { blankets: 40, jackets: 20 });
});

test('"de do" is not the number two', () => {
  const r = parseNeedsRules('Kambal de do bhai, 60 log hain, 15 bacchon ke sweater');
  assert.deepEqual(r.needs, { kidswear: 15 });
  assert.equal(r.people, 60);
});

test('English with number words', () => {
  assert.deepEqual(parseNeedsRules('need 25 blankets, twelve jackets and 8 kids sweaters').needs, {
    blankets: 25, jackets: 12, kidswear: 8,
  });
});

test('Bedrock path reads the tool call', async () => {
  const send = async () => ({
    output: { message: { content: [{ toolUse: { name: 'record_needs', input: { blankets: 30, kidswear: 12, people: 70, notes: ['Two infants'] } } }] } },
  });
  const r = await parseNeedsBedrock('kuch bhi', { modelId: 'test', send });
  assert.deepEqual(r, { needs: { blankets: 30, kidswear: 12 }, people: 70, notes: ['Two infants'], source: 'bedrock' });
});

test('falls back to rules when Bedrock fails', async () => {
  const send = async () => { throw new Error('AccessDenied'); };
  const r = await parseNeeds('20 kambal', { mode: 'bedrock', send });
  assert.equal(r.source, 'rules');
  assert.deepEqual(r.needs, { blankets: 20 });
});
