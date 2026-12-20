import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanPlace, makeGeocoder, queryVariants } from '../src/geocode.js';

test('keeps the address, drops counts and filler', () => {
  assert.equal(cleanPlace('main karnal sector 13 mein hoon, 3 log hain 3 kambal chahiye'), 'karnal sector 13');
  assert.equal(cleanPlace('पता नहीं'), '');
});

test('Hindi place names get an English variant', () => {
  assert.deepEqual(queryVariants('करनाल सेक्टर 13'), ['करनाल सेक्टर 13', 'Karnal sector 13', 'Karnal']);
});

test('falls through query variants until OpenStreetMap finds one', async () => {
  const asked = [];
  const fetchImpl = async (url) => {
    const q = url.searchParams.get('q');
    asked.push(q);
    const hit = q === 'Karnal sector 13' ? [{ lat: '29.6857', lon: '76.9905', display_name: 'Sector 13, Karnal, Haryana, India' }] : [];
    return { ok: true, json: async () => hit };
  };
  const geocode = makeGeocoder({ providers: ['nominatim'], fetchImpl });
  const r = await geocode('करनाल सेक्टर 13');
  assert.deepEqual(asked, ['करनाल सेक्टर 13', 'Karnal sector 13']);
  assert.equal(r.name, 'Sector 13, Karnal');
  assert.equal(r.lat, 29.6857);
});

test('returns null when nothing is found or providers fail', async () => {
  const geocode = makeGeocoder({ providers: ['nominatim'], fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(await geocode('somewhere'), null);
  assert.equal(await makeGeocoder({ providers: ['nominatim'] })('pata nahi'), null);
});
