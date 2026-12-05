import { createHmac, timingSafeEqual, createHash } from 'node:crypto';

const cookieName = 'ofg.admin';
const sessionLifetimeSeconds = 8 * 60 * 60;
const failedLogins = new Map();

function secret() {
  const value = process.env.SESSION_SECRET;
  return typeof value === 'string' && value.length >= 32 ? value : null;
}

function json(body, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
  });
}

function sign(value, key) {
  return createHmac('sha256', key).update(value).digest('base64url');
}

function signedIn(request) {
  const key = secret();
  if (!key) return false;
  const cookies = request.headers.get('cookie') || '';
  const raw = cookies.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`));
  if (!raw) return false;
  const token = raw.slice(cookieName.length + 1);
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) return false;
  const expected = Buffer.from(sign(payload, key));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return session.admin === true && Number.isFinite(session.exp) && session.exp > Date.now();
  } catch {
    return false;
  }
}

export function requestHasSameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function allowLogin(request) {
  const forwardedFor = request.headers.get('x-forwarded-for') || 'unknown';
  const client = forwardedFor.split(',').at(-1).trim();
  const now = Date.now();
  if (failedLogins.size > 4096) {
    for (const [key, value] of failedLogins) {
      if (now - value.startedAt >= 15 * 60 * 1000) failedLogins.delete(key);
    }
  }
  const previous = failedLogins.get(client);
  if (previous && now - previous.startedAt < 15 * 60 * 1000 && previous.count >= 8) return false;
  if (!previous || now - previous.startedAt >= 15 * 60 * 1000) failedLogins.set(client, { startedAt: now, count: 0 });
  return true;
}

function constantTimeEqual(left, right) {
  const leftHash = createHash('sha256').update(left).digest();
  const rightHash = createHash('sha256').update(right).digest();
  return timingSafeEqual(leftHash, rightHash);
}

export function getAdminSession(request) {
  return signedIn(request);
}

export function adminJson(body, status = 200, headers = {}) {
  return json(body, status, headers);
}

export async function adminLogin(request) {
  if (!requestHasSameOrigin(request)) return json({ error: 'Request origin was not accepted.' }, 403);
  if (!allowLogin(request)) return json({ error: 'Too many sign-in attempts. Try again later.' }, 429);

  const key = secret();
  const expectedUser = process.env.ADMIN_USERNAME;
  const expectedPassword = process.env.ADMIN_PASSWORD;
  if (!key || !expectedUser || !expectedPassword) {
    return json({ error: 'Admin sign-in is not configured.' }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Sign-in details were not accepted.' }, 400);
  }
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (username.length > 256 || password.length > 1024) return json({ error: 'Sign-in details were not accepted.' }, 400);
  if (!constantTimeEqual(username, expectedUser) || !constantTimeEqual(password, expectedPassword)) {
    const client = (request.headers.get('x-forwarded-for') || 'unknown').split(',').at(-1).trim();
    const entry = failedLogins.get(client) || { startedAt: Date.now(), count: 0 };
    entry.count += 1;
    failedLogins.set(client, entry);
    return json({ error: 'Username or password was not accepted.' }, 401);
  }
  const client = (request.headers.get('x-forwarded-for') || 'unknown').split(',').at(-1).trim();
  failedLogins.delete(client);

  const payload = Buffer.from(JSON.stringify({ admin: true, exp: Date.now() + sessionLifetimeSeconds * 1000 })).toString('base64url');
  const token = `${payload}.${sign(payload, key)}`;
  return json({ authenticated: true }, 200, {
    'Set-Cookie': `${cookieName}=${token}; Path=/; Max-Age=${sessionLifetimeSeconds}; HttpOnly; Secure; SameSite=Strict`,
  });
}

export function adminLogout(request) {
  if (!requestHasSameOrigin(request)) return json({ error: 'Request origin was not accepted.' }, 403);
  return json({ ok: true }, 200, {
    'Set-Cookie': `${cookieName}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`,
  });
}

