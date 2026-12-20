import { api } from '../api.js';
import { $, esc, icon, toast, busy, itemList, steppers, readSteppers, total, when, clock, telLink, getPosition } from '../ui.js';

let S = null;
let gps = null;
const WINDOWS = ['Today, 6 – 10 PM', 'Tomorrow morning', 'Tomorrow evening', 'Any time today'];

export async function render(main, ctx) {
  const p = ctx.me.profile;
  gps = null;
  main.innerHTML = `
    <div class="row between" style="margin-bottom:18px">
      <div><h2>Hi ${esc(p.name.split(' ')[0])}</h2><p class="muted small" style="margin-top:3px">Post a pickup and follow it all the way to the shelter.</p></div>
      <div class="row" id="mystats"></div>
    </div>
    <div class="grid-2">
      <div class="stack">
        <div class="section-title"><h2>Your donations</h2></div>
        <div class="stack" id="list"><div class="skeleton"></div></div>
      </div>
      <form class="card pad-lg form sticky" id="f" novalidate>
        <h3>${icon('package', 'sm')} New pickup</h3>
        ${steppers('don', {}, { list: true })}
        <label class="field">Area or landmark<span class="hint">Shown to volunteers nearby</span>
          <div class="input-icon"><input name="area" placeholder="${esc(p.home?.area || 'e.g. Amar Colony, Lajpat Nagar')}" />
          <button type="button" class="icon-btn" id="locate" title="Use my current location" aria-label="Use my current location">${icon('locate', 'sm')}</button></div>
          <span class="tiny muted" id="gps" hidden>${icon('check', 'sm')} Using your current location</span></label>
        <label class="field">Full address<span class="hint">Only the volunteer who takes the run sees this</span><input name="address" value="${esc(p.address || '')}" placeholder="House / flat, street" required /></label>
        <div class="field">Pickup time<div class="choice-grid" style="margin-top:6px">${WINDOWS.map((w, i) => `<label class="choice"><input type="radio" name="window" value="${esc(w)}" ${i === 0 ? 'checked' : ''}/>${esc(w)}</label>`).join('')}</div></div>
        <label class="field">Note for the volunteer<input name="note" maxlength="140" placeholder="e.g. Heavy, 3 bags. Ring the bell twice." /></label>
        <button class="btn lg block" type="submit">Post pickup</button>
      </form>
    </div>`;
  $('#locate').onclick = (e) => busy(e.currentTarget, async () => {
    gps = await getPosition();
    $('#gps').hidden = false;
  });
  $('#f').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const items = readSteppers('don');
    if (!total(items)) return toast('Add at least one item', 'error');
    busy(e.submitter, async () => {
      const b = await api('POST', '/api/donations', { items, area: fd.get('area'), location: gps, address: fd.get('address'), window: fd.get('window'), note: fd.get('note') });
      toast(`Pickup posted. Your code is ${b.pickupCode}.`, 'ok');
      e.target.reset();
      document.querySelectorAll('#f .stepper input').forEach((i) => (i.value = 0));
      gps = null;
      $('#gps').hidden = true;
      await poll(ctx);
    });
  };
  await poll(ctx);
}

export async function poll(ctx) {
  S = await api('GET', '/api/state');
  draw(ctx);
}

const STATUS = {
  available: ['Waiting for a volunteer', 'warn'], claimed: ['Volunteer on the way', 'info'], in_transit: ['Collected', 'info'],
  delivered: ['Delivered', 'success'], cancelled: ['Cancelled', ''],
};

function timeline(d) {
  const steps = [
    { t: 'Posted', s: when(d.createdAt), done: true },
    { t: d.volunteerName ? `${d.volunteerName} is coming to collect` : 'Waiting for a volunteer', s: d.claimedAt ? `${when(d.claimedAt)} · ${telLink(d.volunteerPhone) || ''}` : 'Nearby volunteers can see it', done: !!d.claimedAt, now: d.status === 'available' },
    { t: 'Collected, verified with your code', s: d.pickedUpAt ? when(d.pickedUpAt) : 'Share your code only when they collect', done: !!d.pickedUpAt, now: d.status === 'claimed' },
    { t: d.shelterName ? `Delivered to ${d.shelterName}` : 'Delivered', s: d.deliveredAt ? `${when(d.deliveredAt)} · ${d.deliveryVerified === 'volunteer' ? 'handed to people on the street' : 'confirmed by the shelter'}` : '', done: d.status === 'delivered', now: d.status === 'in_transit' },
  ];
  return `<ol class="timeline">${steps.map((x) => `<li class="${x.done ? 'done' : x.now ? 'now' : ''}"><span class="dot">${x.done ? icon('check') : ''}</span><div><div class="t">${esc(x.t)}</div><div class="s">${x.s}</div></div></li>`).join('')}</ol>`;
}

function draw() {
  const list = S.myDonations || [];
  const delivered = list.filter((d) => d.status === 'delivered').reduce((n, d) => n + total(d.items), 0);
  $('#mystats').innerHTML = delivered ? `<span class="pill success">${icon('heart', 'sm')} ${delivered} people kept warm by you</span>` : '';
  $('#list').innerHTML = list.length
    ? list.map((d) => {
        const [label, cls] = STATUS[d.status] || [d.status, ''];
        const showCode = ['available', 'claimed'].includes(d.status);
        return `
        <div class="card stack">
          <div class="row between"><div class="row" style="gap:8px"><h3>${total(d.items)} pieces</h3><span class="small muted">from ${esc(d.pickup?.area || '')}</span></div><span class="pill ${cls}">${label}</span></div>
          ${itemList(d.items)}
          ${showCode ? `<div class="code-box"><div><div class="small" style="font-weight:600">Pickup code</div><div class="tiny muted">Give it to the volunteer only when they collect</div></div><span class="code">${esc(d.pickupCode)}</span></div>` : ''}
          ${d.status === 'cancelled' ? '' : timeline(d)}
          ${d.status === 'available' ? `<div><button class="btn danger-ghost sm" data-cancel="${esc(d.id)}">Cancel pickup</button></div>` : ''}
        </div>`;
      }).join('')
    : `<div class="card empty">${icon('package')}<p>No donations yet.</p><p class="small">Post your first pickup with the form.</p></div>`;
  document.querySelectorAll('[data-cancel]').forEach((b) => (b.onclick = () => {
    if (!confirm('Cancel this pickup?')) return;
    busy(b, async () => {
      await api('POST', `/api/donations/${b.dataset.cancel}/cancel`);
      toast('Pickup cancelled');
      S = await api('GET', '/api/state');
      draw();
    });
  }));
}
