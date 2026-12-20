import { api } from '../api.js';
import { $, esc, icon, toast, busy, itemList, when } from '../ui.js';

export async function render(main, ctx) {
  if (!ctx.me?.isAdmin) {
    main.innerHTML = `<div class="card empty">${icon('shield')}<p>Admins only.</p></div>`;
    return;
  }
  const S = await api('GET', '/api/state');
  main.innerHTML = `
    <h2 style="margin-bottom:6px">Admin</h2>
    <p class="muted small" style="margin-bottom:18px">Check new shelters before volunteers see them. Call the number to confirm.</p>
    <div class="stack">
      ${(S.pending || []).map((s) => `
        <div class="card row between">
          <div class="grow">
            <h3>${esc(s.name)}</h3>
            <div class="small">${esc(s.address || '')}</div>
            <div class="meta" style="margin-top:6px"><span>${icon('phone', 'sm')} ${esc(s.phone || '')}</span><span>${s.capacity ? `${s.capacity} beds` : ''}</span><span>Registered ${when(s.createdAt)}</span></div>
            <div style="margin-top:8px">${itemList(s.needs)}</div>
          </div>
          <div class="row"><button class="btn success sm" data-ok="${esc(s.id)}">${icon('check', 'sm')} Verify</button><button class="btn danger-ghost sm" data-no="${esc(s.id)}">Reject</button></div>
        </div>`).join('') || `<div class="card empty">${icon('check')}<p>No shelters waiting.</p></div>`}
      ${ctx.config?.demo ? `<div class="card row between"><div><h3>Demo data</h3><p class="small muted">Reload the sample shelters and pickups.</p></div><button class="btn secondary sm" id="reset">${icon('refresh', 'sm')} Reset demo</button></div>` : ''}
      <div class="card row between"><div><h3>Forecasts</h3><p class="small muted">Refresh tonight's lows now (runs every 3 hours anyway).</p></div><button class="btn secondary sm" id="wx">${icon('snow', 'sm')} Refresh</button></div>
    </div>`;
  const decide = (id, approve, b) => busy(b, async () => {
    await api('POST', `/api/admin/shelters/${id}/verify`, { approve });
    toast(approve ? 'Shelter verified' : 'Shelter rejected', 'ok');
    render(main, ctx);
  });
  main.querySelectorAll('[data-ok]').forEach((b) => (b.onclick = () => decide(b.dataset.ok, true, b)));
  main.querySelectorAll('[data-no]').forEach((b) => (b.onclick = () => decide(b.dataset.no, false, b)));
  $('#reset')?.addEventListener('click', (e) => {
    if (!confirm('Reload demo data? Current shelters and pickups will be replaced.')) return;
    busy(e.currentTarget, async () => { await api('POST', '/api/demo/reset'); toast('Demo data reloaded', 'ok'); });
  });
  $('#wx').onclick = (e) => busy(e.currentTarget, async () => { const r = await api('POST', '/api/weather/refresh'); toast(`Updated ${r.updated} forecasts`, 'ok'); });
}
