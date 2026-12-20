import { api } from '../api.js';
import { $, esc, icon, total, ago } from '../ui.js';
import { createMap, legend } from '../map.js';

let map;
export async function render(main, ctx) {
  const data = await api('GET', '/api/public');
  const s = data.stats;
  const me = ctx.me;
  const cta = me?.profile?.onboarded
    ? `<a class="btn lg" href="#/app">Go to your dashboard ${icon('arrow', 'sm')}</a>`
    : `<a class="btn lg" href="#/signup?role=donor">${icon('package', 'sm')} Donate warm clothes</a>
       <a class="btn lg secondary" href="#/signup?role=volunteer">${icon('bike', 'sm')} Volunteer</a>`;
  const neediest = [...data.shelters].sort((a, b) => (b.kind === 'street') - (a.kind === 'street') || total(b.unmet) - total(a.unmet)).slice(0, 5);
  main.innerHTML = `
    <section class="hero">
      <div>
        <span class="pill accent">${icon('snow', 'sm')} Winter 2026 · Delhi NCR</span>
        <h1 style="margin-top:14px">Warm clothes, to the people who need them tonight.</h1>
        <p class="lead">Donors post a pickup. A nearby volunteer collects it with a one-time code. The shelter confirms it arrived. Every step is verified.</p>
        <div class="ctas">${cta}</div>
        <div><a class="help-line" href="#/call">${icon('phone', 'sm')} Sleeping outside or know someone who is? Call Garam Call ${icon('arrow', 'sm')}</a></div>
        ${me?.profile?.onboarded ? '' : `<p class="small muted" style="margin-top:14px">Run a night shelter? <a href="#/signup?role=shelter">Register it</a></p>`}
      </div>
      <div class="stack">
        <div class="stats">
          <div class="stat"><div class="n">${s.warmTonight}</div><div class="l">people kept warm tonight</div></div>
          <div class="stat"><div class="n">${s.pickupsWaiting}</div><div class="l">pickups waiting</div></div>
          <div class="stat"><div class="n">${s.shelters}</div><div class="l">verified shelters</div></div>
          <div class="stat"><div class="n">${s.streetOpen}</div><div class="l">calls for help open</div></div>
        </div>
        <div id="map" class="map"></div>
        ${legend()}
      </div>
    </section>
    <section class="steps3">
      ${[
        ['Donor posts a pickup', 'Blankets, jackets or kids\u2019 woollens, with a pickup time. You get a private 4-digit code.'],
        ['Volunteer collects it', 'Matched by distance, need and tonight\u2019s temperature. They can only collect with your code.'],
        ['Shelter confirms', 'Staff give the volunteer their delivery code, or tap received. You see it land.'],
      ].map(([t, d], i) => `<div class="card flat step3"><div class="n">${i + 1}</div><h3>${t}</h3><p>${d}</p></div>`).join('')}
    </section>
    <section style="margin-top:28px">
      <div class="section-title"><h2>Needed most right now</h2><span class="small muted">Updated live</span></div>
      <div class="stack" style="margin-top:10px">
        ${neediest.map((x) => `
          <div class="card flat row between">
            <div class="grow">
              <div class="row" style="gap:8px"><h3>${esc(x.name)}</h3>${x.kind === 'street' ? `<span class="pill street">${icon('street', 'sm')} On the street · ${ago(x.createdAt)}</span>` : ''}</div>
              <div class="meta" style="margin-top:4px"><span>${total(x.unmet)} pieces still needed</span>${x.tonightLowC != null ? `<span>${icon('snow', 'sm')} ${Math.round(x.tonightLowC)}°C tonight</span>` : ''}</div>
            </div>
          </div>`).join('') || '<div class="card empty">All needs are covered right now.</div>'}
      </div>
    </section>`;
  map = createMap($('#map'));
  map.draw({ shelters: data.shelters });
}
export const hasMap = true;
