import { createService } from '../src/service.js';
import { createLocalAuth } from '../src/auth.js';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '../src/seed.js';

const fakeGeocode = async (text) => {
  if (/karnal|करनाल/i.test(text)) return { name: 'Sector 13, Karnal', lat: 29.6857, lng: 76.9905, source: 'test' };
  if (/lajpat/i.test(text)) return { name: 'Lajpat Nagar', lat: 28.5677, lng: 77.2433, source: 'test' };
  if (/connaught|cp/i.test(text)) return { name: 'Connaught Place', lat: 28.6315, lng: 77.2167, source: 'test' };
  return null;
};

// Shared behaviour tests, run against both the memory store and DynamoDB (dynalite).
export function serviceSuite(test, assert, makeStore) {
  let now, svc, T;
  const signIn = async (email) => (await svc.signIn({ email, password: DEMO_PASSWORD })).idToken;
  const setup = async () => {
    now = 1_800_000_000_000;
    const store = await makeStore();
    const auth = createLocalAuth(store, { secret: 'test', clock: () => now });
    svc = createService(store, {
      auth, clock: () => now, geocode: fakeGeocode, allowReset: true, admins: ['admin@test.in'],
      weather: async (places) => Object.fromEntries(places.map((s, i) => [s.id, 2 + i])),
    });
    await svc.reset();
    T = {};
    for (const a of DEMO_ACCOUNTS) T[a.role] = await signIn(a.email);
  };
  const newVolunteer = async (name) => {
    const { idToken } = await svc.signUp({ email: `${name.toLowerCase()}@test.in`, password: 'secret123', name });
    await svc.onboard(idToken, { role: 'volunteer', name, phone: '+91 98111 22334', vehicle: 'car', availability: ['weekends'], agreed: true, homeText: 'Connaught Place' });
    return idToken;
  };

  test('sign-up, sign-in and wrong passwords', async () => {
    await setup();
    await assert.rejects(svc.signUp({ email: 'x@test.in', password: 'short', name: 'X' }), /8 characters/);
    const t = await svc.signUp({ email: 'New@Test.in', password: 'secret123', name: 'Neha' });
    assert.ok(t.idToken);
    await assert.rejects(svc.signUp({ email: 'new@test.in', password: 'secret123', name: 'Neha' }), /already exists/);
    await assert.rejects(svc.signIn({ email: 'new@test.in', password: 'nope1234' }), /Wrong email or password/);
    const me = await svc.me((await svc.signIn({ email: 'new@test.in', password: 'secret123' })).idToken);
    assert.equal(me.profile, null);
    await assert.rejects(svc.state('garbage'), /sign in/);
  });

  test('volunteer onboarding validates and places them on the map', async () => {
    await setup();
    const { idToken } = await svc.signUp({ email: 'v@test.in', password: 'secret123', name: 'Vik' });
    await assert.rejects(svc.onboard(idToken, { role: 'volunteer', phone: '123', vehicle: 'car', availability: ['weekends'], agreed: true, homeText: 'cp' }), /10-digit/);
    await assert.rejects(svc.onboard(idToken, { role: 'volunteer', phone: '9811122334', vehicle: 'car', availability: ['weekends'], agreed: false, homeText: 'cp' }), /code of conduct/);
    const me = await svc.onboard(idToken, { role: 'volunteer', phone: '9811122334', vehicle: 'cycle', radiusKm: 50, availability: ['weekends', 'bogus'], agreed: true, homeText: 'Connaught Place' });
    assert.equal(me.profile.radiusKm, 8, 'radius capped by vehicle');
    assert.deepEqual(me.profile.availability, ['weekends']);
    assert.equal(me.profile.home.area, 'Connaught Place');
  });

  test('only one of two simultaneous claims wins', async () => {
    await setup();
    const a = await newVolunteer('Asha');
    const r = await newVolunteer('Ravi');
    const results = await Promise.allSettled([
      svc.claim(a, 'B-1001', { shelterId: 'sh-aiims' }),
      svc.claim(r, 'B-1001', { shelterId: 'sh-kashmere' }),
    ]);
    assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(results.find((x) => x.status === 'rejected').reason.code, 'ALREADY_CLAIMED');
  });

  test('twenty volunteers racing for one pickup: exactly one wins', async () => {
    await setup();
    const vols = [];
    for (let i = 0; i < 20; i++) vols.push(await newVolunteer(`Vol${i}`));
    const results = await Promise.allSettled(vols.map((t) => svc.claim(t, 'B-1003', { shelterId: 'sh-jahangirpuri' })));
    assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  });

  test('verified chain: donor code at pickup, shelter code at delivery', async () => {
    await setup();
    const v = T.volunteer;
    await svc.claim(v, 'B-1002', { shelterId: 'sh-kashmere' });
    // Donor sees the run claimed and their own pickup code; volunteer sees donor phone + address.
    let donor = await svc.state(T.donor);
    const d = donor.myDonations.find((x) => x.id === 'B-1002');
    assert.equal(d.status, 'claimed');
    assert.equal(d.volunteerName, 'Aarav Sharma');
    assert.match(d.pickupCode, /^\d{4}$/);
    const vs = await svc.state(v);
    const run = vs.myRuns.find((x) => x.id === 'B-1002');
    assert.equal(run.donorPhone, '9810012345');
    assert.equal(run.pickupCode, undefined, 'volunteer never sees the code');
    // Others don't see private details.
    const other = await newVolunteer('Other');
    const os = await svc.state(other);
    assert.ok(!os.myRuns.length);
    await assert.rejects(svc.deliver(v, 'B-1002', { code: '4821' }), /Collect it from the donor first/);
    await assert.rejects(svc.pickup(v, 'B-1002', { code: '0000' }), /doesn't match/);
    await svc.pickup(v, 'B-1002', { code: d.pickupCode });
    await assert.rejects(svc.deliver(v, 'B-1002', { code: '1111' }), /shelter's code/);
    const shelterView = await svc.state(T.shelter);
    assert.equal(shelterView.myShelter.deliveryCode, '4821');
    assert.equal(shelterView.incoming[0].volunteerName, 'Aarav Sharma');
    const { surplus } = await svc.deliver(v, 'B-1002', { code: shelterView.myShelter.deliveryCode });
    assert.equal(surplus.jackets, 0);
    donor = await svc.state(T.donor);
    const done = donor.myDonations.find((x) => x.id === 'B-1002');
    assert.equal(done.status, 'delivered');
    assert.equal(done.deliveryVerified, 'shelter-code');
    assert.equal(done.shelterName, 'Kashmere Gate night shelter');
    const after = await svc.state(T.shelter);
    assert.equal(after.myShelter.needs.jackets, 7);
    assert.equal((await svc.me(v)).profile.delivered, 41 + 14);
  });

  test('wrong pickup codes lock after five tries', async () => {
    await setup();
    await svc.claim(T.volunteer, 'B-1004', { shelterId: 'sh-jahangirpuri' });
    for (let i = 0; i < 5; i++) await assert.rejects(svc.pickup(T.volunteer, 'B-1004', { code: '9999' }));
    await assert.rejects(svc.pickup(T.volunteer, 'B-1004', { code: '8843' }), /Too many wrong codes/);
  });

  test('shelter staff can confirm a delivery themselves', async () => {
    await setup();
    await svc.claim(T.volunteer, 'B-1002', { shelterId: 'sh-kashmere' });
    await svc.pickup(T.volunteer, 'B-1002', { code: '2290' });
    const r = await svc.confirmReceipt(T.shelter, 'B-1002');
    assert.equal(r.bundle.deliveryVerified, 'shelter');
    await assert.rejects(svc.confirmReceipt(T.shelter, 'B-1001'), /not for your shelter/);
  });

  test('roles are enforced', async () => {
    await setup();
    await assert.rejects(svc.claim(T.donor, 'B-1001', { shelterId: 'sh-aiims' }), /Only volunteers/);
    await assert.rejects(svc.donate(T.volunteer, { items: { blankets: 1 } }), /Only donors/);
    await assert.rejects(svc.setNeeds(T.volunteer, { needs: {} }), /Only shelters/);
    await assert.rejects(svc.verifyShelter(T.shelter, 'sh-aiims', {}), /Admins only/);
  });

  test('donors post and cancel pickups', async () => {
    await setup();
    await assert.rejects(svc.donate(T.donor, { items: { blankets: 0 } }), /at least one/);
    const b = await svc.donate(T.donor, { items: { blankets: 3 }, address: 'House 9, Lajpat Nagar', area: 'Lajpat Nagar', window: 'After 7 PM' });
    assert.equal(b.status, 'available');
    assert.match(b.pickupCode, /^\d{4}$/);
    const c = await svc.cancelDonation(T.donor, b.id);
    assert.equal(c.status, 'cancelled');
    await assert.rejects(svc.cancelDonation(T.donor, 'B-1001'), (e) => e.code === 'NOT_YOURS');
  });

  test('new shelters wait for admin verification', async () => {
    await setup();
    const { idToken } = await svc.signUp({ email: 'sh@test.in', password: 'secret123', name: 'Meena' });
    const me = await svc.onboard(idToken, { role: 'shelter', phone: '9811122334', shelterName: 'Karnal Rain Basera', address: 'Sector 13, Karnal', capacity: 40, needs: { blankets: 20 } });
    assert.equal(me.shelter.verified, false);
    let pub = await svc.publicState();
    assert.ok(!pub.shelters.find((s) => s.id === me.shelter.id));
    const { idToken: admin } = await svc.signUp({ email: 'admin@test.in', password: 'secret123', name: 'Admin' });
    const st = await svc.state(admin);
    assert.equal(st.pending[0].id, me.shelter.id);
    await svc.verifyShelter(admin, me.shelter.id, { approve: true });
    pub = await svc.publicState();
    assert.ok(pub.shelters.find((s) => s.id === me.shelter.id));
  });

  test('stale claims expire and can be taken by someone else', async () => {
    await setup();
    const r = await newVolunteer('Ravi');
    await svc.claim(T.volunteer, 'B-1002', { shelterId: 'sh-sarai' });
    await assert.rejects(svc.claim(r, 'B-1002', { shelterId: 'sh-sarai' }));
    now += 61 * 60 * 1000;
    await svc.claim(r, 'B-1002', { shelterId: 'sh-sarai' });
    await assert.rejects(svc.pickup(T.volunteer, 'B-1002', { code: '2290' }), (e) => e.code === 'NOT_YOURS');
  });

  test('needs change mid-route and the volunteer is rerouted', async () => {
    await setup();
    await svc.claim(T.volunteer, 'B-1001', { shelterId: 'sh-kashmere' });
    await svc.pickup(T.volunteer, 'B-1001', { code: '7314' });
    assert.equal((await svc.check(T.volunteer, 'B-1001')).status, 'ok');
    await svc.setNeeds(T.shelter, { needs: { blankets: 0, jackets: 5, kidswear: 0 } });
    const check = await svc.check(T.volunteer, 'B-1001');
    assert.equal(check.status, 'not_needed');
    assert.equal(check.needsChangedSinceClaim, true);
    await svc.redirect(T.volunteer, 'B-1001', { shelterId: check.alternatives[0].shelterId });
    assert.equal((await svc.check(T.volunteer, 'B-1001')).status, 'ok');
  });

  test('suggestions respect the volunteer area', async () => {
    await setup();
    const { idToken } = await svc.signUp({ email: 'w@test.in', password: 'secret123', name: 'Walker' });
    await svc.onboard(idToken, { role: 'volunteer', phone: '9811122334', vehicle: 'walk', availability: ['weekends'], agreed: true, homeText: 'Lajpat Nagar' });
    const st = await svc.state(idToken);
    assert.ok(st.suggestions.length > 0);
    assert.ok(st.suggestions.every((r) => r.pickupKm <= 3));
    assert.ok(st.suggestions[0].pickup.lat.toString().split('.')[1].length <= 2, 'pickup location is approximate');
  });

  test('Bas bol do: message intake proposes merged needs', async () => {
    await setup();
    const r = await svc.understand(T.shelter, { text: 'aaj 60 kambal chahiye' });
    assert.deepEqual(r.proposedNeeds, { blankets: 60, jackets: 15, kidswear: 10 });
  });

  test('Garam Call files a street request that volunteers see first', async () => {
    await setup();
    let r = await svc.callTurn({});
    r = await svc.callTurn({ callId: r.callId, text: 'main kashmiri gate ke paas hoon' });
    r = await svc.callTurn({ callId: r.callId, text: 'hum teen log hain' });
    r = await svc.callTurn({ callId: r.callId, text: 'kambal chahiye' });
    assert.equal(r.stage, 'confirm');
    r = await svc.callTurn({ callId: r.callId, text: 'haan' });
    assert.equal(r.stage, 'done');
    await assert.rejects(svc.callTurn({ callId: r.callId, text: 'hello' }), (e) => e.code === 'CALL_ENDED');
    const st = await svc.state(T.volunteer);
    const top = st.suggestions[0];
    assert.equal(top.kind, 'street');
    assert.equal(top.items.blankets, 3);
    // Claiming takes only what's needed; the rest stays with the donor.
    const b = await svc.claim(T.volunteer, top.bundleId, { shelterId: top.shelterId });
    assert.equal(b.items.blankets, 3);
    const rest = (await svc.state(T.donor)).myDonations.find((x) => x.status === 'available' && x.items.blankets > 0 && x.id !== top.bundleId);
    assert.ok(rest || top.split === false);
  });

  test('Garam Call: a Hindi place outside Delhi is handled honestly', async () => {
    await setup();
    let r = await svc.callTurn({});
    r = await svc.callTurn({ callId: r.callId, text: 'करनाल सेक्टर 13' });
    assert.equal(r.slots.landmark, 'Sector 13, Karnal');
    r = await svc.callTurn({ callId: r.callId, text: '2 log hain, 2 kambal' });
    r = await svc.callTurn({ callId: r.callId, text: 'haan' });
    assert.equal(r.request.outOfRange, true);
    assert.match(r.reply.en, /few volunteers near/);
    const st = await svc.state(T.volunteer);
    assert.ok(!st.suggestions.some((x) => x.shelterId === r.request.id));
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

  test('public view has no private data', async () => {
    await setup();
    const pub = await svc.publicState();
    const json = JSON.stringify(pub);
    assert.ok(!json.includes('deliveryCode') && !json.includes('pickupCode') && !json.includes('9810012345'));
    assert.ok(pub.stats.shelters >= 5);
  });

  test('demo reset is admin-only once data exists', async () => {
    await setup();
    await assert.rejects(svc.reset(T.volunteer), /Admins only/);
  });
}
