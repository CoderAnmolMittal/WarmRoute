import { api } from '../api.js';
import { $, esc, icon, toast, busy, itemList, steppers, readSteppers, total, when, telLink, coldPill, ITEMS, LABEL } from '../ui.js';

let S = null;
const SAMPLES = ['aaj raat 30 kambal aur 10 jacket chahiye', 'आज रात ४० कंबल और बीस जैकेट चाहिए', '60 log hain, 45 razai aur 12 bacchon ke sweater'];

export async function render(main, ctx) {
  S = await api('GET', '/api/state');
  const s = S.myShelter;
  if (!s) {
    main.innerHTML = `<div class="card empty">${icon('alert')}<p>We couldn't find your shelter.</p></div>`;
    return;
  }
  main.innerHTML = `
    <div class="row between" style="margin-bottom:18px">
      <div><h2>${esc(s.name)}</h2><p class="muted small" style="margin-top:3px">${esc(s.address || '')}</p></div>
      <div class="row">${s.verified ? `<span class="pill success">${icon('shield', 'sm')} Verified</span>` : `<span class="pill warn">${icon('clock', 'sm')} Awaiting verification</span>`}${coldPill(s.tonightLowC)}</div>
    </div>
    ${s.verified ? '' : `<div class="alert warn" style="margin-bottom:16px">${icon('clock', 'sm')}<div class="body small">Our team is checking your shelter. Volunteers will see your needs as soon as it's verified, usually within a few hours.</div></div>`}
    <div class="grid-2">
      <div class="stack">
        <div class="card stack">
          <div class="card-head" style="margin:0"><h3>Tonight's needs</h3><span class="small muted" id="still"></span></div>
          <div class="row" style="align-items:stretch">
            <textarea id="say" rows="2" class="grow" style="min-height:48px" placeholder="Just say it: aaj raat 30 kambal aur 10 jacket chahiye"></textarea>
            <button class="mic" id="mic" title="Speak in Hindi or English" aria-label="Speak">${icon('mic')}</button>
          </div>
          <div class="quick">${SAMPLES.map((t) => `<button type="button" data-sample="${esc(t)}">${esc(t)}</button>`).join('')}</div>
          <div class="row"><button class="btn secondary sm" id="understand">${icon('sparkle', 'sm')} Fill from message</button><span class="tiny muted">Understands Hindi, Hinglish and English</span></div>
          <div id="parsed"></div>
          <div id="needs">${steppers('need', s.needs)}</div>
          <div><button class="btn" id="save">Save needs</button></div>
        </div>
        <div class="section-title"><h2>On the way</h2></div>
        <div class="stack" id="incoming"></div>
        <div id="received"></div>
      </div>
      <div class="stack sticky">
        <div class="card stack" style="text-align:center">
          <div class="small muted">Delivery code</div>
          <div class="code-big" id="code">${esc(s.deliveryCode)}</div>
          <div class="tiny muted">Tell this to volunteers when they arrive so the delivery is verified.</div>
          <div><button class="btn ghost sm" id="newcode">${icon('refresh', 'sm')} New code</button></div>
        </div>
        <div class="stats">
          <div class="stat"><div class="n" id="st-coming">0</div><div class="l">pieces on the way</div></div>
          <div class="stat"><div class="n" id="st-got">0</div><div class="l">received today</div></div>
        </div>
      </div>
    </div>`;
  main.querySelectorAll('[data-sample]').forEach((b) => (b.onclick = () => ($('#say').value = b.dataset.sample)));
  $('#understand').onclick = (e) => understand(e.currentTarget);
  $('#save').onclick = (e) => busy(e.currentTarget, () => save(readSteppers('need')));
  $('#newcode').onclick = (e) => {
    if (!confirm('Make a new delivery code? The old one stops working.')) return;
    busy(e.currentTarget, async () => {
      S = await api('POST', '/api/shelter/code');
      $('#code').textContent = S.myShelter.deliveryCode;
      toast('New delivery code ready', 'ok');
    });
  };
  setupMic();
  draw();
}

export async function poll() {
  S = await api('GET', '/api/state');
  draw();
}

async function save(needs, via) {
  await api('PUT', '/api/shelter/needs', { needs, via });
  toast('Needs updated. Volunteers see it now.', 'ok');
  S = await api('GET', '/api/state');
  $('#needs').innerHTML = steppers('need', S.myShelter.needs);
  $('#parsed').innerHTML = '';
  draw();
}

async function understand(btn) {
  const text = $('#say').value.trim();
  if (!text) return toast('Type or say what you need first', 'error');
  await busy(btn, async () => {
    const r = await api('POST', '/api/shelter/understand', { text });
    const found = Object.keys(r.needs);
    $('#parsed').innerHTML = found.length
      ? `<div class="alert success">${icon('sparkle', 'sm')}<div class="body grow">
          <div class="row between"><b>Here's what I understood</b><span class="tiny muted">${r.source === 'bedrock' ? 'Amazon Bedrock' : 'Offline parser'}</span></div>
          <div style="margin:8px 0">${itemList(r.needs)}</div>
          ${r.people ? `<div class="small muted">About ${r.people} people tonight</div>` : ''}
          ${r.notes.map((n) => `<div class="small muted">${esc(n)}</div>`).join('')}
          <button class="btn sm success" id="apply" style="margin-top:8px">Update needs</button></div></div>`
      : `<div class="alert warn">${icon('alert', 'sm')}<div class="body small">I couldn't find any numbers. Try “30 kambal aur 10 jacket”.</div></div>`;
    if (found.length) $('#apply').onclick = (e) => busy(e.currentTarget, () => save(r.proposedNeeds, 'message'));
  });
}

function setupMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const mic = $('#mic');
  if (!SR) { mic.hidden = true; return; }
  let rec = null;
  mic.onclick = () => {
    if (rec) return rec.stop();
    rec = new SR();
    rec.lang = 'hi-IN';
    rec.interimResults = true;
    rec.onresult = (e) => ($('#say').value = [...e.results].map((x) => x[0].transcript).join(' '));
    rec.onend = () => { mic.classList.remove('on'); rec = null; if ($('#say').value.trim()) understand($('#understand')); };
    rec.onerror = (e) => toast(`Microphone: ${e.error}`, 'error');
    mic.classList.add('on');
    rec.start();
  };
}

function draw() {
  const s = S.myShelter;
  const coming = S.incoming.filter((b) => ['claimed', 'in_transit'].includes(b.status));
  const today = S.incoming.filter((b) => b.status === 'delivered' && Date.now() - b.deliveredAt < 86400000);
  $('#still').textContent = `${total(s.unmet)} still needed after runs on the way`;
  $('#st-coming').textContent = coming.reduce((n, b) => n + total(b.items), 0);
  $('#st-got').textContent = today.reduce((n, b) => n + total(b.items), 0);
  $('#incoming').innerHTML = coming.length
    ? coming.map((b) => `
      <div class="card run">
        <div class="row between"><div class="route">${icon('bike', 'sm')} ${esc(b.volunteerName)}</div><span class="pill ${b.status === 'in_transit' ? 'info' : 'warn'}">${b.status === 'in_transit' ? 'On the way' : 'Going to pickup'}</span></div>
        ${itemList(b.items)}
        <div class="row between"><div class="meta">${telLink(b.volunteerPhone)}<span>from ${esc(b.pickup?.area || '')}</span></div>
        <button class="btn sm success" data-receive="${esc(b.id)}">${icon('check', 'sm')} Received</button></div>
      </div>`).join('')
    : `<div class="card empty">${icon('bike')}<p>Nothing on the way yet.</p><p class="small">Volunteers nearby can see your needs.</p></div>`;
  $('#received').innerHTML = today.length
    ? `<div class="section-title" style="margin-top:8px"><h2>Received today</h2></div><div class="card flat" style="margin-top:10px"><ul class="feed">${today.map((b) => `<li><time>${new Date(b.deliveredAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</time><span class="grow">${total(b.items)} pieces from ${esc(b.volunteerName)}</span></li>`).join('')}</ul></div>`
    : '';
  document.querySelectorAll('[data-receive]').forEach((b) => (b.onclick = () => busy(b, async () => {
    await api('POST', `/api/shelter/receive/${b.dataset.receive}`);
    toast('Marked as received. Thank you!', 'ok');
    await poll();
  })));
}
