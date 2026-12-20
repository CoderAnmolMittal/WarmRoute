import { api } from '../api.js';
import { $, esc, icon, toast, busy, steppers, readSteppers, getPosition } from '../ui.js';

const ROLES = {
  donor: { icon: 'package', title: 'Donate', text: 'Give blankets, jackets or kids\u2019 woollens. A volunteer collects from your door.' },
  volunteer: { icon: 'bike', title: 'Volunteer', text: 'Pick up donations near you and deliver them to shelters and people on the street.' },
  shelter: { icon: 'building', title: 'Run a shelter', text: 'Tell volunteers what your night shelter needs and confirm deliveries.' },
};
const VEHICLES = [['walk', 'On foot', '3 km'], ['cycle', 'Bicycle', '8 km'], ['scooter', 'Scooter / bike', '20 km'], ['car', 'Car', '40 km']];
const TIMES = [['weekday_evenings', 'Weekday evenings'], ['weeknights', 'Late nights'], ['weekends', 'Weekends'], ['early_mornings', 'Early mornings']];

export async function render(main, ctx, { params }) {
  const role = params.get('role') || sessionStorage.getItem('wr-role');
  if (role && ROLES[role]) return form(main, ctx, role);
  main.innerHTML = `
    <div style="max-width:760px;margin:2vh auto 0" class="stack">
      <div><h2>How would you like to help, ${esc((ctx.me?.name || '').split(' ')[0])}?</h2><p class="muted" style="margin-top:4px">You can only pick one role per account.</p></div>
      <div class="steps3">${Object.entries(ROLES).map(([k, r]) => `
        <button class="role-card" data-role="${k}"><span class="ic">${icon(r.icon)}</span><h3>${r.title}</h3><span class="small muted">${r.text}</span></button>`).join('')}</div>
    </div>`;
  main.querySelectorAll('[data-role]').forEach((b) => (b.onclick = () => form(main, ctx, b.dataset.role)));
}

function locationField(name, label, hint, placeholder) {
  return `<label class="field">${label}${hint ? `<span class="hint">${hint}</span>` : ''}
    <div class="input-icon"><input name="${name}" placeholder="${placeholder}" autocomplete="off" />
    <button type="button" class="icon-btn" data-locate="${name}" title="Use my current location" aria-label="Use my current location">${icon('locate', 'sm')}</button></div>
    <span class="tiny muted" id="${name}-gps" hidden>${icon('check', 'sm')} Using your current location</span></label>`;
}

function form(main, ctx, role) {
  sessionStorage.setItem('wr-role', role);
  const r = ROLES[role];
  const me = ctx.me;
  const gps = {};
  main.innerHTML = `
    <div style="max-width:640px;margin:2vh auto 0" class="stack">
      <button class="btn ghost sm" id="back" style="align-self:flex-start">\u2190 Choose a different role</button>
      <div class="row"><span class="pill accent">${icon(r.icon, 'sm')} ${r.title}</span></div>
      <h2>${role === 'volunteer' ? 'Set up your volunteer profile' : role === 'donor' ? 'A few details for pickups' : 'Register your shelter'}</h2>
      <form class="card pad-lg form" id="f" novalidate>
        <div class="form-row">
          <label class="field">Your name<input name="name" value="${esc(me?.name || '')}" required maxlength="60" /></label>
          <label class="field">Mobile number<span class="hint">${role === 'shelter' ? 'Shown to volunteers on their way' : 'Shared only with the person on your run'}</span><input name="phone" inputmode="tel" placeholder="98xxxxxxxx" required /></label>
        </div>
        ${role === 'volunteer' ? `
          ${locationField('homeText', 'Where will you start from?', 'Your area or a landmark. Only used to find runs near you.', 'e.g. Lajpat Nagar')}
          <div class="field">How do you travel?<div class="choice-grid" style="margin-top:6px">${VEHICLES.map(([k, l, d], i) => `
            <label class="choice"><input type="radio" name="vehicle" value="${k}" ${i === 2 ? 'checked' : ''}/>${l}<span class="tiny muted" style="margin-left:auto">${d}</span></label>`).join('')}</div></div>
          <div class="field">When can you help?<div class="choice-grid" style="margin-top:6px">${TIMES.map(([k, l]) => `<label class="choice"><input type="checkbox" name="availability" value="${k}"/>${l}</label>`).join('')}</div></div>
          <div class="card flat" style="background:var(--surface-2)">
            <h3 style="margin-bottom:6px">${icon('shield', 'sm')} Volunteer code of conduct</h3>
            <ul class="small muted" style="margin:0;padding-left:18px">
              <li>Collect only with the donor's code, and deliver only to the shelter or person you claimed.</li>
              <li>Treat everyone you meet with dignity. No photos of people without consent.</li>
              <li>Never ask for or accept money. Hand a run back if you can't finish it.</li>
            </ul>
            <label class="check" style="margin-top:10px"><input type="checkbox" name="agreed" /> I agree to the code of conduct</label>
          </div>` : ''}
        ${role === 'donor' ? `
          <div class="field">I am donating as<div class="choice-grid" style="margin-top:6px">
            <label class="choice"><input type="radio" name="donorType" value="individual" checked/>An individual</label>
            <label class="choice"><input type="radio" name="donorType" value="organisation"/>An organisation</label></div></div>
          <label class="field" id="org" hidden>Organisation name<input name="orgName" placeholder="e.g. Lajpat Nagar RWA" /></label>
          ${locationField('addressText', 'Usual pickup area', 'Optional. You can set it per donation too.', 'e.g. Amar Colony, Lajpat Nagar')}` : ''}
        ${role === 'shelter' ? `
          <label class="field">Shelter name<input name="shelterName" required placeholder="e.g. Kashmere Gate night shelter" /></label>
          ${locationField('address', 'Address', 'Volunteers will navigate here.', 'Street, area, city')}
          <label class="field">Beds / capacity<input name="capacity" type="number" min="0" inputmode="numeric" placeholder="e.g. 60" /></label>
          <div class="field">What do you need tonight?</div>${steppers('need')}
          <div class="alert info">${icon('shield', 'sm')}<div class="body small">New shelters are checked by our team before they appear to volunteers. You can set up everything meanwhile.</div></div>` : ''}
        <button class="btn lg block" type="submit">Finish</button>
      </form>
    </div>`;
  $('#back').onclick = () => { sessionStorage.removeItem('wr-role'); render(main, ctx, { params: new URLSearchParams() }); };
  main.querySelectorAll('input[name=donorType]').forEach((r) => (r.onchange = () => ($('#org').hidden = r.value !== 'organisation' || !r.checked)));
  main.querySelectorAll('[data-locate]').forEach((b) => (b.onclick = () => busy(b, async () => {
    const p = await getPosition();
    gps[b.dataset.locate] = p;
    $(`#${b.dataset.locate}-gps`).hidden = false;
    const input = main.querySelector(`[name=${b.dataset.locate}]`);
    if (!input.value) input.placeholder = 'Optional: add a landmark';
  })));
  $('#f').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = { role, name: fd.get('name'), phone: fd.get('phone') };
    if (role === 'volunteer') Object.assign(body, { homeText: fd.get('homeText'), home: gps.homeText, vehicle: fd.get('vehicle'), availability: fd.getAll('availability'), agreed: fd.get('agreed') === 'on' });
    if (role === 'donor') Object.assign(body, { donorType: fd.get('donorType'), orgName: fd.get('orgName'), addressText: fd.get('addressText') || (gps.addressText ? 'My location' : ''), home: gps.addressText });
    if (role === 'shelter') Object.assign(body, { shelterName: fd.get('shelterName'), address: fd.get('address'), location: gps.address, capacity: fd.get('capacity'), needs: readSteppers('need') });
    busy(e.submitter, async () => {
      await api('POST', '/api/me/onboard', body);
      sessionStorage.removeItem('wr-role');
      await ctx.loadMe();
      toast("You're all set", 'ok');
      ctx.go('#/app');
    });
  };
}
