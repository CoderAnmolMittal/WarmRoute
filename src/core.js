// Pure domain logic for WarmRoute. No AWS or I/O here, so it is easy to test.

export const ITEMS = ['blankets', 'jackets', 'kidswear'];
export const ITEM_LABELS = { blankets: 'Blankets', jackets: 'Jackets', kidswear: "Kids' woollens" };

// A claim that is never picked up is released automatically after this long.
export const CLAIM_TTL_MS = 60 * 60 * 1000;
// People on the street have no roof at all, so their requests jump the queue.
export const STREET_BONUS = 15;
export const STREET_TTL_MS = 12 * 60 * 60 * 1000;
// Never suggest a run longer than this, whatever the volunteer's own radius.
export const MAX_RUN_KM = 60;
export const VEHICLES = {
  walk: { label: 'On foot', radiusKm: 3 },
  cycle: { label: 'Bicycle', radiusKm: 8 },
  scooter: { label: 'Scooter / bike', radiusKm: 20 },
  car: { label: 'Car', radiusKm: 40 },
};

export class ConflictError extends Error {
  constructor(message, code = 'CONFLICT') {
    super(message);
    this.code = code;
  }
}
export class NotFoundError extends Error {}
export class ValidationError extends Error {}
export class AuthError extends Error {
  constructor(message = 'Please sign in', status = 401) {
    super(message);
    this.status = status;
  }
}

export function cleanItems(raw = {}) {
  const out = {};
  for (const k of ITEMS) {
    const n = Math.floor(Number(raw[k] ?? 0));
    if (!Number.isFinite(n) || n < 0 || n > 10000) throw new ValidationError(`Bad count for ${k}`);
    out[k] = n;
  }
  return out;
}

export const total = (items = {}) => ITEMS.reduce((s, k) => s + (items[k] || 0), 0);

export function distanceKm(a, b) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// A claim whose pickup window has passed counts as available again.
export function effectiveStatus(bundle, now) {
  if (bundle.status === 'claimed' && bundle.expiresAt && bundle.expiresAt < now) return 'available';
  return bundle.status;
}
export const isActive = (b, now) => ['claimed', 'in_transit'].includes(effectiveStatus(b, now));

// Items already on their way to a destination, optionally ignoring one bundle.
export function pledgedFor(shelterId, bundles, now, excludeBundleId) {
  const p = Object.fromEntries(ITEMS.map((k) => [k, 0]));
  for (const b of bundles) {
    if (b.id === excludeBundleId || b.shelterId !== shelterId || !isActive(b, now)) continue;
    for (const k of ITEMS) p[k] += b.items[k] || 0;
  }
  return p;
}

export function unmetFor(shelter, bundles, now, excludeBundleId) {
  const p = pledgedFor(shelter.id, bundles, now, excludeBundleId);
  return Object.fromEntries(ITEMS.map((k) => [k, Math.max(0, (shelter.needs[k] || 0) - p[k])]));
}

export const usefulPieces = (items, unmet) => ITEMS.reduce((s, k) => s + Math.min(items[k] || 0, unmet[k] || 0), 0);
export const takeFor = (items, unmet) => Object.fromEntries(ITEMS.map((k) => [k, Math.min(items[k] || 0, unmet[k] || 0)]));

// Cold Night Priority: the colder tonight's forecast low, the more a delivery there is worth.
export function coldBoost(lowC) {
  if (lowC == null || !Number.isFinite(lowC)) return 1;
  if (lowC <= 4) return 1.6;
  if (lowC <= 7) return 1.3;
  if (lowC <= 10) return 1.1;
  return 1;
}

export const runScore = (useful, km, lowC, street = false) =>
  ((useful + (street && useful > 0 ? STREET_BONUS : 0)) * coldBoost(lowC)) / (1 + km / 8);

// Shelters count once verified; street requests only while open and recent.
export const isOpenDestination = (s, now) =>
  s.kind === 'street' ? now - s.createdAt < STREET_TTL_MS && total(s.needs) > 0 : s.verified !== false;

export function rankShelters(bundle, from, shelters, bundles, now, excludeBundleId = bundle.id) {
  return shelters
    .map((s) => {
      const unmet = unmetFor(s, bundles, now, excludeBundleId);
      const useful = usefulPieces(bundle.items, unmet);
      const km = distanceKm(from, s);
      return {
        shelterId: s.id,
        shelterName: s.name,
        kind: s.kind || 'shelter',
        useful,
        km: Math.round(km * 10) / 10,
        tonightLowC: s.tonightLowC ?? null,
        score: runScore(useful, km, s.tonightLowC, s.kind === 'street'),
      };
    })
    .filter((r) => r.useful > 0 && r.km <= MAX_RUN_KM)
    .sort((a, b) => b.score - a.score);
}

// Greedy plan. People on the street go first: each open street request is matched to the
// donation that serves it best (taking only what's needed). Then every remaining donation is
// paired with the shelter where it does the most good. Earlier suggestions count as pledged,
// so two suggestions never chase the same need. `near` limits pickups to a volunteer's area.
export function suggestRuns(shelters, bundles, now, near) {
  const virtual = bundles.map((b) => ({ ...b }));
  const reachable = (b) => !near || distanceKm(near, b.pickup) <= near.radiusKm;
  const free = () =>
    virtual
      .filter((b) => effectiveStatus(b, now) === 'available' && b.pickup && reachable(b))
      .sort((a, b) => total(b.items) - total(a.items));
  const runs = [];
  const pledge = (b, target, best, items) => {
    runs.push({
      bundleId: b.id,
      pickup: b.pickup,
      donorName: b.donorName,
      pickupKm: near ? Math.round(distanceKm(near, b.pickup) * 10) / 10 : null,
      ...best,
      items,
      split: total(items) < total(b.items),
    });
    b.items = items;
    b.status = 'claimed';
    b.shelterId = target.id;
    b.expiresAt = now + CLAIM_TTL_MS;
  };

  const open = shelters.filter((s) => isOpenDestination(s, now));
  const streets = open.filter((s) => s.kind === 'street').sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  for (const st of streets) {
    let pick = null;
    for (const b of free()) {
      const [r] = rankShelters(b, b.pickup, [st], virtual, now);
      if (r && (!pick || r.score > pick.r.score)) pick = { b, r };
    }
    if (pick) pledge(pick.b, st, pick.r, takeFor(pick.b.items, unmetFor(st, virtual, now, pick.b.id)));
  }
  const regular = open.filter((s) => s.kind !== 'street');
  for (const b of free()) {
    const [best] = rankShelters(b, b.pickup, regular, virtual, now);
    if (best) pledge(b, regular.find((s) => s.id === best.shelterId), best, b.items);
  }
  const tier = (r) => (r.kind === 'street' ? 1 : 0);
  return runs.sort((a, b) => tier(b) - tier(a) || b.score - a.score);
}

// The mid-route check: is the bundle still useful where it's headed?
export function checkRoute(bundle, shelters, bundles, now) {
  const target = shelters.find((s) => s.id === bundle.shelterId);
  if (!target) throw new NotFoundError('Destination not found');
  const unmet = unmetFor(target, bundles, now, bundle.id);
  const useful = usefulPieces(bundle.items, unmet);
  const pieces = total(bundle.items);
  const ratio = pieces ? useful / pieces : 0;
  const status = ratio >= 0.75 ? 'ok' : ratio > 0 ? 'partial' : 'not_needed';
  // Once the bundle is on the road the volunteer is heading for the target, so measure from there.
  const from = effectiveStatus(bundle, now) === 'in_transit' || !bundle.pickup ? target : bundle.pickup;
  const alternatives =
    status === 'ok'
      ? []
      : rankShelters(bundle, from, shelters.filter((s) => s.id !== target.id && isOpenDestination(s, now)), bundles, now)
          .filter((r) => r.useful > useful)
          .slice(0, 3);
  return {
    status,
    useful,
    pieces,
    shelterId: target.id,
    needsChangedSinceClaim: (target.version ?? 0) !== (bundle.claimedNeedsVersion ?? target.version ?? 0),
    alternatives,
  };
}

export function applyDelivery(needs, items) {
  const next = {};
  const surplus = {};
  for (const k of ITEMS) {
    const used = Math.min(needs[k] || 0, items[k] || 0);
    next[k] = (needs[k] || 0) - used;
    surplus[k] = (items[k] || 0) - used;
  }
  return { needs: next, surplus };
}

// Every piece delivered is roughly one person kept warm.
export function warmTonight(bundles, now, windowMs = 24 * 60 * 60 * 1000) {
  return bundles
    .filter((b) => b.status === 'delivered' && b.deliveredAt && now - b.deliveredAt < windowMs)
    .reduce((sum, b) => sum + total(b.items), 0);
}
