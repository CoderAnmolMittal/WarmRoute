import { api } from '../api.js';
import { $, esc, icon, toast, busy, getPosition } from '../ui.js';

const VEHICLES = [['walk', 'On foot', 3], ['cycle', 'Bicycle', 8], ['scooter', 'Scooter / bike', 20], ['car', 'Car', 40]];
const TIMES = [['weekday_evenings', 'Weekday evenings'], ['weeknights', 'Late nights'], ['weekends', 'Weekends'], ['early_mornings', 'Early mornings']];

export async function render(main, ctx) {
  const p = ctx.me.profile;
  let gps = null;
  main.innerHTML = `
    <div style="max-width:620px;margin:0 auto" class="stack">
      <h2>Profile</h2>
      <form class="card pad-lg form" id="f">
        <div class="form-row">
          <label class="field">Name<input name="name" value="${esc(p.name)}" maxlength="60" /></label>
          <label class="field">Mobile<input name="phone" value="${esc(p.phone)}" inputmode="tel" /></label>
        </div>
        <label class="field">Email<input value="${esc(ctx.me.email)}" disabled /></label>
        ${p.role === 'volunteer' ? `
          <label class="field">Start area<span class="hint">Now: ${esc(p.home?.area || '')}</span>
            <div class="input-icon"><input name="homeText" placeholder="Change area" /><button type="button" class="icon-btn" id="loc" aria-label="Use my location">${icon('locate', 'sm')}</button></div></label>
          <div class="field">Travel<div class="choice-grid" style="margin-top:6px">${VEHICLES.map(([k, l]) => `<label class="choice"><input type="radio" name="vehicle" value="${k}" ${p.vehicle === k ? 'checked' : ''}/>${l}</label>`).join('')}</div></div>
          <label class="field">How far will you go? <span class="hint" id="rlabel">${p.radiusKm} km</span><input type="range" name="radiusKm" min="1" max="${VEHICLES.find((v) => v[0] === p.vehicle)?.[2] || 20}" value="${p.radiusKm}" /></label>
          <div class="field">Available<div class="choice-grid" style="margin-top:6px">${TIMES.map(([k, l]) => `<label class="choice"><input type="checkbox" name="availability" value="${k}" ${p.availability?.includes(k) ? 'checked' : ''}/>${l}</label>`).join('')}</div></div>` : ''}
        <button class="btn" type="submit">Save changes</button>
      </form>
      <button class="btn secondary" id="out">${icon('logout', 'sm')} Sign out</button>
    </div>`;
  const range = main.querySelector('[name=radiusKm]');
  if (range) range.oninput = () => ($('#rlabel').textContent = `${range.value} km`);
  main.querySelectorAll('[name=vehicle]').forEach((r) => (r.onchange = () => { const max = VEHICLES.find((v) => v[0] === r.value)[2]; range.max = max; if (+range.value > max) range.value = max; $('#rlabel').textContent = `${range.value} km`; }));
  $('#loc')?.addEventListener('click', (e) => busy(e.currentTarget, async () => { gps = await getPosition(); toast('Location set. Save to apply.'); }));
  $('#out').onclick = () => ctx.signOut();
  $('#f').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = { name: fd.get('name'), phone: fd.get('phone') };
    if (p.role === 'volunteer') Object.assign(body, { vehicle: fd.get('vehicle'), radiusKm: Number(fd.get('radiusKm')), availability: fd.getAll('availability'), homeText: fd.get('homeText') || undefined, home: gps || undefined });
    busy(e.submitter, async () => {
      await api('PATCH', '/api/me', body);
      await ctx.loadMe();
      toast('Saved', 'ok');
    });
  };
}
