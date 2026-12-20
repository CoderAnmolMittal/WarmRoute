// Garam Call: public voice helpline. No sign-in, ever.
import { api } from '../api.js';
import { $, esc, icon, toast, ITEMS, LABEL } from '../ui.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const QUICK = ['Kashmere Gate ke paas hoon', 'hum teen log hain', 'kambal chahiye, ek bachcha bhi hai', 'haan'];
let C = null;

export async function render(main) {
  C = { id: null, live: false, rec: null, turns: [], slots: {}, done: null, busy: false };
  main.innerHTML = `
    <div style="max-width:640px;margin:0 auto" class="stack">
      <div style="text-align:center">
        <h2>Garam Call · गरम कॉल</h2>
        <p class="muted" style="margin-top:6px">Sleeping outside tonight, or with someone who is? Just talk. We'll find you warm clothes.</p>
      </div>
      <div class="phone">
        <div class="status" id="st">Tap to start. Speak Hindi, Hinglish or English.</div>
        <div id="slots"></div>
        <div class="convo" id="convo" aria-live="polite"></div>
        <div id="done"></div>
        <button class="callbtn ring" id="callbtn" aria-label="Start call">${icon('phone', 'lg')}</button>
        <div id="tools" hidden>
          <form class="row" id="tf" style="margin-top:6px;flex-wrap:nowrap">
            <input id="tx" class="grow" placeholder="Or type here…" autocomplete="off" />
            <button class="btn sm">${icon('send', 'sm')}</button>
          </form>
          <div class="quick">${QUICK.map((q) => `<button data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
          <div class="row" style="margin-top:10px;justify-content:center">
            <button class="btn secondary sm" id="loc">${icon('locate', 'sm')} Share my location</button>
            ${SR ? `<button class="btn secondary sm" id="again">${icon('mic', 'sm')} Speak</button>` : ''}
          </div>
        </div>
      </div>
      <p class="tiny muted" style="text-align:center">Free. No sign-up. Works in Hindi and English. A toll-free number is coming soon.</p>
    </div>`;
  $('#callbtn').onclick = () => (C.live ? end() : start());
  $('#tf').onsubmit = (e) => { e.preventDefault(); const t = $('#tx').value.trim(); if (t) { $('#tx').value = ''; say(t); } };
  main.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => say(b.dataset.q)));
  $('#loc').onclick = shareLocation;
  $('#again')?.addEventListener('click', listen);
  draw();
}
export function leave() {
  C?.rec?.abort();
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}

const status = (h) => $('#st') && ($('#st').innerHTML = h);

function draw() {
  if (!$('#convo')) return;
  $('#convo').innerHTML = C.turns.map((t) => `<div class="bubble ${t.who}">${esc(t.text)}${t.sub ? `<small>${esc(t.sub)}</small>` : ''}</div>`).join('');
  $('#convo').scrollTop = 1e6;
  const s = C.slots;
  const needs = s.needs ? ITEMS.filter((k) => s.needs[k]).map((k) => `${s.needs[k]} ${LABEL[k].toLowerCase()}`).join(', ') : '';
  $('#slots').innerHTML = C.id ? `<div class="slots">
    <div class="slot ${s.landmark ? 'got' : ''}">Where<b>${esc(s.landmark || '…')}</b></div>
    <div class="slot ${s.people ? 'got' : ''}">People<b>${s.people || '…'}</b></div>
    <div class="slot ${needs ? 'got' : ''}">Needs<b>${esc(needs || '…')}</b></div></div>` : '';
  const b = $('#callbtn');
  b.className = `callbtn ${C.live ? 'end' : C.done ? '' : 'ring'}`;
  b.innerHTML = icon(C.live ? 'x' : 'phone', 'lg');
  b.setAttribute('aria-label', C.live ? 'End call' : 'Start call');
  $('#tools').hidden = !C.live;
  $('#done').innerHTML = C.done ? `<div class="alert success" style="margin-top:10px">${icon('check', 'sm')}<div class="body"><b>Help is on the way.</b><div class="small">Reference <b>${esc(C.done.id.toUpperCase())}</b> · ${esc(C.done.name)}${C.done.outOfRange ? ' · few volunteers in this area yet' : ' · now at the top of every nearby volunteer\u2019s list'}</div></div></div>` : '';
}

function speak(reply) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve();
    speechSynthesis.cancel();
    const hi = speechSynthesis.getVoices().find((v) => v.lang === 'hi-IN');
    const u = new SpeechSynthesisUtterance(hi ? reply.hi : reply.en);
    u.lang = hi ? 'hi-IN' : 'en-IN';
    if (hi) u.voice = hi;
    u.rate = 0.95;
    u.onend = u.onerror = resolve;
    status('Speaking…');
    speechSynthesis.speak(u);
    setTimeout(resolve, 12000);
  });
}

async function turn(body) {
  C.busy = true;
  status('Thinking…');
  try {
    const r = await api('POST', '/api/call/turn', { callId: C.id, ...body });
    C.id = r.callId;
    C.slots = r.slots;
    C.turns.push({ who: 'agent', text: r.reply.hi, sub: r.reply.en });
    if (r.request) C.done = r.request;
    draw();
    await speak(r.reply);
    if (r.stage === 'done') { C.live = false; status('Call ended. Stay warm.'); draw(); return; }
    status('Your turn. Speak or type.');
    if (C.live && SR) listen();
  } catch (e) {
    toast(e.message, 'error');
    status('Something went wrong. Try again.');
  } finally {
    C.busy = false;
  }
}

function start() {
  Object.assign(C, { id: null, live: true, turns: [], slots: {}, done: null });
  draw();
  turn({});
}
function end() {
  C.live = false;
  leave();
  status('Call ended.');
  draw();
}
function say(text) {
  if (!C.live || C.busy) return;
  C.rec?.abort();
  C.turns.push({ who: 'caller', text });
  draw();
  turn({ text });
}
function listen() {
  if (!SR || !C.live || C.busy) return;
  C.rec?.abort();
  const rec = new SR();
  C.rec = rec;
  rec.lang = 'hi-IN';
  status('<span class="listening">● Listening…</span>');
  rec.onresult = (e) => { const t = e.results[0][0].transcript.trim(); if (t) say(t); };
  rec.onerror = () => status('Didn\u2019t catch that. Tap Speak or type.');
  rec.onend = () => { if (C.rec === rec) C.rec = null; };
  rec.start();
}
function shareLocation() {
  if (!navigator.geolocation) return toast('Location is not available', 'error');
  status('Getting your location…');
  navigator.geolocation.getCurrentPosition(
    (p) => { C.turns.push({ who: 'caller', text: 'Shared my location' }); draw(); turn({ lat: p.coords.latitude, lng: p.coords.longitude }); },
    () => { toast('Could not get your location. Say a nearby place instead.', 'error'); status('Your turn.'); },
    { enableHighAccuracy: true, timeout: 10000 }
  );
}
