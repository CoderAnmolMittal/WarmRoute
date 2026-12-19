import test from 'node:test';
import assert from 'node:assert/strict';
import { matchLandmark, newCall, takeTurn } from '../src/callagent.js';

const talk = async (lines, mode = 'rules', send) => {
  const c = newCall('t', 0);
  let r = await takeTurn(c, '', { mode });
  for (const l of lines) r = await takeTurn(c, l, { mode, send });
  return { c, r };
};

test('landmarks in Hinglish and Devanagari', () => {
  assert.equal(matchLandmark('nizamuddin dargah ke bahar')?.name, 'Nizamuddin');
  assert.equal(matchLandmark('कश्मीरी गेट')?.name, 'Kashmere Gate ISBT');
  assert.equal(matchLandmark('pata nahi'), null);
});

test('everything in one breath goes straight to confirmation', async () => {
  const { c, r } = await talk(['AIIMS ke bahar 5 log hain, 5 kambal aur 2 bacchon ke sweater']);
  assert.equal(c.stage, 'confirm');
  assert.deepEqual(c.needs, { blankets: 5, kidswear: 2 });
  assert.match(r.reply.en, /5 people near AIIMS/);
});

test('alone, no count: one blanket', async () => {
  const { c } = await talk(['yamuna pushta', 'main akela hoon', 'kambal']);
  assert.equal(c.people, 1);
  assert.deepEqual(c.needs, { blankets: 1 });
});

test('unknown place asks again, then offers location sharing', async () => {
  const { c, r } = await talk(['pata nahi bhai']);
  assert.equal(c.stage, 'location');
  assert.match(r.reply.en, /Share my location/);
});

test('saying no restarts the count', async () => {
  const { c, r } = await talk(['saket 2 log 2 kambal', 'nahi']);
  assert.equal(c.people, null);
  assert.match(r.reply.en, /try again/);
});

test('Bedrock path extracts slots; falls back when it fails', async () => {
  const send = async () => ({ output: { message: { content: [{ toolUse: { input: { place: 'Chandni Chowk', people: 3, blankets: 3 } } }] } } });
  const { c } = await talk(['chandni chowk mein teen log, kambal chahiye'], 'bedrock', send);
  assert.equal(c.landmark, 'Chandni Chowk');
  assert.equal(c.stage, 'confirm');
  const fail = async () => { throw new Error('down'); };
  const { c: c2 } = await talk(['karol bagh 4 log 4 kambal'], 'bedrock', fail);
  assert.equal(c2.stage, 'confirm');
});
