// Application service: composes the store's atomic operations with the domain rules.
import { randomUUID } from 'node:crypto';
import {
  CLAIM_TTL_MS,
  ConflictError,
  NotFoundError,
  ValidationError,
  applyDelivery,
  checkRoute,
  cleanItems,
  effectiveStatus,
  pledgedFor,
  suggestRuns,
  total,
  unmetFor,
  warmTonight,
  isOpenDestination,
  takeFor,
  distanceKm,
} from './core.js';
import { LANDMARKS, newCall, takeTurn } from './callagent.js';
import { parseNeeds } from './intake.js';
import { fetchTonightLows } from './weather.js';
import { seedData } from './seed.js';

const shortId = (prefix) => `${prefix}-${randomUUID().slice(0, 6).toUpperCase()}`;

function cleanVolunteer(v) {
  const id = String(v?.id || '').slice(0, 64);
  const name = String(v?.name || '').trim().slice(0, 40);
  if (!id || !name) throw new ValidationError('Tell us your name first');
  return { id, name };
}

export function createService(store, { clock = () => Date.now(), intake = parseNeeds, weather = fetchTonightLows, callOpts = {} } = {}) {
  async function log(text, extra = {}) {
    const at = clock();
    await store.put('event', { id: `${at}-${randomUUID().slice(0, 4)}`, at, text, ...extra });
  }

  async function loadAll() {
    const [hubs, shelters, bundles] = await Promise.all([
      store.list('hub'),
      store.list('shelter'),
      store.list('bundle'),
    ]);
    return { hubs, shelters, bundles };
  }

  async function nameOf(type, id) {
    try {
      return (await store.get(type, id)).name;
    } catch {
      return id;
    }
  }

  // A volunteer taking a 25-blanket bundle to 3 people on a pavement takes 3.
  // The rest becomes a new bundle at the same collection point.
  async function splitForStreet(bundle, shelter, v) {
    const { bundles } = await loadAll();
    const take = takeFor(bundle.items, unmetFor(shelter, bundles, clock(), bundle.id));
    const rest = Object.fromEntries(Object.keys(take).map((k) => [k, (bundle.items[k] || 0) - take[k]]));
    if (!total(take) || !total(rest)) return bundle;
    const updated = await store.transition(bundle.id, { from: ['claimed'], volunteerId: v.id, set: { items: take } });
    await store.put('bundle', {
      id: shortId('B'), hubId: bundle.hubId, items: rest, note: bundle.note || '', status: 'available', createdAt: clock(), splitFrom: bundle.id,
    });
    return updated;
  }

  async function fileStreetRequest(c) {
    const shelters = await store.list('shelter');
    const near = shelters.filter((s) => s.tonightLowC != null).sort((a, b) => distanceKm(c, a) - distanceKm(c, b))[0];
    const now = clock();
    // Spread pins a little so several callers at one landmark don't stack.
    const jitter = () => (Math.random() - 0.5) * 0.004;
    const req = {
      id: shortId('ST').toLowerCase(),
      kind: 'street',
      name: `${c.people} ${c.people === 1 ? 'person' : 'people'} near ${c.landmark}`,
      landmark: c.landmark,
      lat: c.lat + (c.locationSource === 'gps' ? 0 : jitter()),
      lng: c.lng + (c.locationSource === 'gps' ? 0 : jitter()),
      locationSource: c.locationSource,
      people: c.people,
      needs: cleanItems(c.needs),
      version: 1,
      needsUpdatedAt: now,
      createdAt: now,
      callId: c.id,
      tonightLowC: near?.tonightLowC ?? null,
      weatherAt: near?.weatherAt ?? null,
      weatherSource: near ? 'nearest-shelter' : null,
    };
    await store.put('shelter', req);
    await log(`📞 Garam Call: ${req.name} need ${total(req.needs)} pieces`, { kind: 'call' });
    return req;
  }

  return {
    // ---- Garam Call: voice helpline for people on the street ----
    // Phone calls bring their own id (the Connect contact id), so the first turn creates it.
    async callTurnForPhone({ callId, text }) {
      let exists = false;
      try {
        exists = !!(await store.get('call', callId));
      } catch {}
      if (!exists) await store.put('call', newCall(callId, clock()));
      return this.callTurn({ callId, text });
    },

    async callTurn({ callId, text, lat, lng }) {
      const now = clock();
      let c;
      if (callId) {
        c = await store.get('call', String(callId).slice(0, 40));
        if (c.done) throw new ConflictError('This call has ended', 'CALL_ENDED');
      } else c = newCall(shortId('CALL'), now);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        const nearest = [...LANDMARKS].sort((a, b) => distanceKm({ lat, lng }, a) - distanceKm({ lat, lng }, b))[0];
        Object.assign(c, { lat, lng, locationSource: 'gps', landmark: distanceKm({ lat, lng }, nearest) < 3 ? nearest.name : 'your shared location' });
      }
      const said = String(text || '').slice(0, 500);
      const { reply, confirmed } = await takeTurn(c, said, callOpts);
      let request = null;
      if (confirmed) request = await fileStreetRequest(c);
      const agent = request
        ? {
            hi: `धन्यवाद। आपकी मदद की माँग दर्ज हो गई है। एक वॉलंटियर जल्दी ${c.landmark} आएगा। आपका नंबर ${request.id.toUpperCase()} है।`,
            en: `Thank you. Your request is in. A volunteer will come to ${c.landmark} soon. Your reference is ${request.id.toUpperCase()}.`,
          }
        : reply;
      c.turns.push({ caller: said, agent: agent.hi, agentEn: agent.en, at: now });
      c.turns = c.turns.slice(-12);
      if (request) c.requestId = request.id;
      await store.put('call', c);
      return {
        callId: c.id,
        stage: c.stage,
        reply: agent,
        slots: { landmark: c.landmark, people: c.people, needs: c.needs, locationSource: c.locationSource },
        request,
      };
    },

    async state() {
      const now = clock();
      const all = await loadAll();
      const { hubs, bundles } = all;
      // Street requests that are fulfilled or stale drop off, unless a run is still heading there.
      const heading = new Set(bundles.filter((b) => ['claimed', 'in_transit'].includes(effectiveStatus(b, now))).map((b) => b.shelterId));
      const shelters = all.shelters.filter((s) => isOpenDestination(s, now) || heading.has(s.id));
      const events = (await store.list('event')).sort((a, b) => b.at - a.at).slice(0, 25);
      return {
        now,
        hubs: hubs.sort((a, b) => a.name.localeCompare(b.name)),
        shelters: shelters
          .map((s) => ({ ...s, pledged: pledgedFor(s.id, bundles, now), unmet: unmetFor(s, bundles, now) }))
          .sort((a, b) => total(b.unmet) - total(a.unmet)),
        bundles: bundles
          .map((b) => ({ ...b, status: effectiveStatus(b, now) }))
          .sort((a, b) => b.createdAt - a.createdAt),
        suggestions: suggestRuns(hubs, shelters.filter((s) => isOpenDestination(s, now)), bundles, now),
        streetOpen: shelters.filter((s) => s.kind === 'street' && isOpenDestination(s, now)).length,
        warmTonight: warmTonight(bundles, now),
        events,
      };
    },

    async addBundle({ hubId, items, note }) {
      const hub = await store.get('hub', hubId);
      const clean = cleanItems(items);
      if (total(clean) === 0) throw new ValidationError('Add at least one item');
      const bundle = {
        id: shortId('B'),
        hubId,
        items: clean,
        note: String(note || '').slice(0, 120),
        status: 'available',
        createdAt: clock(),
      };
      await store.put('bundle', bundle);
      await log(`${hub.name} logged bundle ${bundle.id} (${total(clean)} pieces)`, { kind: 'stock' });
      return bundle;
    },

    async claim(bundleId, { volunteer, shelterId }) {
      const v = cleanVolunteer(volunteer);
      const shelter = await store.get('shelter', shelterId);
      const now = clock();
      const bundle = await store.claim(
        bundleId,
        {
          claimedBy: v.id,
          volunteerName: v.name,
          shelterId,
          claimedAt: now,
          expiresAt: now + CLAIM_TTL_MS,
          claimedNeedsVersion: shelter.version,
        },
        now
      );
      let claimed = bundle;
      if (shelter.kind === 'street') claimed = await splitForStreet(bundle, shelter, v);
      await log(`${v.name} claimed ${bundleId} for ${shelter.name}`, { kind: 'claim' });
      return claimed;
    },

    async pickup(bundleId, { volunteer }) {
      const v = cleanVolunteer(volunteer);
      const b = await store.transition(bundleId, {
        from: ['claimed'],
        volunteerId: v.id,
        set: { status: 'in_transit', pickedUpAt: clock() },
        remove: ['expiresAt'],
      });
      await log(`${v.name} picked up ${bundleId}`, { kind: 'pickup' });
      return b;
    },

    async release(bundleId, { volunteer }) {
      const v = cleanVolunteer(volunteer);
      const b = await store.transition(bundleId, {
        from: ['claimed', 'in_transit'],
        volunteerId: v.id,
        set: { status: 'available' },
        remove: ['claimedBy', 'volunteerName', 'shelterId', 'claimedAt', 'expiresAt', 'pickedUpAt', 'claimedNeedsVersion'],
      });
      await log(`${v.name} handed ${bundleId} back`, { kind: 'release' });
      return b;
    },

    async redirect(bundleId, { volunteer, shelterId }) {
      const v = cleanVolunteer(volunteer);
      const shelter = await store.get('shelter', shelterId);
      const b = await store.transition(bundleId, {
        from: ['claimed', 'in_transit'],
        volunteerId: v.id,
        set: { shelterId, claimedNeedsVersion: shelter.version },
      });
      await log(`${v.name} rerouted ${bundleId} to ${shelter.name}`, { kind: 'reroute' });
      return b;
    },

    async check(bundleId) {
      const now = clock();
      const { hubs, shelters, bundles } = await loadAll();
      const bundle = bundles.find((b) => b.id === bundleId);
      if (!bundle) throw new NotFoundError('Bundle not found');
      if (!['claimed', 'in_transit'].includes(effectiveStatus(bundle, now)))
        throw new ConflictError('This bundle is not on a run', 'NOT_ON_RUN');
      return checkRoute(bundle, hubs, shelters, bundles, now);
    },

    async deliver(bundleId, { volunteer }) {
      const v = cleanVolunteer(volunteer);
      const now = clock();
      const b = await store.transition(bundleId, {
        from: ['claimed', 'in_transit'],
        volunteerId: v.id,
        set: { status: 'delivered', deliveredAt: now },
        remove: ['expiresAt'],
      });
      // Shelter needs may be edited at the same moment, so use optimistic locking and retry.
      let surplus;
      for (let attempt = 0; ; attempt++) {
        const s = await store.get('shelter', b.shelterId);
        const result = applyDelivery(s.needs, b.items);
        try {
          await store.updateShelterNeeds(s.id, s.version, result.needs, now);
          surplus = result.surplus;
          await log(`${v.name} delivered ${bundleId} to ${s.name}`, { kind: 'deliver' });
          break;
        } catch (e) {
          if (!(e instanceof ConflictError) || attempt >= 4) throw e;
        }
      }
      return { bundle: b, surplus };
    },

    // "Bas bol do": understand a caretaker's message and propose updated needs.
    async understand(shelterId, { text }) {
      const s = await store.get('shelter', shelterId);
      const parsed = await intake(String(text || '').slice(0, 1000));
      return { ...parsed, proposedNeeds: { ...s.needs, ...parsed.needs } };
    },

    async refreshWeather() {
      const shelters = await store.list('shelter');
      const lows = await weather(shelters);
      const at = clock();
      for (const s of shelters) {
        if (lows[s.id] == null) continue;
        await store.patchShelter(s.id, { tonightLowC: lows[s.id], weatherAt: at, weatherSource: 'open-meteo' });
      }
      const coldest = shelters.filter((s) => lows[s.id] != null).sort((a, b) => lows[a.id] - lows[b.id])[0];
      if (coldest) await log(`Forecast updated: coldest tonight is ${coldest.name} at ${lows[coldest.id]}°C`, { kind: 'weather' });
      return { updated: Object.keys(lows).length, lows };
    },

    async setNeeds(shelterId, { needs, via }) {
      const clean = cleanItems(needs);
      for (let attempt = 0; ; attempt++) {
        const s = await store.get('shelter', shelterId);
        try {
          const updated = await store.updateShelterNeeds(shelterId, s.version, clean, clock());
          const how = via === 'message' ? ' from a message' : '';
          await log(`${s.name} updated tonight's needs${how} (${total(clean)} pieces)`, { kind: 'needs' });
          return updated;
        } catch (e) {
          if (!(e instanceof ConflictError) || attempt >= 4) throw e;
        }
      }
    },

    async reset() {
      await store.clear();
      const data = seedData(clock());
      for (const h of data.hubs) await store.put('hub', h);
      for (const s of data.shelters) await store.put('shelter', s);
      for (const b of data.bundles) await store.put('bundle', b);
      await log('Demo data loaded: 3 collection points, 5 night shelters', { kind: 'system' });
      return { ok: true };
    },
  };
}
