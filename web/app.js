// WarmRoute web app. Plain JS, no build step. Talks to /api (Lambda behind CloudFront in AWS,
// or the local dev server).
const ITEMS = ['blankets', 'jackets', 'kidswear'];
const LABEL = { blankets: 'Blankets', jackets: 'Jackets', kidswear: "Kids' woollens" };
const ICON = { blankets: '🛏️', jackets: '🧥', kidswear: '🧒' };
const POLL_MS = 4000;

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const total = (items = {}) => ITEMS.reduce((s, k) => s + (items[k] || 0), 0);
const ago = (ms) => {
  if (!ms) return '';
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};
const streetOf = (id) => S.data?.shelters.find((s) => s.id === id && s.kind === 'street');
const time = (ms) => new Date(ms).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });

const store = {
  get volunteer() {
    let v = JSON.parse(localStorage.getItem('wr-volunteer') || 'null');
    if (!v) {
      v = { id: `v-${crypto.randomUUID().slice(0, 8)}`, name: '' };
      localStorage.setItem('wr-volunteer', JSON.stringify(v));
    }
    return v;
  },
  set volunteerName(name) {
    localStorage.setItem('wr-volunteer', JSON.stringify({ ...this.volunteer, name }));
  },
};

const S = {
  data: null,
  role: localStorage.getItem('wr-role') || 'volunteer',
  shelterId: localStorage.getItem('wr-shelter') || null,
  hubId: localStorage.getItem('wr-hub') || null,
  checks: {},
  seenEvents: new Set(),
  lastWarm: null,
};

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data;
}

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 4200);
}

const chips = (items, cls = '') =>
  `<div class="chips">${ITEMS.filter((k) => items[k])
    .map((k) => `<span class="chip ${cls}">${ICON[k]} ${items[k]} ${LABEL[k]}</span>`)
    .join('') || '<span class="chip">Nothing</span>'}</div>`;

function coldBadge(lowC) {
  if (lowC == null) return '';
  const cls = lowC <= 4 ? 'freezing' : 'cold';
  const word = lowC <= 4 ? 'Freezing tonight' : lowC <= 7 ? 'Very cold tonight' : 'Cold tonight';
  return `<span class="badge ${cls}" title="Forecast low for tonight. Colder shelters get priority.">❄ ${lowC}°C · ${word}</span>`;
}

function stepperGroup(prefix, values = {}) {
  return `<div class="steppers">${ITEMS.map(
    (k) => `<div class="stepper"><label for="${prefix}-${k}">${ICON[k]} ${LABEL[k]}</label>
      <div class="ctl"><button type="button" data-step="${prefix}-${k}" data-d="-5" aria-label="Less ${LABEL[k]}">−</button>
      <input id="${prefix}-${k}" type="number" min="0" inputmode="numeric" value="${values[k] || 0}" />
      <button type="button" data-step="${prefix}-${k}" data-d="5" aria-label="More ${LABEL[k]}">+</button></div></div>`
  ).join('')}</div>`;
}
const readSteppers = (prefix) => Object.fromEntries(ITEMS.map((k) => [k, Math.max(0, Number($(`#${prefix}-${k}`).value) || 0)]));

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-step]');
  if (!b) return;
  const input = $(`#${b.dataset.step}`);
  input.value = Math.max(0, (Number(input.value) || 0) + Number(b.dataset.d));
});

// ---------- Volunteer ----------
function renderVolunteerShell(panel) {
  const v = store.volunteer;
  panel.innerHTML = `
    <h2>Tonight's runs</h2>
    <p class="sub">Pick up a bundle from a collection point and take it to a night shelter. Runs are ranked by what each shelter still needs, how far it is, and how cold it will get tonight.</p>
    <div class="card row">
      <label for="vname" class="meta">Your name</label>
      <input id="vname" class="grow" placeholder="So shelters know who's coming" value="${esc(v.name)}" maxlength="40" />
    </div>
    <div id="my-runs"></div>
    <h3>Suggested runs</h3>
    <div id="suggestions"></div>
    <div class="card">
      <div class="row between">
        <div class="grow"><strong>What if two volunteers tap the same bundle?</strong>
        <div class="meta">Fires two real claims at the same instant. DynamoDB conditional writes let exactly one win.</div></div>
        <button class="btn ghost small" id="race-btn">Try a double claim</button>
      </div>
      <div id="race-out"></div>
    </div>
    <details class="card"><summary>All bundles</summary><div id="all-bundles"></div></details>`;
  $('#vname').addEventListener('change', (e) => {
    store.volunteerName = e.target.value.trim();
    toast(`Thanks ${e.target.value.trim() || 'friend'}! 🧣`);
  });
  $('#race-btn').addEventListener('click', runRace);
}

function needName() {
  const v = store.volunteer;
  if (v.name) return v;
  $('#vname')?.focus();
  toast('Add your name first, so the shelter knows who is coming', 'bad');
  return null;
}

async function claim(bundleId, shelterId) {
  const volunteer = needName();
  if (!volunteer) return;
  try {
    await api('POST', `/api/bundles/${bundleId}/claim`, { volunteer, shelterId });
    toast('Run claimed. Head to the collection point within an hour.', 'good');
  } catch (e) {
    toast(e.code === 'ALREADY_CLAIMED' ? 'Someone just claimed that one. Pick another run.' : e.message, 'bad');
  }
  refresh();
}

async function act(bundleId, action, extra = {}) {
  try {
    const res = await api('POST', `/api/bundles/${bundleId}/${action}`, { volunteer: store.volunteer, ...extra });
    if (action === 'deliver') {
      const extraPieces = total(res.surplus);
      toast(`Delivered! ${total(res.bundle.items)} people warmer tonight.${extraPieces ? ` ${extraPieces} extra pieces can go to the next shelter.` : ''}`, 'good');
    } else if (action === 'redirect') toast('Rerouted. Your map is updated.', 'good');
    else if (action === 'pickup') toast('Picked up. Ride safe in the fog.', 'good');
    else if (action === 'release') toast('Handed back. Someone else can take it.');
  } catch (e) {
    toast(e.message, 'bad');
  }
  refresh();
}

function renderVolunteer() {
  const { data } = S;
  const v = store.volunteer;
  const hub = (id) => data.hubs.find((h) => h.id === id);
  const shelter = (id) => data.shelters.find((s) => s.id === id);

  const mine = data.bundles.filter((b) => b.claimedBy === v.id && ['claimed', 'in_transit'].includes(b.status));
  $('#my-runs').innerHTML = mine.length
    ? `<h3>My runs</h3>${mine.map((b) => myRunCard(b, hub(b.hubId), shelter(b.shelterId))).join('')}`
    : '';

  $('#suggestions').innerHTML = data.suggestions.length
    ? data.suggestions.slice(0, 6).map((r, i) => `
      <div class="card ${i === 0 ? 'hl' : ''}">
        <div class="row between">
          <div class="route">${esc(r.hubName)}<span class="arrow">→</span>${esc(r.shelterName)}</div>
          ${r.kind === 'street' ? '<span class="badge street">🧍 On the street, no roof</span>' : coldBadge(r.tonightLowC)}
        </div>
        ${chips(r.items)}
        ${r.kind === 'street' ? `<div class="meta">📞 Asked for help on Garam Call ${ago(streetOf(r.shelterId)?.createdAt)}${r.split ? ' · take just these pieces, the rest stays at the collection point' : ''}</div>` : ''}
        <div class="row between">
          <span class="meta">${r.km} km · ${r.useful} pieces needed there · bundle ${esc(r.bundleId)}</span>
          <button class="btn" data-claim="${esc(r.bundleId)}" data-shelter="${esc(r.shelterId)}">Claim run</button>
        </div>
      </div>`).join('')
    : '<div class="card empty">Every bundle is on its way. Check back soon. 🎉</div>';

  $('#all-bundles').innerHTML = data.bundles.map((b) => `
    <div class="row between" style="padding:8px 0;border-bottom:1px solid var(--line)">
      <span><strong>${esc(b.id)}</strong> <span class="meta">at ${esc(hub(b.hubId)?.name)}</span></span>
      <span class="meta">${total(b.items)} pieces</span>
      <span class="badge status">${statusText(b)}</span>
    </div>`).join('');

  for (const btn of document.querySelectorAll('[data-claim]'))
    btn.onclick = () => claim(btn.dataset.claim, btn.dataset.shelter);
  for (const btn of document.querySelectorAll('[data-act]'))
    btn.onclick = () => act(btn.dataset.id, btn.dataset.act, btn.dataset.to ? { shelterId: btn.dataset.to } : {});
}

function statusText(b) {
  return { available: 'Waiting', claimed: `Claimed by ${esc(b.volunteerName)}`, in_transit: `On the way (${esc(b.volunteerName)})`, delivered: 'Delivered ✓' }[b.status] || b.status;
}

function myRunCard(b, hub, shelter) {
  const step = b.status === 'claimed' ? 0 : 1;
  const check = S.checks[b.id];
  let alert = '';
  if (check) {
    if (check.status === 'ok') alert = `<div class="alert ok">✓ ${esc(shelter?.name)} still needs this bundle.</div>`;
    else {
      const alts = check.alternatives.map((a) => `<button class="btn small" data-act="redirect" data-id="${esc(b.id)}" data-to="${esc(a.shelterId)}">Take it to ${esc(a.shelterName)} (${a.useful} needed, ${a.km} km)</button>`).join(' ');
      alert = `<div class="alert ${check.status === 'not_needed' ? 'bad' : 'warn'}">
        ${check.needsChangedSinceClaim ? '⚠ The shelter updated its needs after you claimed this. ' : ''}
        ${check.status === 'not_needed' ? `${esc(shelter?.name)} doesn't need these items any more.` : `${esc(shelter?.name)} now needs only ${check.useful} of your ${check.pieces} pieces.`}
        ${alts ? `<div class="row" style="margin-top:8px">${alts}</div>` : ''}</div>`;
    }
  }
  return `<div class="card hl">
    <div class="row between"><div class="route">${esc(hub?.name)}<span class="arrow">→</span>${esc(shelter?.name)}</div>${coldBadge(shelter?.tonightLowC)}</div>
    ${chips(b.items)}
    <div class="steps"><span class="${step === 0 ? 'now' : 'done'}">1 · Claimed</span><span class="${step === 1 ? 'now' : ''}">2 · Picked up</span><span>3 · Delivered</span></div>
    ${alert}
    <div class="row">
      ${b.status === 'claimed'
        ? `<button class="btn" data-act="pickup" data-id="${esc(b.id)}">I've picked it up</button><span class="meta">Hold expires at ${time(b.expiresAt)}</span>`
        : `<button class="btn ok" data-act="deliver" data-id="${esc(b.id)}">Delivered</button>`}
      <button class="btn ghost small" data-act="release" data-id="${esc(b.id)}">Hand back</button>
    </div>
  </div>`;
}

async function runRace() {
  const run = S.data.suggestions[0];
  if (!run) return toast('No free bundle to test with right now.');
  const people = [{ id: 'demo-asha', name: 'Asha (demo)' }, { id: 'demo-ravi', name: 'Ravi (demo)' }];
  const out = $('#race-out');
  out.innerHTML = '<div class="meta" style="margin-top:8px">Both tapping "Claim" on bundle ' + esc(run.bundleId) + '…</div>';
  const results = await Promise.allSettled(
    people.map((volunteer) => api('POST', `/api/bundles/${run.bundleId}/claim`, { volunteer, shelterId: run.shelterId }))
  );
  out.innerHTML = `<div class="race">${results.map((r, i) => `
    <div class="${r.status === 'fulfilled' ? 'win' : 'lose'}"><strong>${people[i].name}</strong><br/>
    ${r.status === 'fulfilled' ? '✅ Got the bundle' : `❌ ${esc(r.reason.message)}`}</div>`).join('')}</div>
    <p class="meta">Exactly one claim succeeded. The demo claim is handed back in a few seconds.</p>`;
  refresh();
  const winner = results.findIndex((r) => r.status === 'fulfilled');
  if (winner >= 0)
    setTimeout(() => api('POST', `/api/bundles/${run.bundleId}/release`, { volunteer: people[winner] }).then(refresh).catch(() => {}), 6000);
}

// ---------- Shelter ----------
const SAMPLES = [
  'aaj raat 30 kambal aur 10 jacket chahiye, bacche bhi hain',
  'आज रात ४० कंबल और बीस जैकेट चाहिए',
  'Bhaiya 60 log hain aaj, 45 razai aur 12 bacchon ke sweater bhej do',
];

function renderShelterShell(panel) {
  const shelters = S.data.shelters.filter((x) => x.kind !== 'street');
  if (!shelters.find((s) => s.id === S.shelterId)) S.shelterId = shelters[0]?.id;
  const s = shelters.find((x) => x.id === S.shelterId);
  panel.innerHTML = `
    <h2>Your shelter tonight</h2>
    <p class="sub">Tell volunteers what you need. They'll see it straight away.</p>
    <div class="card row">
      <label for="shelter-pick" class="meta">Shelter</label>
      <select id="shelter-pick" class="grow">${shelters.map((x) => `<option value="${esc(x.id)}" ${x.id === S.shelterId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
      <span id="shelter-cold">${coldBadge(s?.tonightLowC)}</span>
    </div>
    <div class="card">
      <div class="row between"><strong>🗣️ Bas bol do: just say what you need</strong><span class="badge ai">AI on Amazon Bedrock</span></div>
      <p class="meta">Speak or type in Hindi, Hinglish or English, the way you'd message a friend.</p>
      <div class="speak">
        <textarea id="say" placeholder="e.g. aaj raat 30 kambal aur 10 jacket chahiye"></textarea>
        <button class="mic" id="mic" title="Speak (Hindi or English)" aria-label="Speak">🎙️</button>
      </div>
      <div class="samples">${SAMPLES.map((t) => `<button data-sample="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      <div class="row" style="margin-top:10px"><button class="btn" id="understand">Understand my message</button></div>
      <div id="parsed"></div>
    </div>
    <div class="card">
      <strong>Tonight's needs</strong>
      <div id="needs-form">${stepperGroup('need', s?.needs)}</div>
      <div class="row between"><span class="meta" id="needs-updated"></span><button class="btn" id="save-needs">Save needs</button></div>
    </div>
    <h3>On the way to you</h3>
    <div id="incoming"></div>`;

  $('#shelter-pick').onchange = (e) => {
    S.shelterId = e.target.value;
    localStorage.setItem('wr-shelter', S.shelterId);
    renderPanel();
  };
  for (const b of document.querySelectorAll('[data-sample]')) b.onclick = () => { $('#say').value = b.dataset.sample; };
  $('#understand').onclick = understand;
  $('#save-needs').onclick = () => saveNeeds(readSteppers('need'));
  setupMic();
}

async function understand() {
  const text = $('#say').value.trim();
  if (!text) return toast('Type or say what you need first');
  const btn = $('#understand');
  btn.disabled = true;
  btn.textContent = 'Understanding…';
  try {
    const r = await api('POST', `/api/shelters/${S.shelterId}/understand`, { text });
    const found = Object.keys(r.needs);
    $('#parsed').innerHTML = `<div class="alert ${found.length ? 'ok' : 'warn'}" style="color:var(--text)">
      <div class="row between"><strong>${found.length ? 'Here is what I understood' : "I couldn't find any numbers in that"}</strong>
      <span class="badge ${r.source === 'bedrock' ? 'ai' : 'status'}">${r.source === 'bedrock' ? '✨ Amazon Bedrock' : 'Offline parser'}</span></div>
      ${found.length ? chips(r.needs, 'need') : ''}
      ${r.people ? `<div class="meta">👥 About ${r.people} people expected tonight</div>` : ''}
      ${r.notes.map((n) => `<div class="meta">• ${esc(n)}</div>`).join('')}
      ${found.length ? '<div class="row" style="margin-top:8px"><button class="btn ok" id="apply-parsed">Yes, update tonight\'s needs</button></div>' : ''}
    </div>`;
    if (found.length) $('#apply-parsed').onclick = () => saveNeeds(r.proposedNeeds, 'message');
  } catch (e) {
    toast(e.message, 'bad');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Understand my message';
  }
}

async function saveNeeds(needs, via) {
  try {
    await api('PUT', `/api/shelters/${S.shelterId}/needs`, { needs, via });
    toast('Needs updated. Volunteers can see it now.', 'good');
    $('#parsed') && ($('#parsed').innerHTML = '');
    await refresh();
    $('#needs-form').innerHTML = stepperGroup('need', S.data.shelters.find((s) => s.id === S.shelterId)?.needs);
  } catch (e) {
    toast(e.message, 'bad');
  }
}

function setupMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const mic = $('#mic');
  if (!SR) {
    mic.title = 'Voice input is not supported in this browser. Try Chrome.';
    mic.disabled = true;
    mic.style.opacity = 0.4;
    return;
  }
  let rec;
  mic.onclick = () => {
    if (rec) return rec.stop();
    rec = new SR();
    rec.lang = 'hi-IN';
    rec.interimResults = true;
    rec.onresult = (e) => { $('#say').value = [...e.results].map((r) => r[0].transcript).join(' '); };
    rec.onend = () => { mic.classList.remove('on'); rec = null; if ($('#say').value.trim()) understand(); };
    rec.onerror = (e) => toast(`Mic: ${e.error}`, 'bad');
    mic.classList.add('on');
    rec.start();
  };
}

function renderShelter() {
  const s = S.data.shelters.find((x) => x.id === S.shelterId);
  if (!s) return;
  $('#shelter-cold').innerHTML = coldBadge(s.tonightLowC);
  $('#needs-updated').textContent = `Still needed after runs on the way: ${ITEMS.map((k) => `${s.unmet[k]} ${LABEL[k].toLowerCase()}`).join(', ')}`;
  const incoming = S.data.bundles.filter((b) => b.shelterId === s.id && ['claimed', 'in_transit'].includes(b.status));
  $('#incoming').innerHTML = incoming.length
    ? incoming.map((b) => `<div class="card"><div class="row between"><strong>${esc(b.volunteerName)}</strong><span class="badge status">${b.status === 'in_transit' ? '🚲 On the way' : 'Heading to pickup'}</span></div>${chips(b.items)}</div>`).join('')
    : '<div class="card empty">Nothing on the way yet. Volunteers see your needs live.</div>';
}

// ---------- Collection point ----------
function renderHubShell(panel) {
  const { hubs } = S.data;
  if (!hubs.find((h) => h.id === S.hubId)) S.hubId = hubs[0]?.id;
  panel.innerHTML = `
    <h2>Collection point</h2>
    <p class="sub">Log donations as bundles. Each bundle shows up for volunteers instantly.</p>
    <div class="card row">
      <label for="hub-pick" class="meta">Collection point</label>
      <select id="hub-pick" class="grow">${hubs.map((h) => `<option value="${esc(h.id)}" ${h.id === S.hubId ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}</select>
    </div>
    <div class="card">
      <strong>Log a donation</strong>
      <div id="don-form">${stepperGroup('don')}</div>
      <input id="don-note" placeholder="Note for volunteers (optional), e.g. 'heavy, needs a car'" maxlength="120" />
      <div class="row" style="margin-top:10px"><button class="btn" id="log-don">Add bundle</button></div>
    </div>
    <h3>Bundles here</h3>
    <div id="hub-bundles"></div>`;
  $('#hub-pick').onchange = (e) => {
    S.hubId = e.target.value;
    localStorage.setItem('wr-hub', S.hubId);
    renderPanel();
  };
  $('#log-don').onclick = async () => {
    try {
      const b = await api('POST', '/api/bundles', { hubId: S.hubId, items: readSteppers('don'), note: $('#don-note').value });
      toast(`Bundle ${b.id} added. Volunteers can see it now.`, 'good');
      $('#don-form').innerHTML = stepperGroup('don');
      $('#don-note').value = '';
      refresh();
    } catch (e) {
      toast(e.message, 'bad');
    }
  };
}

function renderHub() {
  const list = S.data.bundles.filter((b) => b.hubId === S.hubId);
  const shelter = (id) => S.data.shelters.find((s) => s.id === id)?.name;
  $('#hub-bundles').innerHTML = list.length
    ? list.map((b) => `<div class="card"><div class="row between"><strong>${esc(b.id)}</strong><span class="badge status">${statusText(b)}</span></div>
        ${chips(b.items)}${b.shelterId ? `<div class="meta">Going to ${esc(shelter(b.shelterId))}</div>` : ''}${b.note ? `<div class="meta">📝 ${esc(b.note)}</div>` : ''}</div>`).join('')
    : '<div class="card empty">No bundles yet.</div>';
}


// ---------- Garam Call: voice helpline ----------
const CALL = { id: null, live: false, rec: null, turns: [], slots: {}, done: null, busy: false };
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const QUICK = ['Kashmere Gate ke paas hoon', 'hum teen log hain', 'kambal chahiye, ek bachcha bhi hai', 'haan'];

function renderCallShell(panel) {
  panel.innerHTML = `
    <h2>Garam Call · गरम कॉल</h2>
    <p class="sub">Anyone sleeping outside, or anyone passing by, can call and simply talk. The AI asks where they are, how many people, and what they need, then puts them on the map for the nearest volunteer. No app, no form, no reading needed.</p>
    <div class="phone">
      <div class="phone-head">
        <div class="meta">Demo helpline · runs in your browser</div>
        <div class="num">Garam Call</div>
        <div class="st" id="call-status">Tap to call. Speak Hindi, Hinglish or English.</div>
      </div>
      <div id="call-slots"></div>
      <div class="convo" id="convo" aria-live="polite"></div>
      <div id="call-done"></div>
      <button class="callbtn" id="callbtn" aria-label="Start call">📞</button>
      <div id="call-tools" hidden>
        <div class="row" style="margin-top:6px">
          <input id="call-text" class="grow" placeholder="Or type what you'd say…" />
          <button class="btn small" id="call-send">Send</button>
        </div>
        <div class="samples">${QUICK.map((q) => `<button data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
        <div class="row" style="margin-top:8px">
          <button class="btn ghost small" id="call-loc">📍 Share my location</button>
          ${SR ? '<button class="btn ghost small" id="call-mic">🎙️ Speak again</button>' : '<span class="meta">Voice input needs Chrome; typing works everywhere.</span>'}
        </div>
      </div>
    </div>
    <div class="card why">
      <strong>Why a phone call?</strong>
      <p class="meta" style="margin:6px 0 0">Most people sleeping on Delhi's pavements have a basic phone, not a smartphone, and many can't read. A voice call works for all of them. In this demo the call runs in the browser; the same agent is built to sit behind an Amazon Connect toll-free number.</p>
    </div>`;
  drawCall();
  $('#callbtn').onclick = () => (CALL.live ? endCall() : startCall());
  $('#call-send').onclick = () => { const t = $('#call-text').value.trim(); if (t) { $('#call-text').value = ''; sayToAgent(t); } };
  $('#call-text').addEventListener('keydown', (e) => e.key === 'Enter' && $('#call-send').click());
  for (const b of document.querySelectorAll('[data-q]')) b.onclick = () => sayToAgent(b.dataset.q);
  $('#call-loc').onclick = shareLocation;
  if ($('#call-mic')) $('#call-mic').onclick = listen;
}

function drawCall() {
  const conv = $('#convo');
  if (!conv) return;
  conv.innerHTML = CALL.turns.map((t) => `<div class="bubble ${t.who}">${esc(t.text)}${t.sub ? `<small>${esc(t.sub)}</small>` : ''}</div>`).join('');
  conv.scrollTop = conv.scrollHeight;
  const sl = CALL.slots;
  const needs = sl.needs && Object.keys(sl.needs).length ? ITEMS.filter((k) => sl.needs[k]).map((k) => `${sl.needs[k]} ${LABEL[k].toLowerCase()}`).join(', ') : '';
  $('#call-slots').innerHTML = CALL.id ? `<div class="slots">
    <div class="slot ${sl.landmark ? 'got' : ''}">📍 Where<b>${esc(sl.landmark || '…')}</b></div>
    <div class="slot ${sl.people ? 'got' : ''}">👥 People<b>${sl.people || '…'}</b></div>
    <div class="slot ${needs ? 'got' : ''}">🧣 Needs<b>${esc(needs || '…')}</b></div></div>` : '';
  const btn = $('#callbtn');
  btn.classList.toggle('end', CALL.live);
  btn.textContent = CALL.live ? '✕' : '📞';
  btn.setAttribute('aria-label', CALL.live ? 'Hang up' : 'Start call');
  $('#call-tools').hidden = !CALL.live;
  $('#call-done').innerHTML = CALL.done ? `<div class="done-card">✅ Help is on the way<div class="ref">${esc(CALL.done.id.toUpperCase())}</div>
    <div class="meta">${esc(CALL.done.name)} · now on every volunteer's map, at the top of the list</div></div>` : '';
}

function status(html) { const el = $('#call-status'); if (el) el.innerHTML = html; }

function speak(reply) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    speechSynthesis.cancel();
    const voices = speechSynthesis.getVoices();
    const hi = voices.find((v) => v.lang === 'hi-IN');
    const u = new SpeechSynthesisUtterance(hi ? reply.hi : reply.en);
    u.lang = hi ? 'hi-IN' : 'en-IN';
    if (hi) u.voice = hi;
    u.rate = 0.95;
    u.onend = u.onerror = () => resolve();
    status('🔊 Speaking…');
    speechSynthesis.speak(u);
    setTimeout(resolve, 12000);
  });
}

async function agentTurn(body) {
  CALL.busy = true;
  status('Thinking…');
  try {
    const r = await api('POST', '/api/call/turn', { callId: CALL.id, ...body });
    CALL.id = r.callId;
    CALL.slots = r.slots;
    CALL.turns.push({ who: 'agent', text: r.reply.hi, sub: r.reply.en });
    if (r.request) { CALL.done = r.request; refresh(); }
    drawCall();
    await speak(r.reply);
    if (r.stage === 'done') { CALL.live = false; status('Call ended. Thank you for calling.'); drawCall(); return; }
    status('Your turn. Speak or type.');
    if (CALL.live && SR) listen();
  } catch (e) {
    toast(e.message, 'bad');
    status('Something went wrong. Try again.');
  } finally {
    CALL.busy = false;
  }
}

function startCall() {
  Object.assign(CALL, { id: null, live: true, turns: [], slots: {}, done: null });
  drawCall();
  status('Connecting…');
  agentTurn({});
}

function endCall() {
  CALL.live = false;
  CALL.rec?.abort();
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  status('Call ended.');
  drawCall();
}

function sayToAgent(text) {
  if (!CALL.live || CALL.busy) return;
  CALL.rec?.abort();
  CALL.turns.push({ who: 'caller', text });
  drawCall();
  agentTurn({ text });
}

function listen() {
  if (!SR || !CALL.live || CALL.busy) return;
  CALL.rec?.abort();
  const rec = new SR();
  CALL.rec = rec;
  rec.lang = 'hi-IN';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  status('<span class="listening">● Listening<span class="wave"><i></i><i></i><i></i></span></span>');
  rec.onresult = (e) => { const t = e.results[0][0].transcript.trim(); if (t) sayToAgent(t); };
  rec.onerror = () => status('Didn\'t hear that. Tap "Speak again" or type.');
  rec.onend = () => { if (CALL.rec === rec) CALL.rec = null; };
  rec.start();
}

function shareLocation() {
  if (!navigator.geolocation) return toast('Location is not available on this device', 'bad');
  status('Getting your location…');
  navigator.geolocation.getCurrentPosition(
    (p) => { CALL.turns.push({ who: 'caller', text: '📍 Shared my location' }); drawCall(); agentTurn({ lat: p.coords.latitude, lng: p.coords.longitude }); },
    () => { toast('Could not get your location. Say a nearby place instead.', 'bad'); status('Your turn. Speak or type.'); },
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

// ---------- Map ----------
let map, layer;
function renderMap() {
  if (!window.L) {
    $('#map').innerHTML = '<div class="empty">Map unavailable offline</div>';
    return;
  }
  const { hubs, shelters, bundles } = S.data;
  if (!map) {
    map = L.map('map', { zoomControl: true, attributionControl: true });
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      maxZoom: 18,
    }).addTo(map);
    layer = L.layerGroup().addTo(map);
    map.fitBounds([...hubs, ...shelters].map((p) => [p.lat, p.lng]), { padding: [30, 30] });
  }
  layer.clearLayers();
  for (const b of bundles.filter((x) => ['claimed', 'in_transit'].includes(x.status))) {
    const h = hubs.find((x) => x.id === b.hubId);
    const s = shelters.find((x) => x.id === b.shelterId);
    if (h && s)
      L.polyline([[h.lat, h.lng], [s.lat, s.lng]], { color: '#ffb347', weight: 3, dashArray: '6 8', opacity: b.status === 'in_transit' ? 1 : 0.55 })
        .bindTooltip(`${b.volunteerName}: ${total(b.items)} pieces`).addTo(layer);
  }
  for (const h of hubs) {
    const stock = bundles.filter((b) => b.hubId === h.id && b.status === 'available').reduce((n, b) => n + total(b.items), 0);
    L.circleMarker([h.lat, h.lng], { radius: 9, color: '#7cc4ff', fillColor: '#7cc4ff', fillOpacity: 0.85, weight: 2 })
      .bindPopup(`<strong>${esc(h.name)}</strong><br/>${stock} pieces waiting`).addTo(layer);
  }
  for (const s of shelters.filter((x) => x.kind !== 'street')) {
    const need = total(s.unmet);
    L.circleMarker([s.lat, s.lng], { radius: 7 + Math.min(16, need / 6), color: '#ff7a45', fillColor: '#ff7a45', fillOpacity: need ? 0.6 : 0.15, weight: 2 })
      .bindPopup(`<strong>${esc(s.name)}</strong><br/>${need} pieces still needed${s.tonightLowC != null ? `<br/>❄ ${s.tonightLowC}°C tonight` : ''}`).addTo(layer);
  }
  for (const s of shelters.filter((x) => x.kind === 'street')) {
    L.circleMarker([s.lat, s.lng], { radius: 9, color: '#ff5fa2', fillColor: '#ff5fa2', fillOpacity: 0.9, weight: 3 })
      .bindPopup(`<strong>🧍 ${esc(s.name)}</strong><br/>${total(s.unmet)} pieces still needed<br/>Called ${ago(s.createdAt)}`).addTo(layer);
  }
}

// ---------- Shell ----------
function renderFeed() {
  const first = S.seenEvents.size === 0;
  $('#feed').innerHTML = S.data.events.map((e) => {
    const isNew = !first && !S.seenEvents.has(e.id);
    return `<li class="${isNew ? 'new' : ''}"><time>${time(e.at)}</time><span>${esc(e.text)}</span></li>`;
  }).join('') || '<li class="meta">Nothing yet tonight.</li>';
  for (const e of S.data.events) S.seenEvents.add(e.id);
}

function renderMeter() {
  const n = S.data.warmTonight;
  const el = $('#warm-count');
  el.textContent = n.toLocaleString('en-IN');
  if (S.lastWarm != null && n > S.lastWarm) {
    el.parentElement.classList.remove('bump');
    void el.offsetWidth;
    el.parentElement.classList.add('bump');
  }
  S.lastWarm = n;
}

function renderPanel() {
  for (const t of document.querySelectorAll('[data-role]')) t.setAttribute('aria-selected', String(t.dataset.role === S.role));
  const panel = $('#panel');
  ({ volunteer: renderVolunteerShell, shelter: renderShelterShell, hub: renderHubShell, call: renderCallShell })[S.role](panel);
  renderDynamic();
}

function renderDynamic() {
  ({ volunteer: renderVolunteer, shelter: renderShelter, hub: renderHub, call: () => {} })[S.role]();
  renderMeter();
  renderFeed();
  renderMap();
}

async function refreshChecks() {
  const v = store.volunteer;
  const mine = S.data.bundles.filter((b) => b.claimedBy === v.id && ['claimed', 'in_transit'].includes(b.status));
  const results = await Promise.all(mine.map((b) => api('GET', `/api/bundles/${b.id}/check`).then((r) => [b.id, r]).catch(() => null)));
  S.checks = Object.fromEntries(results.filter(Boolean));
}

let firstLoad = true;
async function refresh() {
  try {
    S.data = await api('GET', '/api/state');
    if (S.role === 'volunteer') await refreshChecks();
    if (firstLoad) {
      firstLoad = false;
      renderPanel();
    } else renderDynamic();
  } catch (e) {
    console.error(e);
  }
}

for (const t of document.querySelectorAll('[data-role]'))
  t.addEventListener('click', () => {
    S.role = t.dataset.role;
    localStorage.setItem('wr-role', S.role);
    renderPanel();
    refresh();
  });

$('#reset').addEventListener('click', async () => {
  try {
    await api('POST', '/api/demo/reset');
    S.seenEvents.clear();
    S.lastWarm = null;
    toast('Demo data reloaded');
    firstLoad = true;
    refresh();
  } catch (e) {
    toast(e.message, 'bad');
  }
});

refresh();
setInterval(() => document.visibilityState === 'visible' && refresh(), POLL_MS);
