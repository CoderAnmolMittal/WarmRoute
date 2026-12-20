import { api } from '../api.js';
import { $, esc, icon, toast, busy, itemList, coldPill, ago, clock, total, mapsLink, telLink } from '../ui.js';
import { createMap, legend } from '../map.js';

let S = null;
let map = null;
const checks = {};

export const hasMap = true;
export async function render(main, ctx) {
  const p = ctx.me.profile;
  main.innerHTML = `
    <div class="row between" style="margin-bottom:18px">
      <div><h2>Hi ${esc(p.name.split(' ')[0])}</h2>
        <p class="muted small" style="margin-top:3px">${icon('pin', 'sm')} Runs within ${p.radiusKm} km of ${esc(p.home?.area || 'your area')} · <a href="#/profile">change</a></p></div>
      <div class="row" id="mystats"></div>
    </div>
    <div class="grid-2">
      <div class="stack">
        <div id="active"></div>
        <div class="section-title"><h2>Runs near you</h2><span class="small muted" id="nearby"></span></div>
        <div class="stack" id="runs"><div class="skeleton"></div></div>
        <div id="history"></div>
      </div>
      <div class="stack sticky">
        <div id="map" class="map tall"></div>
        ${legend()}
      </div>
    </div>`;
  map = createMap($('#map'));
  await poll(ctx);
}

export async function poll(ctx) {
  S = await api('GET', '/api/state');
  const active = S.myRuns.filter((r) => ['claimed', 'in_transit'].includes(r.status));
  await Promise.all(active.map((r) => api('GET', `/api/runs/${r.id}/check`).then((c) => (checks[r.id] = c)).catch(() => {})));
  draw(ctx);
}

function draw(ctx) {
  const p = ctx.me.profile;
  const active = S.myRuns.filter((r) => ['claimed', 'in_transit'].includes(r.status));
  const done = S.myRuns.filter((r) => r.status === 'delivered');
  const delivered = done.reduce((n, r) => n + total(r.items), 0);
  $('#mystats').innerHTML = `<span class="pill success">${icon('heart', 'sm')} ${(p.delivered || 0) > delivered ? p.delivered : delivered} pieces delivered</span><span class="pill">${(p.runs || 0) > done.length ? p.runs : done.length} runs</span>`;
  $('#nearby').textContent = `${S.nearbyWaiting} pickup${S.nearbyWaiting === 1 ? '' : 's'} waiting nearby`;
  $('#active').innerHTML = active.length ? `<div class="section-title"><h2>Your active run${active.length > 1 ? 's' : ''}</h2></div><div class="stack" style="margin-top:10px">${active.map(activeCard).join('')}</div>` : '';

  $('#runs').innerHTML = S.suggestions.length
    ? S.suggestions.map((r, i) => `
      <div class="card run">
        <div class="row between">
          <div class="route">${icon('package', 'sm')} ${esc(r.pickup.area)} <span class="arrow">${icon('arrow', 'sm')}</span> ${esc(r.shelterName)}</div>
          ${r.kind === 'street' ? `<span class="pill street">${icon('street', 'sm')} On the street</span>` : coldPill(r.tonightLowC)}
        </div>
        ${itemList(r.items)}
        <div class="row between">
          <div class="meta">
            <span>${icon('pin', 'sm')} ${r.pickupKm} km to pickup</span>
            <span>${icon('nav', 'sm')} ${r.km} km to drop</span>
            <span>${r.useful} pieces needed there</span>
          </div>
          <button class="btn ${i === 0 ? '' : 'secondary'}" data-claim="${esc(r.bundleId)}" data-to="${esc(r.shelterId)}">Take this run</button>
        </div>
        ${r.split ? '<div class="tiny muted">Only these pieces are needed. The rest stays with the donor for another run.</div>' : ''}
      </div>`).join('')
    : `<div class="card empty">${icon('check')}<p>No runs near you right now.</p><p class="small">We'll show new pickups here as donors post them.</p></div>`;

  $('#history').innerHTML = done.length
    ? `<div class="section-title" style="margin-top:8px"><h2>Delivered</h2></div><div class="card flat" style="margin-top:10px"><ul class="feed">${done.slice(0, 8).map((r) => `<li><time>${clock(r.deliveredAt)}</time><span class="grow">${total(r.items)} pieces to ${esc(r.shelterName)}</span><span class="pill success">${icon('shield', 'sm')} Verified</span></li>`).join('')}</ul></div>`
    : '';

  map.draw({
    shelters: S.shelters,
    pickups: S.suggestions.map((r) => ({ ...r.pickup, items: r.items })),
    runs: active.map((r) => ({ from: r.pickup, to: S.shelters.find((s) => s.id === r.shelterId) })),
  });
  wire(ctx);
}

function activeCard(r) {
  const dest = S.shelters.find((s) => s.id === r.shelterId) || {};
  const street = dest.kind === 'street';
  const c = checks[r.id];
  const collected = r.status === 'in_transit';
  const stepNow = collected ? 1 : 0;
  let reroute = '';
  if (c && c.status !== 'ok') {
    reroute = `<div class="alert ${c.status === 'not_needed' ? 'danger' : 'warn'}">${icon('alert', 'sm')}<div class="body">
      <div><b>${c.needsChangedSinceClaim ? 'Needs changed since you claimed this. ' : ''}</b>${c.status === 'not_needed' ? `${esc(dest.name)} doesn't need these items any more.` : `${esc(dest.name)} now needs only ${c.useful} of your ${c.pieces} pieces.`}</div>
      ${c.alternatives.length ? `<div class="row" style="margin-top:8px">${c.alternatives.map((a) => `<button class="btn sm secondary" data-redirect="${esc(r.id)}" data-to="${esc(a.shelterId)}">Take it to ${esc(a.shelterName)} · ${a.km} km</button>`).join('')}</div>` : ''}
    </div></div>`;
  }
  return `
    <div class="card run" style="border-color:var(--accent)">
      <div class="row between">
        <div class="route">${esc(r.pickup?.area)} <span class="arrow">${icon('arrow', 'sm')}</span> ${esc(dest.name || r.shelterName)}</div>
        ${street ? `<span class="pill street">${icon('street', 'sm')} On the street</span>` : coldPill(dest.tonightLowC)}
      </div>
      <div class="progress"><div class="done"></div><div class="${collected ? 'done' : 'now'}"></div><div class="${collected ? 'now' : ''}"></div></div>
      <div class="progress-labels"><span>Claimed</span><span>Collected</span><span>Delivered</span></div>
      ${itemList(r.items)}
      ${!collected ? `
        <div class="card flat" style="background:var(--surface-2)">
          <div class="small muted">Collect from</div>
          <div style="font-weight:620">${esc(r.donorName)}</div>
          <div class="small">${esc(r.pickup?.address || '')}</div>
          <div class="meta" style="margin-top:6px">${telLink(r.donorPhone)}<span>${icon('clock', 'sm')} ${esc(r.window || '')}</span><a href="${mapsLink(r.pickup)}" target="_blank" rel="noopener">${icon('nav', 'sm')} Directions</a></div>
          ${r.note ? `<div class="small muted" style="margin-top:6px">“${esc(r.note)}”</div>` : ''}
        </div>
        <form class="code-input" data-pickup="${esc(r.id)}">
          <input name="code" inputmode="numeric" maxlength="4" placeholder="····" aria-label="Donor's pickup code" required />
          <button class="btn">${icon('shield', 'sm')} Confirm pickup</button>
        </form>
        <div class="tiny muted">Ask the donor for the 4-digit code in their app. Hold expires at ${clock(r.expiresAt)}.</div>`
      : `
        <div class="card flat" style="background:var(--surface-2)">
          <div class="small muted">Deliver to</div>
          <div style="font-weight:620">${esc(dest.name)}</div>
          ${dest.address ? `<div class="small">${esc(dest.address)}</div>` : ''}
          <div class="meta" style="margin-top:6px">${telLink(dest.phone)}<a href="${mapsLink(dest)}" target="_blank" rel="noopener">${icon('nav', 'sm')} Directions</a></div>
        </div>
        ${reroute}
        ${street
          ? `<button class="btn success" data-deliver="${esc(r.id)}">${icon('check', 'sm')} Handed over</button>`
          : `<form class="code-input" data-deliver-form="${esc(r.id)}">
              <input name="code" inputmode="numeric" maxlength="4" placeholder="····" aria-label="Shelter's delivery code" required />
              <button class="btn success">${icon('check', 'sm')} Confirm delivery</button></form>
             <div class="tiny muted">Ask shelter staff for their delivery code, or they can tap “Received” on their screen.</div>`}`}
      <div><button class="btn danger-ghost sm" data-release="${esc(r.id)}">Hand back this run</button></div>
    </div>`;
}

function wire(ctx) {
  const after = () => poll(ctx);
  document.querySelectorAll('[data-claim]').forEach((b) => (b.onclick = () => busy(b, async () => {
    try {
      await api('POST', `/api/runs/${b.dataset.claim}/claim`, { shelterId: b.dataset.to });
      toast('Run is yours. Head to the pickup within the hour.', 'ok');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      if (e.code === 'ALREADY_CLAIMED') toast('Another volunteer just took this one. Pick another run.', 'error');
      else throw e;
    }
    await after();
  })));
  document.querySelectorAll('[data-pickup]').forEach((f) => (f.onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      await api('POST', `/api/runs/${f.dataset.pickup}/pickup`, { code: new FormData(f).get('code') });
      toast('Pickup verified. The donor can see it.', 'ok');
      await after();
    });
  }));
  document.querySelectorAll('[data-deliver-form]').forEach((f) => (f.onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => delivered(await api('POST', `/api/runs/${f.dataset.deliverForm}/deliver`, { code: new FormData(f).get('code') })));
  }));
  document.querySelectorAll('[data-deliver]').forEach((b) => (b.onclick = () => busy(b, async () => delivered(await api('POST', `/api/runs/${b.dataset.deliver}/deliver`, {})))));
  document.querySelectorAll('[data-redirect]').forEach((b) => (b.onclick = () => busy(b, async () => {
    await api('POST', `/api/runs/${b.dataset.redirect}/redirect`, { shelterId: b.dataset.to });
    toast('Rerouted', 'ok');
    await after();
  })));
  document.querySelectorAll('[data-release]').forEach((b) => (b.onclick = () => {
    if (!confirm('Hand this run back so someone else can take it?')) return;
    busy(b, async () => {
      await api('POST', `/api/runs/${b.dataset.release}/release`);
      toast('Run handed back');
      await after();
    });
  }));
  async function delivered(res) {
    const extra = total(res.surplus);
    toast(`Delivered. ${total(res.bundle.items) - extra} people warmer tonight.${extra ? ` ${extra} extra pieces: take them to the next shelter.` : ''}`, 'ok');
    await ctx.loadMe();
    await after();
  }
}
