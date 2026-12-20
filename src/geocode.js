// Turn whatever a caller says ("करनाल सेक्टर 13", "Lucknow station ke bahar") into coordinates.
// In AWS: Amazon Location Service (Places v2 Geocode). Anywhere: OpenStreetMap Nominatim as a
// free fallback. Every provider is tried with a few cleaned-up versions of the query.
import { GeoPlacesClient, GeocodeCommand } from '@aws-sdk/client-geo-places';
import { matchLandmark } from './callagent.js';

const FILLER = new Set(
  ('main mai mein me hum ham hoon hu hun hain hai ho ke ki ka ko paas pass near nearby mein abhi yahan yaha ' +
   'pata nahi nahin malum maloom dont don\'t know kuch bahar andar bhai bhaiya ji sir madam i im i\'m am at in the on by side wala wale wali area ilaka chahiye ' +
   'chaiye log logon people kambal blanket blankets razai jacket jackets sweater bacche bachche kids aur and ' +
   'पता नहीं मालूम कुछ मैं मै हम हूँ हूं हैं है हो के की का को पास में अभी यहाँ यहां बाहर अंदर भाई भैया जी वाला वाले इलाका इलाके चाहिए लोग कंबल रजाई जैकेट बच्चे और')
    .split(/\s+/)
);
const NUMBER_WORDS = new Set('ek do teen char chaar paanch panch das bees tees one two three four five ten एक दो तीन चार पांच पाँच दस'.split(' '));
const NEED_WORDS = /^(log|logon|people|kambal|blankets?|razai|jackets?|sweaters?|bacch\S*|bache\S*|kids?|लोग|कंबल|रजाई|जैकेट|बच्च\S*)$/i;

// Common Hindi place words, so a Devanagari query also has an English form to try.
const HI_EN = {
  'सेक्टर': 'sector', 'नगर': 'nagar', 'रोड': 'road', 'मार्ग': 'marg', 'स्टेशन': 'station', 'रेलवे': 'railway',
  'मार्केट': 'market', 'बाज़ार': 'bazaar', 'बाजार': 'bazaar', 'गेट': 'gate', 'चौक': 'chowk', 'बस': 'bus',
  'स्टैंड': 'stand', 'अड्डा': 'adda', 'मंदिर': 'mandir', 'मस्जिद': 'masjid', 'गुरुद्वारा': 'gurudwara',
  'अस्पताल': 'hospital', 'पुल': 'bridge', 'पार्क': 'park', 'कॉलोनी': 'colony', 'कालोनी': 'colony',
  'करनाल': 'Karnal', 'दिल्ली': 'Delhi', 'लखनऊ': 'Lucknow', 'पटना': 'Patna', 'जयपुर': 'Jaipur',
  'चंडीगढ़': 'Chandigarh', 'आगरा': 'Agra', 'कानपुर': 'Kanpur', 'गुड़गांव': 'Gurugram', 'गुरुग्राम': 'Gurugram',
  'नोएडा': 'Noida', 'गाज़ियाबाद': 'Ghaziabad', 'गाजियाबाद': 'Ghaziabad', 'फरीदाबाद': 'Faridabad',
  'पानीपत': 'Panipat', 'अंबाला': 'Ambala', 'मेरठ': 'Meerut', 'वाराणसी': 'Varanasi', 'अमृतसर': 'Amritsar',
  'लुधियाना': 'Ludhiana', 'देहरादून': 'Dehradun', 'शिमला': 'Shimla', 'श्रीनगर': 'Srinagar', 'जम्मू': 'Jammu',
};

const toAscii = (s) => s.replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)));

// Strip filler and need phrases ("3 log", "kambal chahiye"), keep the place ("sector 13").
export function cleanPlace(text) {
  const tokens = toAscii(String(text || '')).split(/[^\p{L}\p{M}\d]+/u).filter(Boolean);
  const keep = [];
  tokens.forEach((t, i) => {
    const low = t.toLowerCase();
    if (NEED_WORDS.test(low) || FILLER.has(low)) return;
    // A number right before a need word is a count, not part of the address.
    const next = tokens[i + 1]?.toLowerCase();
    if ((/^\d+$/.test(low) || NUMBER_WORDS.has(low)) && next && NEED_WORDS.test(next)) return;
    if (NUMBER_WORDS.has(low)) return;
    keep.push(t);
  });
  return keep.join(' ').trim();
}

export function queryVariants(text) {
  const base = cleanPlace(text);
  if (!base) return [];
  const english = base.split(' ').map((w) => HI_EN[w] || w).join(' ');
  const out = [base, english];
  // Last resort: just the first word, usually the city ("Karnal sector 13" -> "Karnal").
  const first = english.split(' ')[0];
  if (first && first.length > 2 && !/^\d+$/.test(first)) out.push(first);
  return [...new Set(out)].slice(0, 3);
}

let geo;
async function awsGeocode(q) {
  geo ||= new GeoPlacesClient({});
  const r = await geo.send(new GeocodeCommand({ QueryText: q, MaxResults: 1, Filter: { IncludeCountries: ['IND'] }, Language: 'en' }));
  const it = r.ResultItems?.[0];
  if (!it?.Position) return null;
  const a = it.Address || {};
  const name = [a.SubDistrict, a.District, a.Locality].filter(Boolean).slice(0, 2).join(', ') || it.Title;
  return { name, lat: it.Position[1], lng: it.Position[0], source: 'amazon-location' };
}

async function nominatim(q, fetchImpl = fetch) {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.search = new URLSearchParams({ q, format: 'jsonv2', countrycodes: 'in', limit: '1', 'accept-language': 'en' });
  const res = await fetchImpl(url, { headers: { 'User-Agent': 'WarmRoute/1.0 (winter relief demo)' }, signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  const [hit] = await res.json();
  if (!hit) return null;
  const name = String(hit.display_name || hit.name).split(',').slice(0, 2).map((x) => x.trim()).join(', ');
  return { name, lat: Number(hit.lat), lng: Number(hit.lon), source: 'openstreetmap' };
}

export function makeGeocoder({ providers = defaultProviders(), fetchImpl } = {}) {
  const impl = { aws: awsGeocode, nominatim: (q) => nominatim(q, fetchImpl) };
  return async function geocodePlace(text) {
    // Well-known places resolve instantly and offline.
    const known = matchLandmark(text);
    if (known) return { name: known.name, lat: known.lat, lng: known.lng, source: 'landmark' };
    for (const q of queryVariants(text)) {
      for (const p of providers) {
        try {
          const hit = await impl[p](q);
          if (hit && Number.isFinite(hit.lat) && Number.isFinite(hit.lng)) return { ...hit, query: q };
        } catch (e) {
          console.warn(`Geocoder ${p} failed for "${q}":`, e.message);
        }
      }
    }
    return null;
  };
}

function defaultProviders() {
  const g = process.env.GEOCODER;
  if (g === 'off') return [];
  if (g === 'aws') return ['aws', 'nominatim'];
  if (g === 'nominatim') return ['nominatim'];
  return process.env.AWS_LAMBDA_FUNCTION_NAME ? ['aws', 'nominatim'] : ['nominatim'];
}
