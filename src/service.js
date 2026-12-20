// Application service: every use case, with access rules, composed from the store's atomic
// operations and the pure domain rules in core.js.
import { randomInt, randomUUID } from 'node:crypto';
import {
  AuthError, CLAIM_TTL_MS, ConflictError, ITEMS, MAX_RUN_KM, NotFoundError, VEHICLES, ValidationError,
  applyDelivery, checkRoute, cleanItems, distanceKm, effectiveStatus, isActive, isOpenDestination,
  pledgedFor, suggestRuns, takeFor, total, unmetFor, warmTonight,
} from './core.js';
import { parseNeeds } from './intake.js';
import { fetchTonightLows } from './weather.js';
import { makeGeocoder } from './geocode.js';
import { LANDMARKS, newCall, takeTurn } from './callagent.js';
import { DEMO_ACCOUNTS, DEMO_PASSWORD, seedData } from './seed.js';

const shortId = (prefix) => `${prefix}-${randomUUID().slice(0, 6).toUpperCase()}`;
const pin = () => String(randomInt(0, 10000)).padStart(4, '0');
const ROLES = ['volunteer', 'donor', 'shelter'];
const AVAILABILITY = ['weekday_evenings', 'weeknights', 'weekends', 'early_mornings'];
const MAX_CODE_TRIES = 5;

function cleanPhone(raw) {
  const d = String(raw || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  if (!/^[6-9]\d{9}$/.test(d)) throw new ValidationError('Enter a 10-digit Indian mobile number');
  return d;
}
const cleanText = (v, max, label, min = 0) => {
  const t = String(v ?? '').trim().slice(0, max);
  if (t.length < min) throw new ValidationError(`Add ${label}`);
  return t;
};
const cleanPoint = (p) =>
  p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180
    ? { lat: Number(p.lat), lng: Number(p.lng) }
    : null;

export function createService(store, opts = {}) {
  const {
    clock = () => Date.now(),
    auth,
    intake = parseNeeds,
    weather = fetchTonightLows,
    geocode = makeGeocoder(),
    admins = (process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
    autoVerifyShelters = process.env.AUTO_VERIFY_SHELTERS === 'true',
    allowReset = process.env.ALLOW_DEMO_RESET === 'true',
  } = opts;
  const callOpts = { geocode, ...(opts.callOpts || {}) };

  async function log(text, extra = {}) {
    const at = clock();
    await store.put('event', { id: `${at}-${randomUUID().slice(0, 4)}`, at, text, ...extra });
  }
  const tryGet = (type, id) => store.get(type, id).catch(() => null);
  async function loadAll() {
    const [shelters, bundles] = await Promise.all([store.list('shelter'), store.list('bundle')]);
    return { shelters, bundles };
  }

  // ---------- who is asking ----------
  async function whoIs(token) {
    if (!token) throw new AuthError();
    const u = await auth.verify(token);
    const profile = await tryGet('user', u.sub);
    return { ...u, profile, isAdmin: admins.includes(String(u.email).toLowerCase()) };
  }
  function need(me, role) {
    if (!me.profile?.onboarded) throw new AuthError('Finish setting up your account first', 403);
    if (role && me.profile.role !== role && !me.isAdmin) throw new AuthError(`Only ${role}s can do this`, 403);
    return me.profile;
  }
  async function myShelter(me) {
    const p = need(me, 'shelter');
    const s = await tryGet('shelter', p.shelterId);
    if (!s) throw new NotFoundError('Your shelter was not found');
    return s;
  }
  async function locate({ point, text }) {
    const p = cleanPoint(point);
    if (p) return { ...p, area: cleanText(text, 120, 'an area') || 'Pinned location', source: 'gps' };
    const t = cleanText(text, 160, 'an address or area', 3);
    const hit = await geocode(t);
    if (!hit) throw new ValidationError("We couldn't find that place. Try a nearby landmark or area name, or use your location.");
    return { lat: hit.lat, lng: hit.lng, area: hit.name, source: hit.source };
  }

  // Strip private fields before anything leaves the API.
  const publicShelter = (s, bundles, now) => ({
    id: s.id, kind: s.kind || 'shelter', name: s.name, lat: s.lat, lng: s.lng, needs: s.needs,
    unmet: unmetFor(s, bundles, now), pledged: pledgedFor(s.id, bundles, now), tonightLowC: s.tonightLowC ?? null,
    verified: s.verified !== false, capacity: s.capacity ?? null, phone: s.kind === 'street' ? null : s.phone ?? null,
    address: s.kind === 'street' ? null : s.address ?? null, people: s.people ?? null, landmark: s.landmark ?? null,
    createdAt: s.createdAt, needsUpdatedAt: s.needsUpdatedAt, outOfRange: !!s.outOfRange,
  });
  const approx = (p) => p && { area: p.area, lat: Math.round(p.lat * 100) / 100, lng: Math.round(p.lng * 100) / 100 };
  function bundleView(b, viewer, shelterById, now) {
    const mineAsDonor = viewer && b.donorId === viewer.sub;
    const mineAsVolunteer = viewer && b.claimedBy === viewer.sub;
    const toMyShelter = viewer?.profile?.role === 'shelter' && b.shelterId === viewer.profile.shelterId;
    const v = {
      id: b.id, items: b.items, note: b.note, window: b.window, status: effectiveStatus(b, now), createdAt: b.createdAt,
      donorName: b.donorName, shelterId: b.shelterId ?? null, shelterName: shelterById[b.shelterId]?.name ?? null,
      volunteerName: b.volunteerName ?? null, claimedAt: b.claimedAt ?? null, expiresAt: b.expiresAt ?? null,
      pickedUpAt: b.pickedUpAt ?? null, deliveredAt: b.deliveredAt ?? null, deliveryVerified: b.deliveryVerified ?? null,
      cancelledAt: b.cancelledAt ?? null, pickup: approx(b.pickup),
    };
    if (mineAsDonor) Object.assign(v, { pickup: b.pickup, pickupCode: b.pickupCode, volunteerPhone: isActive(b, now) || b.status === 'delivered' ? b.volunteerPhone : null });
    if (mineAsVolunteer && isActive(b, now)) Object.assign(v, { pickup: b.pickup, donorPhone: b.donorPhone });
    if (mineAsVolunteer) v.mine = true;
    if (toMyShelter) Object.assign(v, { volunteerPhone: b.volunteerPhone });
    return v;
  }

  // People on the street with a 25-blanket donation take only what's needed; the rest
  // becomes a new donation at the same pickup point.
  async function splitForStreet(bundle, shelter, volunteerId) {
    const { bundles } = await loadAll();
    const take = takeFor(bundle.items, unmetFor(shelter, bundles, clock(), bundle.id));
    const rest = Object.fromEntries(ITEMS.map((k) => [k, (bundle.items[k] || 0) - take[k]]));
    if (!total(take) || !total(rest)) return bundle;
    const updated = await store.transition(bundle.id, { from: ['claimed'], where: { claimedBy: volunteerId }, set: { items: take } });
    const { id, status, claimedBy, volunteerName, volunteerPhone, shelterId, claimedAt, expiresAt, claimedNeedsVersion, ...base } = bundle;
    await store.put('bundle', { ...base, id: shortId('B'), items: rest, status: 'available', createdAt: clock(), splitFrom: bundle.id });
    return updated;
  }

  async function applyToShelter(shelterId, items, now) {
    for (let attempt = 0; ; attempt++) {
      const s = await store.get('shelter', shelterId);
      const result = applyDelivery(s.needs, items);
      try {
        await store.updateShelterNeeds(s.id, s.version, result.needs, now);
        return { shelter: s, surplus: result.surplus };
      } catch (e) {
        if (!(e instanceof ConflictError) || attempt >= 4) throw e;
      }
    }
  }

  async function fileStreetRequest(c) {
    const [shelters, bundles] = await Promise.all([store.list('shelter'), store.list('bundle')]);
    const near = shelters.filter((s) => s.kind !== 'street' && s.tonightLowC != null && distanceKm(c, s) < 25).sort((a, b) => distanceKm(c, a) - distanceKm(c, b))[0];
    let lowC = near?.tonightLowC ?? null;
    if (lowC == null) {
      try {
        lowC = (await weather([{ id: 'here', lat: c.lat, lng: c.lng }])).here ?? null;
      } catch {}
    }
    const pickups = bundles.filter((b) => b.pickup && effectiveStatus(b, clock()) === 'available');
    const nearestKm = Math.min(...pickups.map((b) => distanceKm(c, b.pickup)), ...shelters.filter((s) => s.kind !== 'street').map((s) => distanceKm(c, s)), Infinity);
    const now = clock();
    const jitter = () => (Math.random() - 0.5) * 0.004;
    const req = {
      id: shortId('ST').toLowerCase(), kind: 'street',
      name: `${c.people} ${c.people === 1 ? 'person' : 'people'} near ${c.landmark}`,
      landmark: c.landmark, lat: c.lat + (c.locationSource === 'gps' ? 0 : jitter()), lng: c.lng + (c.locationSource === 'gps' ? 0 : jitter()),
      locationSource: c.locationSource, people: c.people, needs: cleanItems(c.needs), version: 1, needsUpdatedAt: now,
      createdAt: now, callId: c.id, tonightLowC: lowC, weatherAt: now, verified: true, outOfRange: !(nearestKm <= MAX_RUN_KM),
    };
    await store.put('shelter', req);
    await log(`Garam Call: ${req.name} need ${total(req.needs)} pieces`, { kind: 'call' });
    return req;
  }

  return {
    // ---------- public ----------
    config() {
      return { auth: auth.kind, demo: allowReset, demoAccounts: allowReset ? DEMO_ACCOUNTS.map(({ role, email }) => ({ role, email, password: DEMO_PASSWORD })) : [] };
    },

    async publicState() {
      const now = clock();
      const [{ shelters, bundles }, users] = await Promise.all([loadAll(), store.list('user')]);
      const heading = new Set(bundles.filter((b) => isActive(b, now)).map((b) => b.shelterId));
      const visible = shelters.filter((s) => (isOpenDestination(s, now) && s.verified !== false) || heading.has(s.id));
      return {
        now,
        stats: {
          warmTonight: warmTonight(bundles, now),
          deliveredAllTime: bundles.filter((b) => b.status === 'delivered').reduce((n, b) => n + total(b.items), 0),
          volunteers: users.filter((u) => u.role === 'volunteer').length,
          shelters: shelters.filter((s) => s.kind !== 'street' && s.verified !== false).length,
          streetOpen: shelters.filter((s) => s.kind === 'street' && isOpenDestination(s, now)).length,
          pickupsWaiting: bundles.filter((b) => effectiveStatus(b, now) === 'available').length,
        },
        shelters: visible.map((s) => publicShelter(s, bundles, now)),
      };
    },

    // ---------- accounts ----------
    signUp: (b) => auth.signUp(b),
    signIn: (b) => auth.signIn(b),
    refresh: (b) => auth.refresh(b),
    confirm: (b) => (auth.confirm ? auth.confirm(b) : Promise.reject(new ValidationError('Not needed'))),
    forgotPassword: (b) => auth.forgotPassword(b),
    resetPassword: (b) => (auth.resetPassword ? auth.resetPassword(b) : Promise.reject(new ValidationError('Not available locally'))),
    whoIs,

    async me(token) {
      const me = await whoIs(token);
      const shelter = me.profile?.shelterId ? await tryGet('shelter', me.profile.shelterId) : null;
      return { sub: me.sub, email: me.email, name: me.profile?.name || me.name, isAdmin: me.isAdmin, profile: me.profile, shelter };
    },

    async onboard(token, body) {
      const me = await whoIs(token);
      const role = body.role;
      if (!ROLES.includes(role)) throw new ValidationError('Choose how you want to help');
      if (me.profile?.onboarded && me.profile.role !== role) throw new ValidationError('You already have a role. Contact support to change it.');
      const now = clock();
      const profile = {
        id: me.sub, email: me.email, role, onboarded: true, createdAt: me.profile?.createdAt || now, updatedAt: now,
        name: cleanText(body.name || me.name, 60, 'your name', 2), phone: cleanPhone(body.phone),
      };
      if (role === 'volunteer') {
        const vehicle = VEHICLES[body.vehicle] ? body.vehicle : null;
        if (!vehicle) throw new ValidationError('Choose how you travel');
        const availability = (Array.isArray(body.availability) ? body.availability : []).filter((a) => AVAILABILITY.includes(a));
        if (!availability.length) throw new ValidationError('Pick at least one time you can help');
        if (body.agreed !== true) throw new ValidationError('Please accept the volunteer code of conduct');
        const home = await locate({ point: body.home, text: body.homeText });
        const radiusKm = Math.min(Number(body.radiusKm) || VEHICLES[vehicle].radiusKm, VEHICLES[vehicle].radiusKm);
        Object.assign(profile, { vehicle, availability, home, radiusKm, agreedAt: now, runs: me.profile?.runs || 0, delivered: me.profile?.delivered || 0 });
      }
      if (role === 'donor') {
        profile.donorType = body.donorType === 'organisation' ? 'organisation' : 'individual';
        profile.orgName = profile.donorType === 'organisation' ? cleanText(body.orgName, 80, 'the organisation name', 2) : '';
        if (body.addressText || body.address) {
          profile.address = cleanText(body.address || body.addressText, 200, 'an address');
          profile.home = await locate({ point: body.home, text: body.addressText || body.address });
        }
      }
      if (role === 'shelter') {
        if (me.profile?.shelterId) {
          profile.shelterId = me.profile.shelterId;
        } else {
          const where = await locate({ point: body.location, text: body.address });
          const shelter = {
            id: shortId('sh').toLowerCase(), kind: 'shelter', name: cleanText(body.shelterName, 80, 'the shelter name', 3),
            address: cleanText(body.address, 200, 'the address', 5), lat: where.lat, lng: where.lng,
            capacity: Math.max(0, Math.min(5000, Math.floor(Number(body.capacity) || 0))), phone: profile.phone,
            needs: cleanItems(body.needs || {}), version: 1, needsUpdatedAt: now, createdAt: now, ownerId: me.sub,
            deliveryCode: pin(), verified: autoVerifyShelters || me.isAdmin, tonightLowC: null,
          };
          try {
            shelter.tonightLowC = (await weather([shelter]))[shelter.id] ?? null;
          } catch {}
          await store.put('shelter', shelter);
          profile.shelterId = shelter.id;
          await log(`${shelter.name} joined WarmRoute${shelter.verified ? '' : ' (awaiting verification)'}`, { kind: 'shelter' });
        }
      }
      await store.put('user', profile);
      if (!me.profile?.onboarded && role === 'volunteer') await log(`${profile.name.split(' ')[0]} joined as a volunteer`, { kind: 'volunteer' });
      return this.me(token);
    },

    async updateProfile(token, body) {
      const me = await whoIs(token);
      const p = need(me);
      const patch = { updatedAt: clock() };
      if (body.name != null) patch.name = cleanText(body.name, 60, 'your name', 2);
      if (body.phone != null) patch.phone = cleanPhone(body.phone);
      if (p.role === 'volunteer') {
        if (body.vehicle && VEHICLES[body.vehicle]) patch.vehicle = body.vehicle;
        const veh = VEHICLES[patch.vehicle || p.vehicle];
        if (body.radiusKm != null) patch.radiusKm = Math.max(1, Math.min(Number(body.radiusKm) || veh.radiusKm, veh.radiusKm));
        if (Array.isArray(body.availability)) patch.availability = body.availability.filter((a) => AVAILABILITY.includes(a));
        if (body.home || body.homeText) patch.home = await locate({ point: body.home, text: body.homeText });
      }
      await store.patch('user', me.sub, patch);
      return this.me(token);
    },

    // ---------- the signed-in view ----------
    async state(token) {
      const me = await whoIs(token);
      const now = clock();
      const { shelters, bundles } = await loadAll();
      const byId = Object.fromEntries(shelters.map((s) => [s.id, s]));
      const heading = new Set(bundles.filter((b) => isActive(b, now)).map((b) => b.shelterId));
      const visible = shelters.filter((s) => (isOpenDestination(s, now) && s.verified !== false) || heading.has(s.id));
      const role = me.profile?.role;
      const view = (b) => bundleView(b, me, byId, now);
      const out = {
        now,
        role: role || null,
        stats: { warmTonight: warmTonight(bundles, now), streetOpen: visible.filter((s) => s.kind === 'street').length },
        shelters: visible.map((s) => publicShelter(s, bundles, now)),
        events: (await store.list('event')).sort((a, b) => b.at - a.at).slice(0, 20),
      };
      if (role === 'volunteer') {
        const p = me.profile;
        const near = p.home ? { ...p.home, radiusKm: p.radiusKm || 10 } : null;
        out.suggestions = suggestRuns(visible, bundles, now, near).slice(0, 12).map((r) => ({ ...r, pickup: approx(r.pickup) }));
        out.myRuns = bundles.filter((b) => b.claimedBy === me.sub).sort((a, b) => (b.claimedAt || 0) - (a.claimedAt || 0)).slice(0, 30).map(view);
        out.nearbyWaiting = bundles.filter((b) => effectiveStatus(b, now) === 'available' && b.pickup && near && distanceKm(near, b.pickup) <= near.radiusKm).length;
      }
      if (role === 'donor') out.myDonations = bundles.filter((b) => b.donorId === me.sub).sort((a, b) => b.createdAt - a.createdAt).map(view);
      if (role === 'shelter') {
        const mine = byId[me.profile.shelterId];
        out.myShelter = mine ? { ...publicShelter(mine, bundles, now), deliveryCode: mine.deliveryCode, verified: mine.verified !== false } : null;
        out.incoming = bundles.filter((b) => b.shelterId === me.profile.shelterId && (isActive(b, now) || b.status === 'delivered')).sort((a, b) => (b.claimedAt || 0) - (a.claimedAt || 0)).slice(0, 30).map(view);
      }
      if (me.isAdmin) out.pending = shelters.filter((s) => s.kind !== 'street' && s.verified === false).map((s) => ({ ...publicShelter(s, bundles, now), phone: s.phone, createdAt: s.createdAt }));
      return out;
    },

    // ---------- donors ----------
    async donate(token, body) {
      const me = await whoIs(token);
      const p = need(me, 'donor');
      const items = cleanItems(body.items);
      if (total(items) === 0) throw new ValidationError('Add at least one item');
      const address = cleanText(body.address || p.address, 200, 'the pickup address', 5);
      // The area (or a GPS pin) places it on the map; the full address is shown only to the volunteer.
      let where;
      if (cleanPoint(body.location) || body.area) where = await locate({ point: body.location, text: body.area });
      else if (p.home) where = p.home;
      else throw new ValidationError('Add the area or landmark, or use your location');
      const bundle = {
        id: shortId('B'), donorId: me.sub, donorName: p.orgName || p.name, donorPhone: p.phone, items,
        note: cleanText(body.note, 140, 'a note'), window: cleanText(body.window, 60, 'a pickup time') || 'Any time today',
        pickup: { lat: where.lat, lng: where.lng, area: where.area, address }, pickupCode: pin(), status: 'available', createdAt: clock(),
      };
      await store.put('bundle', bundle);
      await log(`New pickup in ${where.area}: ${total(items)} pieces`, { kind: 'stock' });
      return bundleView(bundle, me, {}, clock());
    },

    async cancelDonation(token, id) {
      const me = await whoIs(token);
      need(me, 'donor');
      const b = await store.transition(id, { from: ['available'], where: { donorId: me.sub }, set: { status: 'cancelled', cancelledAt: clock() } });
      return bundleView(b, me, {}, clock());
    },

    // ---------- volunteers ----------
    async claim(token, bundleId, { shelterId }) {
      const me = await whoIs(token);
      const p = need(me, 'volunteer');
      const shelter = await store.get('shelter', shelterId);
      if (!isOpenDestination(shelter, clock())) throw new ConflictError("This shelter isn't taking deliveries right now", 'CLOSED');
      const { bundles } = await loadAll();
      if (bundles.filter((b) => b.claimedBy === me.sub && isActive(b, clock())).length >= 2)
        throw new ConflictError('Finish your current runs before taking another', 'TOO_MANY');
      const now = clock();
      let b = await store.claim(bundleId, {
        claimedBy: me.sub, volunteerName: p.name, volunteerPhone: p.phone, shelterId, claimedAt: now,
        expiresAt: now + CLAIM_TTL_MS, claimedNeedsVersion: shelter.version, pickupTries: 0,
      }, now);
      if (shelter.kind === 'street') b = await splitForStreet(b, shelter, me.sub);
      await log(`${p.name.split(' ')[0]} is taking ${total(b.items)} pieces to ${shelter.name}`, { kind: 'claim' });
      return bundleView(b, me, { [shelter.id]: shelter }, now);
    },

    // The donor hands over only when the volunteer says the donor's code back.
    async pickup(token, bundleId, { code }) {
      const me = await whoIs(token);
      need(me, 'volunteer');
      const b = await store.get('bundle', bundleId);
      if (b.claimedBy !== me.sub || effectiveStatus(b, clock()) !== 'claimed') throw new ConflictError('This pickup is not yours any more', 'NOT_YOURS');
      if ((b.pickupTries || 0) >= MAX_CODE_TRIES) throw new ConflictError('Too many wrong codes. Ask the donor to check the code in their app, or hand the run back.', 'LOCKED');
      if (String(code || '').trim() !== b.pickupCode) {
        await store.patch('bundle', bundleId, { pickupTries: (b.pickupTries || 0) + 1 });
        throw new ValidationError(`That code doesn't match. Ask the donor for the 4-digit code in their app. ${MAX_CODE_TRIES - (b.pickupTries || 0) - 1} tries left.`);
      }
      const done = await store.transition(bundleId, { from: ['claimed'], where: { claimedBy: me.sub }, set: { status: 'in_transit', pickedUpAt: clock() }, remove: ['expiresAt'] });
      await log(`${me.profile.name.split(' ')[0]} collected a pickup from ${b.donorName} (code verified)`, { kind: 'pickup' });
      return bundleView(done, me, {}, clock());
    },

    async release(token, bundleId) {
      const me = await whoIs(token);
      need(me, 'volunteer');
      const b = await store.transition(bundleId, {
        from: ['claimed', 'in_transit'], where: { claimedBy: me.sub }, set: { status: 'available', pickupTries: 0 },
        remove: ['claimedBy', 'volunteerName', 'volunteerPhone', 'shelterId', 'claimedAt', 'expiresAt', 'pickedUpAt', 'claimedNeedsVersion'],
      });
      await log(`A pickup in ${b.pickup?.area} is free again`, { kind: 'release' });
      return bundleView(b, me, {}, clock());
    },

    async redirect(token, bundleId, { shelterId }) {
      const me = await whoIs(token);
      need(me, 'volunteer');
      const shelter = await store.get('shelter', shelterId);
      const b = await store.transition(bundleId, { from: ['claimed', 'in_transit'], where: { claimedBy: me.sub }, set: { shelterId, claimedNeedsVersion: shelter.version } });
      await log(`A run was rerouted to ${shelter.name}`, { kind: 'reroute' });
      return bundleView(b, me, { [shelter.id]: shelter }, clock());
    },

    async check(token, bundleId) {
      const me = await whoIs(token);
      const now = clock();
      const { shelters, bundles } = await loadAll();
      const bundle = bundles.find((b) => b.id === bundleId);
      if (!bundle || bundle.claimedBy !== me.sub) throw new NotFoundError('Run not found');
      if (!isActive(bundle, now)) throw new ConflictError('This run is finished', 'NOT_ON_RUN');
      return checkRoute(bundle, shelters, bundles, now);
    },

    // Volunteer finishes a run: shelters confirm with their delivery code; street drops need none.
    async deliver(token, bundleId, { code }) {
      const me = await whoIs(token);
      const p = need(me, 'volunteer');
      const b = await store.get('bundle', bundleId);
      if (b.claimedBy !== me.sub) throw new ConflictError('This run is not yours', 'NOT_YOURS');
      if (b.status !== 'in_transit') throw new ConflictError('Collect it from the donor first', 'NOT_PICKED_UP');
      const target = await store.get('shelter', b.shelterId);
      if (target.kind !== 'street' && String(code || '').trim() !== target.deliveryCode)
        throw new ValidationError("That isn't the shelter's code. Ask the staff for the 4-digit delivery code on their WarmRoute screen.");
      return this._finish(b, target, { by: me.sub, verified: target.kind === 'street' ? 'volunteer' : 'shelter-code', volunteerName: p.name });
    },

    // Shelter staff can also confirm a delivery from their own screen.
    async confirmReceipt(token, bundleId) {
      const me = await whoIs(token);
      const s = await myShelter(me);
      const b = await store.get('bundle', bundleId);
      if (b.shelterId !== s.id) throw new NotFoundError('This delivery is not for your shelter');
      if (!['claimed', 'in_transit'].includes(b.status)) throw new ConflictError('Already confirmed', 'DONE');
      return this._finish(b, s, { by: b.claimedBy, verified: 'shelter' });
    },

    async _finish(b, target, { by, verified }) {
      const now = clock();
      const done = await store.transition(b.id, { from: ['claimed', 'in_transit'], where: { claimedBy: by }, set: { status: 'delivered', deliveredAt: now, deliveryVerified: verified, pickedUpAt: b.pickedUpAt || now }, remove: ['expiresAt'] });
      const { surplus } = await applyToShelter(target.id, done.items, now);
      const vol = await tryGet('user', by);
      if (vol) await store.patch('user', by, { delivered: (vol.delivered || 0) + total(done.items), runs: (vol.runs || 0) + 1 });
      await log(`${total(done.items)} pieces delivered to ${target.name}`, { kind: 'deliver' });
      return { bundle: { ...done, pickupCode: undefined, donorPhone: undefined }, surplus };
    },

    // ---------- shelters ----------
    async understand(token, { text }) {
      const me = await whoIs(token);
      const s = await myShelter(me);
      const parsed = await intake(String(text || '').slice(0, 1000));
      return { ...parsed, proposedNeeds: { ...s.needs, ...parsed.needs } };
    },

    async setNeeds(token, { needs, via }) {
      const me = await whoIs(token);
      const s0 = await myShelter(me);
      const clean = cleanItems(needs);
      for (let attempt = 0; ; attempt++) {
        const s = await store.get('shelter', s0.id);
        try {
          const updated = await store.updateShelterNeeds(s.id, s.version, clean, clock());
          await log(`${s.name} updated tonight's needs${via === 'message' ? ' by voice' : ''}`, { kind: 'needs' });
          return updated;
        } catch (e) {
          if (!(e instanceof ConflictError) || attempt >= 4) throw e;
        }
      }
    },

    async newDeliveryCode(token) {
      const me = await whoIs(token);
      const s = await myShelter(me);
      await store.patch('shelter', s.id, { deliveryCode: pin() });
      return this.state(token);
    },

    // ---------- admin ----------
    async verifyShelter(token, id, { approve }) {
      const me = await whoIs(token);
      if (!me.isAdmin) throw new AuthError('Admins only', 403);
      const s = await store.get('shelter', id);
      await store.patch('shelter', id, approve === false ? { verified: false, rejectedAt: clock() } : { verified: true, verifiedAt: clock(), verifiedBy: me.email });
      if (approve !== false) await log(`${s.name} is now verified`, { kind: 'shelter' });
      return { ok: true };
    },

    // ---------- Garam Call (public: no sign-in, ever) ----------
    async callTurnForPhone({ callId, text }) {
      if (!(await tryGet('call', callId))) await store.put('call', newCall(callId, clock()));
      return this.callTurn({ callId, text });
    },

    async callTurn({ callId, text, lat, lng }) {
      const now = clock();
      let c;
      if (callId) {
        c = await store.get('call', String(callId).slice(0, 40));
        if (c.done) throw new ConflictError('This call has ended', 'CALL_ENDED');
      } else c = newCall(shortId('CALL'), now);
      const gps = cleanPoint({ lat, lng });
      if (gps) {
        const nearest = [...LANDMARKS].sort((a, b) => distanceKm(gps, a) - distanceKm(gps, b))[0];
        Object.assign(c, gps, { locationSource: 'gps', landmark: distanceKm(gps, nearest) < 3 ? nearest.name : 'your shared location' });
      }
      const said = String(text || '').slice(0, 500);
      const { reply, confirmed } = await takeTurn(c, said, callOpts);
      const request = confirmed ? await fileStreetRequest(c) : null;
      const ref = request?.id.toUpperCase();
      const agent = request?.outOfRange
        ? { hi: `धन्यवाद। आपकी माँग दर्ज हो गई है, आपका नंबर ${ref} है। ${c.landmark} के पास अभी हमारे स्वयंसेवक कम हैं, पर आपकी माँग नक्शे पर है ताकि वहाँ का कोई भी समूह इसे देख सके।`,
            en: `Thank you. Your request is in, reference ${ref}. We have few volunteers near ${c.landmark} yet, but your request is on the map so any group there can see it.` }
        : request
          ? { hi: `धन्यवाद। आपकी माँग दर्ज हो गई है। एक स्वयंसेवक जल्दी ${c.landmark} आएगा। आपका नंबर ${ref} है।`,
              en: `Thank you. Your request is in. A volunteer will come to ${c.landmark} soon. Your reference is ${ref}.` }
          : reply;
      c.turns.push({ caller: said, agent: agent.hi, agentEn: agent.en, at: now });
      c.turns = c.turns.slice(-12);
      if (request) c.requestId = request.id;
      await store.put('call', c);
      return { callId: c.id, stage: c.stage, reply: agent, slots: { landmark: c.landmark, people: c.people, needs: c.needs, locationSource: c.locationSource }, request: request && publicShelter(request, [], now) };
    },

    // ---------- weather ----------
    async refreshWeatherAsAdmin(token) {
      const me = await whoIs(token);
      if (!me.isAdmin) throw new AuthError('Admins only', 403);
      return this.refreshWeather();
    },

    async refreshWeather() {
      const shelters = await store.list('shelter');
      const lows = await weather(shelters);
      const at = clock();
      for (const s of shelters) if (lows[s.id] != null) await store.patch('shelter', s.id, { tonightLowC: lows[s.id], weatherAt: at, weatherSource: 'open-meteo' });
      return { updated: Object.keys(lows).length };
    },

    // ---------- demo ----------
    // Loads demo data. Allowed when demo mode is on and the caller is an admin, or the
    // database has no shelters yet (first deploy).
    async reset(token) {
      if (!allowReset) throw new NotFoundError('Not found');
      const empty = (await store.list('shelter')).length === 0;
      if (!empty) {
        const me = token ? await whoIs(token).catch(() => null) : null;
        if (!me?.isAdmin) throw new AuthError('Admins only', 403);
      }
      const now = clock();
      const ids = {};
      for (const a of DEMO_ACCOUNTS) ids[a.role] = await auth.ensureUser({ email: a.email, password: DEMO_PASSWORD, name: a.name });
      await store.clear();
      const data = seedData(now, ids);
      for (const s of data.shelters) await store.put('shelter', s);
      for (const b of data.bundles) await store.put('bundle', b);
      const delhi = { lat: 28.6139, lng: 77.209, area: 'Central Delhi', source: 'demo' };
      await store.put('user', { id: ids.volunteer, email: DEMO_ACCOUNTS[0].email, role: 'volunteer', onboarded: true, name: 'Aarav Sharma', phone: '9876543210', vehicle: 'scooter', availability: ['weeknights', 'weekends'], home: delhi, radiusKm: 20, agreedAt: now, runs: 3, delivered: 41, createdAt: now });
      await store.put('user', { id: ids.donor, email: DEMO_ACCOUNTS[1].email, role: 'donor', onboarded: true, name: 'Priya Mehta', phone: '9810012345', donorType: 'individual', orgName: '', address: 'Flat 4B, Amar Colony, Lajpat Nagar IV', home: { lat: 28.5702, lng: 77.2401, area: 'Lajpat Nagar' }, createdAt: now });
      await store.put('user', { id: ids.shelter, email: DEMO_ACCOUNTS[2].email, role: 'shelter', onboarded: true, name: 'Ramesh Kumar', phone: '9899011223', shelterId: 'sh-kashmere', createdAt: now });
      await log('Demo data loaded', { kind: 'system' });
      return { ok: true };
    },
  };
}
