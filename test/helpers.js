import { createService } from '../src/service.js';

export const ASHA = { id: 'v-asha', name: 'Asha' };
export const RAVI = { id: 'v-ravi', name: 'Ravi' };

// Shared behaviour tests, run against both the memory store and DynamoDB (dynalite).
export function serviceSuite(test, assert, makeStore) {
  let now;
  let svc;
  const setup = async () => {
    now = 1_800_000_000_000;
    svc = createService(await makeStore(), {
      clock: () => now,
      weather: async (shelters) => Object.fromEntries(shelters.map((s, i) => [s.id, 2 + i])),
    });
    await svc.reset();
  };

  test('only one of two simultaneous claims wins', async () => {
    await setup();
    const results = await Promise.allSettled([
      svc.claim('B-1001', { volunteer: ASHA, shelterId: 'sh-aiims' }),
      svc.claim('B-1001', { volunteer: RAVI, shelterId: 'sh-kashmere' }),
    ]);
    const won = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter((r) => r.status === 'rejected');
    assert.equal(won.length, 1);
    assert.equal(lost.length, 1);
    assert.equal(lost[0].reason.code, 'ALREADY_CLAIMED');
  });

  test('twenty volunteers racing for one bundle: exactly one wins', async () => {
    await setup();
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        svc.claim('B-1003', { volunteer: { id: `v${i}`, name: `V${i}` }, shelterId: 'sh-jahangirpuri' })
      )
    );
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  });

  test('full run: claim, pick up, deliver updates needs and impact', async () => {
    await setup();
    await svc.claim('B-1001', { volunteer: ASHA, shelterId: 'sh-aiims' });
    await assert.rejects(svc.pickup('B-1001', { volunteer: RAVI }), (e) => e.code === 'NOT_YOURS');
    await svc.pickup('B-1001', { volunteer: ASHA });
    const { surplus } = await svc.deliver('B-1001', { volunteer: ASHA });
    assert.deepEqual(surplus, { blankets: 0, jackets: 0, kidswear: 0 });
    const st = await svc.state();
    assert.equal(st.shelters.find((s) => s.id === 'sh-aiims').needs.blankets, 10);
    assert.equal(st.warmTonight, 20);
    await assert.rejects(svc.deliver('B-1001', { volunteer: ASHA }), (e) => e.code === 'NOT_YOURS');
  });

  test('stale claims expire and can be taken by someone else', async () => {
    await setup();
    await svc.claim('B-1002', { volunteer: ASHA, shelterId: 'sh-sarai' });
    await assert.rejects(svc.claim('B-1002', { volunteer: RAVI, shelterId: 'sh-sarai' }));
    now += 61 * 60 * 1000;
    const b = await svc.claim('B-1002', { volunteer: RAVI, shelterId: 'sh-sarai' });
    assert.equal(b.claimedBy, RAVI.id);
    await assert.rejects(svc.pickup('B-1002', { volunteer: ASHA }), (e) => e.code === 'NOT_YOURS');
  });

  test('shelter needs change mid-route and the volunteer is rerouted', async () => {
    await setup();
    await svc.claim('B-1001', { volunteer: ASHA, shelterId: 'sh-aiims' });
    await svc.pickup('B-1001', { volunteer: ASHA });
    assert.equal((await svc.check('B-1001')).status, 'ok');
    await svc.setNeeds('sh-aiims', { needs: { blankets: 0, jackets: 5, kidswear: 0 } });
    const check = await svc.check('B-1001');
    assert.equal(check.status, 'not_needed');
    assert.equal(check.needsChangedSinceClaim, true);
    assert.ok(check.alternatives.length > 0);
    await svc.redirect('B-1001', { volunteer: ASHA, shelterId: check.alternatives[0].shelterId });
    assert.equal((await svc.check('B-1001')).status, 'ok');
  });

  test('released bundles go back to the pool', async () => {
    await setup();
    await svc.claim('B-1004', { volunteer: ASHA, shelterId: 'sh-nizamuddin' });
    const b = await svc.release('B-1004', { volunteer: ASHA });
    assert.equal(b.status, 'available');
    assert.equal(b.claimedBy, undefined);
    await svc.claim('B-1004', { volunteer: RAVI, shelterId: 'sh-nizamuddin' });
  });

  test('message intake proposes merged needs', async () => {
    await setup();
    const r = await svc.understand('sh-kashmere', { text: 'aaj 60 kambal chahiye' });
    assert.deepEqual(r.proposedNeeds, { blankets: 60, jackets: 15, kidswear: 10 });
  });

  test('weather refresh sets tonight lows without bumping needs version', async () => {
    await setup();
    const before = (await svc.state()).shelters.find((s) => s.id === 'sh-kashmere');
    await svc.refreshWeather();
    const after = (await svc.state()).shelters.find((s) => s.id === 'sh-kashmere');
    assert.equal(after.weatherSource, 'open-meteo');
    assert.equal(after.version, before.version);
  });

  test('donations create bundles; bad input is rejected', async () => {
    await setup();
    const b = await svc.addBundle({ hubId: 'hub-mayur', items: { blankets: 3, jackets: 0, kidswear: 1 } });
    assert.equal(b.status, 'available');
    await assert.rejects(svc.addBundle({ hubId: 'hub-mayur', items: { blankets: 0 } }));
    await assert.rejects(svc.addBundle({ hubId: 'hub-mayur', items: { blankets: -4 } }));
  });

  test('Garam Call: a phone-style conversation files a street request', async () => {
    await setup();
    let r = await svc.callTurn({});
    assert.equal(r.stage, 'location');
    r = await svc.callTurn({ callId: r.callId, text: 'main kashmiri gate ke paas hoon' });
    assert.equal(r.stage, 'people');
    r = await svc.callTurn({ callId: r.callId, text: 'hum teen log hain' });
    r = await svc.callTurn({ callId: r.callId, text: 'kambal chahiye' });
    assert.equal(r.stage, 'confirm');
    assert.deepEqual(r.slots.needs, { blankets: 3 });
    r = await svc.callTurn({ callId: r.callId, text: 'haan' });
    assert.equal(r.stage, 'done');
    assert.ok(r.request.id);
    await assert.rejects(svc.callTurn({ callId: r.callId, text: 'hello' }), (e) => e.code === 'CALL_ENDED');
    const st = await svc.state();
    const street = st.shelters.find((s) => s.id === r.request.id);
    assert.equal(street.kind, 'street');
    assert.equal(st.streetOpen, 1);
    // People on the street jump the queue: the top suggestion goes to them, with only what they need.
    const top = st.suggestions[0];
    assert.equal(top.shelterId, street.id);
    assert.equal(top.items.blankets, 3);
  });

  test('claiming a big bundle for a street request takes only what is needed', async () => {
    await setup();
    let r = await svc.callTurn({ lat: 28.6431, lng: 77.2195 });
    assert.equal(r.slots.locationSource, 'gps');
    assert.equal(r.slots.landmark, 'New Delhi Railway Station');
    r = await svc.callTurn({ callId: r.callId, text: '2 log hain, 2 kambal' });
    r = await svc.callTurn({ callId: r.callId, text: 'ji haan' });
    const b = await svc.claim('B-1001', { volunteer: ASHA, shelterId: r.request.id });
    assert.deepEqual(b.items, { blankets: 2, jackets: 0, kidswear: 0 });
    const st = await svc.state();
    const rest = st.bundles.find((x) => x.splitFrom === 'B-1001');
    assert.equal(rest.items.blankets, 18);
    assert.equal(rest.status, 'available');
    await svc.deliver('B-1001', { volunteer: ASHA });
    const after = await svc.state();
    assert.equal(after.streetOpen, 0);
    assert.ok(!after.shelters.find((s) => s.id === r.request.id), 'fulfilled street request leaves the map');
  });

  test('phone line: Connect-style turns keyed by contact id', async () => {
    await setup();
    const id = 'CALL-connect-123';
    let r = await svc.callTurnForPhone({ callId: id, text: '' });
    assert.equal(r.stage, 'location');
    r = await svc.callTurnForPhone({ callId: id, text: 'nizamuddin, 2 log, 2 kambal' });
    assert.equal(r.stage, 'confirm');
    r = await svc.callTurnForPhone({ callId: id, text: 'haan ji' });
    assert.equal(r.stage, 'done');
  });
}

