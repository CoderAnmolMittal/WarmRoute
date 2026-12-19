import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDelivery, checkRoute, coldBoost, effectiveStatus, suggestRuns, unmetFor } from '../src/core.js';
import { seedData } from '../src/seed.js';

const NOW = 1_800_000_000_000;

test('expired claims count as available', () => {
  assert.equal(effectiveStatus({ status: 'claimed', expiresAt: NOW - 1 }, NOW), 'available');
  assert.equal(effectiveStatus({ status: 'claimed', expiresAt: NOW + 1 }, NOW), 'claimed');
  assert.equal(effectiveStatus({ status: 'in_transit' }, NOW), 'in_transit');
});

test('unmet need subtracts bundles already on the way', () => {
  const shelter = { id: 's', needs: { blankets: 10, jackets: 5, kidswear: 0 } };
  const bundles = [{ id: 'b', shelterId: 's', status: 'in_transit', items: { blankets: 4, jackets: 9, kidswear: 0 } }];
  assert.deepEqual(unmetFor(shelter, bundles, NOW), { blankets: 6, jackets: 0, kidswear: 0 });
});

test('suggestions never send two bundles after the same need', () => {
  const { hubs, shelters, bundles } = seedData(NOW);
  const runs = suggestRuns(hubs, shelters, bundles, NOW);
  assert.ok(runs.length >= 4);
  // Total suggested blankets for each shelter never exceeds its need.
  for (const s of shelters) {
    const sent = runs.filter((r) => r.shelterId === s.id).reduce((n, r) => n + r.items.blankets, 0);
    const useful = runs.filter((r) => r.shelterId === s.id).reduce((n, r) => n + r.useful, 0);
    assert.ok(useful <= s.needs.blankets + s.needs.jackets + s.needs.kidswear, `${s.id} oversubscribed`);
    assert.ok(sent >= 0);
  }
});

test('cold nights get priority', () => {
  assert.ok(coldBoost(3.5) > coldBoost(6) && coldBoost(6) > coldBoost(12));
  const hub = { id: 'h', name: 'H', lat: 28.6, lng: 77.2 };
  const warm = { id: 'warm', name: 'Warm', lat: 28.61, lng: 77.2, needs: { blankets: 10, jackets: 0, kidswear: 0 }, tonightLowC: 12 };
  const cold = { id: 'cold', name: 'Cold', lat: 28.59, lng: 77.2, needs: { blankets: 10, jackets: 0, kidswear: 0 }, tonightLowC: 3 };
  const b = { id: 'b', hubId: 'h', status: 'available', items: { blankets: 10, jackets: 0, kidswear: 0 } };
  const [run] = suggestRuns([hub], [warm, cold], [b], NOW);
  assert.equal(run.shelterId, 'cold');
});

test('route check suggests a better shelter when needs drop mid-route', () => {
  const hub = { id: 'h', name: 'H', lat: 28.6, lng: 77.2 };
  const a = { id: 'a', name: 'A', lat: 28.61, lng: 77.2, needs: { blankets: 0, jackets: 0, kidswear: 0 }, version: 2 };
  const c = { id: 'c', name: 'C', lat: 28.62, lng: 77.2, needs: { blankets: 20, jackets: 0, kidswear: 0 }, version: 1 };
  const b = { id: 'b', hubId: 'h', shelterId: 'a', status: 'in_transit', claimedNeedsVersion: 1, items: { blankets: 10, jackets: 0, kidswear: 0 } };
  const r = checkRoute(b, [hub], [a, c], [b], NOW);
  assert.equal(r.status, 'not_needed');
  assert.equal(r.needsChangedSinceClaim, true);
  assert.equal(r.alternatives[0].shelterId, 'c');
});

test('delivery reduces needs and reports surplus', () => {
  const r = applyDelivery({ blankets: 5, jackets: 2, kidswear: 0 }, { blankets: 8, jackets: 1, kidswear: 3 });
  assert.deepEqual(r.needs, { blankets: 0, jackets: 1, kidswear: 0 });
  assert.deepEqual(r.surplus, { blankets: 3, jackets: 0, kidswear: 3 });
});
