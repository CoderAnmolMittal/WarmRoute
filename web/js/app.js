// WarmRoute single-page app: router, navigation, session.
import { $, esc, icon } from './ui.js';
import { api, getSession, onSessionChange, setSession } from './api.js';
import * as landing from './pages/landing.js';
import * as authPage from './pages/auth.js';
import * as onboard from './pages/onboard.js';
import * as volunteer from './pages/volunteer.js';
import * as donor from './pages/donor.js';
import * as shelter from './pages/shelter.js';
import * as admin from './pages/admin.js';
import * as profile from './pages/profile.js';
import * as call from './pages/call.js';

const ctx = {
  config: null,
  me: null,
  go: (hash) => (location.hash === hash ? route() : (location.hash = hash)),
  async loadMe() {
    ctx.me = getSession() ? await api('GET', '/api/me').catch(() => null) : null;
    if (!ctx.me && getSession()) setSession(null);
    renderNav();
    return ctx.me;
  },
  signOut() {
    setSession(null);
    ctx.me = null;
    renderNav();
    ctx.go('#/');
  },
};

// ---------- theme ----------
function toggleTheme() {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  localStorage.setItem('wr-theme', t);
  renderNav();
  if (current?.hasMap) route();
}

// ---------- nav ----------
const ROLE_NAME = { volunteer: 'Volunteer', donor: 'Donor', shelter: 'Shelter staff' };
function renderNav() {
  const me = ctx.me;
  const dark = document.documentElement.dataset.theme === 'dark';
  const page = location.hash.split('/')[1] || '';
  const initials = (me?.name || me?.email || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  $('#nav').innerHTML = `
    <a class="brand" href="#/"><span class="mark">${icon('heart', 'sm')}</span>WarmRoute</a>
    <nav class="nav-links">
      <a href="#/" class="${page === '' ? 'on' : ''}">Live map</a>
      ${me?.profile?.onboarded ? `<a href="#/app" class="${page === 'app' ? 'on' : ''}">Dashboard</a>` : ''}
      <a href="#/call" class="${page === 'call' ? 'on' : ''}">Garam Call</a>
      ${me?.isAdmin ? `<a href="#/admin" class="${page === 'admin' ? 'on' : ''}">Admin</a>` : ''}
    </nav>
    <div class="nav-right">
      <button class="icon-btn" id="theme" title="Switch to ${dark ? 'light' : 'dark'} mode" aria-label="Toggle theme">${icon(dark ? 'sun' : 'moon')}</button>
      ${me ? `
        <div class="menu" id="menu">
          <button class="avatar" aria-label="Account menu">${esc(initials)}</button>
          <div class="menu-pop">
            <div style="padding:8px 10px 6px"><div style="font-weight:620">${esc(me.name || '')}</div><div class="tiny muted">${esc(me.email)}${me.profile ? ` · ${ROLE_NAME[me.profile.role]}` : ''}</div></div>
            <div class="divider" style="margin:4px 0"></div>
            ${me.profile?.onboarded ? `<a href="#/app">${icon('home', 'sm')} Dashboard</a><a href="#/profile">${icon('settings', 'sm')} Profile</a>` : `<a href="#/onboard">${icon('user', 'sm')} Finish sign-up</a>`}
            ${me.isAdmin ? `<a href="#/admin">${icon('shield', 'sm')} Admin</a>` : ''}
            <a href="#/call">${icon('phone', 'sm')} Garam Call</a>
            <button id="signout">${icon('logout', 'sm')} Sign out</button>
          </div>
        </div>` : `<a class="btn secondary sm" href="#/signin">Sign in</a><a class="btn sm" href="#/signup">Join</a>`}
    </div>`;
  $('#theme').onclick = toggleTheme;
  const menu = $('#menu');
  if (menu) {
    menu.querySelector('.avatar').onclick = (e) => { e.stopPropagation(); menu.classList.toggle('open'); };
    $('#signout').onclick = () => ctx.signOut();
  }
}
document.addEventListener('click', () => $('#menu')?.classList.remove('open'));

// ---------- router ----------
let current = null;
let timer = null;
async function route() {
  clearInterval(timer);
  current?.leave?.();
  const [path, query = ''] = location.hash.split('?');
  const [, page = '', sub = ''] = path.split('/');
  const params = new URLSearchParams(query);
  const main = $('#main');
  window.scrollTo(0, 0);
  const me = ctx.me;
  const needAuth = ['onboard', 'app', 'profile', 'admin'].includes(page);
  if (needAuth && !getSession()) return ctx.go(`#/signin`);
  if (['app', 'profile'].includes(page) && me && !me.profile?.onboarded) return ctx.go('#/onboard');
  if (page === 'onboard' && me?.profile?.onboarded) return ctx.go('#/app');
  if (['signin', 'signup', 'forgot'].includes(page) && me) return ctx.go(me.profile?.onboarded ? '#/app' : '#/onboard');

  const pages = {
    '': landing, call, signin: authPage, signup: authPage, forgot: authPage, onboard, profile, admin,
    app: me?.profile ? { volunteer, donor, shelter }[me.profile.role] : landing,
  };
  current = pages[page] || landing;
  main.innerHTML = '<div class="skeleton"></div>';
  try {
    await current.render(main, ctx, { page, sub, params });
  } catch (e) {
    console.error(e);
    main.innerHTML = `<div class="card empty">${icon('alert')}<p>${esc(e.message || 'Something went wrong')}</p><button class="btn secondary sm" onclick="location.reload()" style="margin-top:12px">Reload</button></div>`;
  }
  renderNav();
  if (current.poll) timer = setInterval(() => document.visibilityState === 'visible' && current.poll(ctx), current.pollMs || 8000);
}

onSessionChange(() => renderNav());
window.addEventListener('hashchange', route);
ctx.config = await api('GET', '/api/config').catch(() => ({ demo: false, demoAccounts: [] }));
await ctx.loadMe();
route();
