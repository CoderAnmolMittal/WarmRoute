import { api, setSession } from '../api.js';
import { $, esc, icon, toast, busy } from '../ui.js';

const ROLE_TEXT = { donor: 'to donate warm clothes', volunteer: 'to volunteer', shelter: 'to register your shelter' };

export async function render(main, ctx, { page, params }) {
  const role = params.get('role');
  if (role) sessionStorage.setItem('wr-role', role);
  if (page === 'forgot') return forgot(main, ctx);
  const signup = page === 'signup';
  const demo = ctx.config?.demoAccounts || [];
  main.innerHTML = `
    <div class="auth-wrap">
      <div class="card stack">
        <div>
          <h2>${signup ? 'Create your account' : 'Welcome back'}</h2>
          <p class="muted small" style="margin-top:4px">${signup ? `Free, takes a minute${role && ROLE_TEXT[role] ? ` ${ROLE_TEXT[role]}` : ''}.` : 'Sign in to continue.'}</p>
        </div>
        <div class="tabs"><button class="${signup ? '' : 'on'}" data-go="#/signin">Sign in</button><button class="${signup ? 'on' : ''}" data-go="#/signup">Create account</button></div>
        <form class="form" id="f" novalidate>
          ${signup ? '<label class="field">Full name<input name="name" autocomplete="name" required maxlength="60" /></label>' : ''}
          <label class="field">Email<input name="email" type="email" autocomplete="email" required /></label>
          <label class="field">Password${signup ? '<span class="hint">At least 8 characters, with a number</span>' : ''}
            <input name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" required minlength="8" /></label>
          <button class="btn lg block" type="submit">${signup ? 'Create account' : 'Sign in'}</button>
          ${signup ? '' : '<a class="small" href="#/forgot" style="text-align:center">Forgot password?</a>'}
        </form>
        <div id="confirm" hidden></div>
        ${demo.length && !signup ? `
          <div class="divider"></div>
          <div class="small muted">Try a demo account</div>
          <div class="demo-accounts">${demo.map((d) => `<button class="btn secondary sm" data-demo="${esc(d.email)}" data-pw="${esc(d.password)}">${icon(d.role === 'donor' ? 'package' : d.role === 'volunteer' ? 'bike' : 'building', 'sm')} Demo ${d.role}</button>`).join('')}</div>` : ''}
      </div>
    </div>`;
  main.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => ctx.go(b.dataset.go)));
  const done = async (tokens) => {
    if (tokens.needsConfirmation) return showConfirm(tokens.email);
    setSession(tokens);
    const me = await ctx.loadMe();
    toast(`Welcome${me?.name ? `, ${me.name.split(' ')[0]}` : ''}`, 'ok');
    ctx.go(me?.profile?.onboarded ? '#/app' : '#/onboard');
  };
  let lastPw = '';
  $('#f').onsubmit = (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    lastPw = body.password;
    busy(e.submitter || $('#f button[type=submit]'), async () => done(await api('POST', signup ? '/api/auth/signup' : '/api/auth/signin', body)));
  };
  main.querySelectorAll('[data-demo]').forEach((b) => (b.onclick = () => busy(b, async () => done(await api('POST', '/api/auth/signin', { email: b.dataset.demo, password: b.dataset.pw })))));

  function showConfirm(email) {
    $('#f').hidden = true;
    const box = $('#confirm');
    box.hidden = false;
    box.innerHTML = `<form class="form" id="cf">
      <div class="alert info">${icon('send', 'sm')}<div class="body">We sent a code to <b>${esc(email)}</b>. Enter it to finish.</div></div>
      <label class="field">Code<input name="code" inputmode="numeric" autocomplete="one-time-code" required /></label>
      <button class="btn block" type="submit">Confirm</button></form>`;
    $('#cf').onsubmit = (e) => {
      e.preventDefault();
      busy(e.submitter, async () => done(await api('POST', '/api/auth/confirm', { email, code: new FormData(e.target).get('code'), password: lastPw })));
    };
  }
}

function forgot(main, ctx) {
  main.innerHTML = `
    <div class="auth-wrap"><div class="card stack">
      <div><h2>Reset your password</h2><p class="muted small" style="margin-top:4px">We'll email you a code.</p></div>
      <form class="form" id="f1"><label class="field">Email<input name="email" type="email" required /></label><button class="btn block">Send code</button></form>
      <form class="form" id="f2" hidden>
        <label class="field">Code from the email<input name="code" inputmode="numeric" required /></label>
        <label class="field">New password<input name="password" type="password" minlength="8" required /></label>
        <button class="btn block">Set new password</button>
      </form>
      <a class="small" href="#/signin">Back to sign in</a>
    </div></div>`;
  let email = '';
  $('#f1').onsubmit = (e) => {
    e.preventDefault();
    email = new FormData(e.target).get('email');
    busy(e.submitter, async () => {
      await api('POST', '/api/auth/forgot', { email });
      $('#f1').hidden = true;
      $('#f2').hidden = false;
      toast('Check your email for the code', 'ok');
    });
  };
  $('#f2').onsubmit = (e) => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(e.target));
    busy(e.submitter, async () => {
      setSession(await api('POST', '/api/auth/reset', { email, ...b }));
      await ctx.loadMe();
      ctx.go('#/app');
    });
  };
}
