// Sign-in for everyone. In AWS: Amazon Cognito user pool. Locally (and in tests): a small
// built-in provider with scrypt-hashed passwords and signed tokens, exposing the same API,
// so the web app doesn't care which one it talks to.
import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  CognitoIdentityProviderClient,
  SignUpCommand,
  AdminConfirmSignUpCommand,
  AdminUpdateUserAttributesCommand,
  InitiateAuthCommand,
  ConfirmSignUpCommand,
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
  ForgotPasswordCommand,
  ConfirmForgotPasswordCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { AuthError, ValidationError } from './core.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function checkCredentials({ email, password, name }, { signup = false } = {}) {
  const e = String(email || '').trim().toLowerCase();
  if (!EMAIL.test(e) || e.length > 120) throw new ValidationError('Enter a valid email address');
  const p = String(password || '');
  if (signup) {
    if (p.length < 8 || !/[a-zA-Z]/.test(p) || !/\d/.test(p))
      throw new ValidationError('Use at least 8 characters, with letters and a number');
    const n = String(name || '').trim();
    if (n.length < 2 || n.length > 60) throw new ValidationError('Tell us your name');
    return { email: e, password: p, name: n };
  }
  if (!p) throw new ValidationError('Enter your password');
  return { email: e, password: p };
}

// ---------- Local provider ----------
const b64 = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
export function createLocalAuth(store, { secret = process.env.AUTH_SECRET || randomBytes(32).toString('hex'), clock = () => Date.now() } = {}) {
  const sign = (payload) => {
    const head = b64({ alg: 'HS256', typ: 'JWT' });
    const body = b64(payload);
    const sig = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
    return `${head}.${body}.${sig}`;
  };
  const read = (token, use) => {
    const [head, body, sig] = String(token || '').split('.');
    if (!sig) throw new AuthError();
    const good = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
    if (sig.length !== good.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(good))) throw new AuthError();
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (p.use !== use || p.exp * 1000 < clock()) throw new AuthError('Session expired, please sign in again');
    return p;
  };
  const hash = (password, salt) => scryptSync(password, salt, 32).toString('hex');
  const tokens = (u) => {
    const now = Math.floor(clock() / 1000);
    return {
      idToken: sign({ sub: u.sub, email: u.id, name: u.name, use: 'id', iat: now, exp: now + 12 * 3600 }),
      refreshToken: sign({ sub: u.sub, email: u.id, name: u.name, use: 'refresh', iat: now, exp: now + 30 * 86400 }),
      expiresIn: 12 * 3600,
    };
  };
  async function find(email) {
    try {
      return await store.get('cred', email);
    } catch {
      return null;
    }
  }
  const api = {
    kind: 'local',
    async signUp(input) {
      const { email, password, name } = checkCredentials(input, { signup: true });
      if (await find(email)) throw new ValidationError('An account with this email already exists. Sign in instead.');
      const salt = randomBytes(16).toString('hex');
      const u = { id: email, sub: randomUUID(), name, salt, hash: hash(password, salt) };
      await store.put('cred', u);
      return tokens(u);
    },
    async signIn(input) {
      const { email, password } = checkCredentials(input);
      const u = await find(email);
      const ok = u && timingSafeEqual(Buffer.from(hash(password, u.salt), 'hex'), Buffer.from(u.hash, 'hex'));
      if (!ok) throw new AuthError('Wrong email or password');
      return tokens(u);
    },
    async refresh({ refreshToken }) {
      const p = read(refreshToken, 'refresh');
      return { ...tokens({ sub: p.sub, id: p.email, name: p.name }), refreshToken };
    },
    async verify(token) {
      const p = read(token, 'id');
      return { sub: p.sub, email: p.email, name: p.name };
    },
    async ensureUser({ email, password, name }) {
      const existing = await find(email);
      if (existing) return existing.sub;
      const salt = randomBytes(16).toString('hex');
      const sub = randomUUID();
      await store.put('cred', { id: email, sub, name, salt, hash: hash(password, salt) });
      return sub;
    },
    async forgotPassword() {
      throw new ValidationError('Password reset by email works on the deployed site. Locally, just create a new account.');
    },
  };
  return api;
}

// ---------- Amazon Cognito provider ----------
const FRIENDLY = {
  NotAuthorizedException: 'Wrong email or password',
  UserNotFoundException: 'Wrong email or password',
  UsernameExistsException: 'An account with this email already exists. Sign in instead.',
  UserNotConfirmedException: 'Please confirm your email first. Check your inbox for the code.',
  CodeMismatchException: 'That code is not right. Check the email and try again.',
  ExpiredCodeException: 'That code has expired. Request a new one.',
  LimitExceededException: 'Too many attempts. Wait a few minutes and try again.',
  TooManyRequestsException: 'Too many attempts. Wait a few minutes and try again.',
};
function friendly(e) {
  if (e.name === 'InvalidPasswordException') return new ValidationError('Use at least 8 characters, with letters and a number');
  if (FRIENDLY[e.name]) return e.name.includes('NotAuthorized') || e.name.includes('UserNotFound') ? new AuthError(FRIENDLY[e.name]) : new ValidationError(FRIENDLY[e.name]);
  return e;
}

export function createCognitoAuth({
  userPoolId = process.env.USER_POOL_ID,
  clientId = process.env.USER_POOL_CLIENT_ID,
  autoConfirm = process.env.AUTO_CONFIRM_SIGNUPS === 'true',
  client = new CognitoIdentityProviderClient({}),
} = {}) {
  const verifier = CognitoJwtVerifier.create({ userPoolId, tokenUse: 'id', clientId });
  const send = async (cmd) => {
    try {
      return await client.send(cmd);
    } catch (e) {
      throw friendly(e);
    }
  };
  const login = async (email, password) => {
    const r = await send(new InitiateAuthCommand({ ClientId: clientId, AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email, PASSWORD: password } }));
    const a = r.AuthenticationResult;
    return { idToken: a.IdToken, refreshToken: a.RefreshToken, expiresIn: a.ExpiresIn };
  };
  return {
    kind: 'cognito',
    async signUp(input) {
      const { email, password, name } = checkCredentials(input, { signup: true });
      await send(new SignUpCommand({ ClientId: clientId, Username: email, Password: password, UserAttributes: [{ Name: 'email', Value: email }, { Name: 'name', Value: name }] }));
      if (!autoConfirm) return { needsConfirmation: true, email };
      await send(new AdminConfirmSignUpCommand({ UserPoolId: userPoolId, Username: email }));
      await send(new AdminUpdateUserAttributesCommand({ UserPoolId: userPoolId, Username: email, UserAttributes: [{ Name: 'email_verified', Value: 'true' }] }));
      return login(email, password);
    },
    async confirm({ email, code, password }) {
      await send(new ConfirmSignUpCommand({ ClientId: clientId, Username: String(email).toLowerCase(), ConfirmationCode: String(code || '').trim() }));
      return login(String(email).toLowerCase(), password);
    },
    async signIn(input) {
      const { email, password } = checkCredentials(input);
      return login(email, password);
    },
    async refresh({ refreshToken }) {
      const r = await send(new InitiateAuthCommand({ ClientId: clientId, AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: refreshToken } }));
      return { idToken: r.AuthenticationResult.IdToken, refreshToken, expiresIn: r.AuthenticationResult.ExpiresIn };
    },
    async verify(token) {
      try {
        const p = await verifier.verify(String(token || ''));
        return { sub: p.sub, email: p.email, name: p.name };
      } catch {
        throw new AuthError();
      }
    },
    async ensureUser({ email, password, name }) {
      try {
        await client.send(new AdminCreateUserCommand({
          UserPoolId: userPoolId, Username: email, MessageAction: 'SUPPRESS',
          UserAttributes: [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }, { Name: 'name', Value: name }],
        }));
      } catch (e) {
        if (e.name !== 'UsernameExistsException') throw e;
      }
      await client.send(new AdminSetUserPasswordCommand({ UserPoolId: userPoolId, Username: email, Password: password, Permanent: true }));
      const t = await login(email, password);
      return (await this.verify(t.idToken)).sub;
    },
    async forgotPassword({ email }) {
      await send(new ForgotPasswordCommand({ ClientId: clientId, Username: String(email || '').toLowerCase() }));
      return { sent: true };
    },
    async resetPassword({ email, code, password }) {
      checkCredentials({ email, password, name: 'xx' }, { signup: true });
      await send(new ConfirmForgotPasswordCommand({ ClientId: clientId, Username: String(email).toLowerCase(), ConfirmationCode: String(code || '').trim(), Password: password }));
      return login(String(email).toLowerCase(), password);
    },
  };
}
