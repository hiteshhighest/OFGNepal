const crypto = require('node:crypto');
const nodemailer = require('nodemailer');
const { neon } = require('@neondatabase/serverless');
const { put } = require('@vercel/blob');

const sessionLifetime = 24 * 60 * 60;
const attempts = new Map();
let schemaPromise;
let bootstrapPromise;

function json(res, status, data, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  res.end(JSON.stringify(data));
}

function str(value, max = 2000) { return String(value || '').trim().slice(0, max); }
function need(value, label) { if (!value) throw new Error(label + ' is required'); return value; }
function validDate(value) { return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)); }
function hash(password) { const salt = crypto.randomBytes(16).toString('hex'); return salt + ':' + crypto.scryptSync(password, salt, 64).toString('hex'); }
function verify(password, stored) { try { const [salt, key] = stored.split(':'); return crypto.timingSafeEqual(Buffer.from(key, 'hex'), crypto.scryptSync(password, salt, 64)); } catch { return false; } }
function sessionSecret() { const value = process.env.SESSION_SECRET; if (!value || value.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters'); return value; }
function sign(payload) { return crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url'); }
function cookieHeader(user, version) {
  const payload = Buffer.from(JSON.stringify({ id: user.id, version, exp: Date.now() + sessionLifetime * 1000 })).toString('base64url');
  const token = payload + '.' + sign(payload);
  return 'ofg_session=' + token + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + sessionLifetime + '; Secure';
}
function clearCookie() { return 'ofg_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Secure'; }
function clientKey(req) { return String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',').pop().trim(); }
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin || !req.headers.host) return false;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}
async function readBody(req, maxBytes = 1000000) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > maxBytes) throw new Error('Request is too large'); }
  return JSON.parse(raw || '{}');
}
function getSql() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_URL_NON_POOLING;
  if (!url) throw new Error('DATABASE_URL is not configured');
  return neon(url);
}

async function ensureSchema(sql) {
  if (!schemaPromise) {
    schemaPromise = sql.transaction([
      sql`CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
      sql`CREATE TABLE IF NOT EXISTS users (id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL, session_version INTEGER NOT NULL DEFAULT 0)`,
      sql`CREATE TABLE IF NOT EXISTS entries (id SERIAL PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', image TEXT NOT NULL DEFAULT '', date TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '')`,
      sql`CREATE TABLE IF NOT EXISTS hours (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL, amount DOUBLE PRECISION NOT NULL, note TEXT NOT NULL)`,
      sql`CREATE TABLE IF NOT EXISTS attendance (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), event_id INTEGER NOT NULL REFERENCES entries(id), status TEXT NOT NULL, UNIQUE(user_id, event_id))`,
      sql`CREATE TABLE IF NOT EXISTS messages (id SERIAL PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, body TEXT NOT NULL, created TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0)`,
      sql`CREATE INDEX IF NOT EXISTS hours_user_date_idx ON hours(user_id, date DESC)`,
      sql`CREATE INDEX IF NOT EXISTS attendance_user_idx ON attendance(user_id)`,
      sql`CREATE INDEX IF NOT EXISTS messages_email_idx ON messages(email)`,
    ]).catch(error => { schemaPromise = null; throw error; });
  }
  await schemaPromise;
  if (!bootstrapPromise) {
    bootstrapPromise = (async () => {
      const seeded = await sql`INSERT INTO app_settings(key,value) VALUES ('seeded','1') ON CONFLICT(key) DO NOTHING RETURNING key`;
      if (seeded.length) {
        await sql.transaction([
          sql`INSERT INTO entries(kind,title,body,image,category) VALUES ('program','Origami in the classroom','A hands-on workshop at Shree Mahendra Saraswoti Basic School, where students explored the joy of making something by hand.','https://images.unsplash.com/photo-1509062522246-3755977927d7?auto=format&fit=crop&w=1100&q=85','School workshop')`,
          sql`INSERT INTO entries(kind,title,body,image,category) VALUES ('program','Making together at Artbeat','A collaborative origami session with Artbeat Nepal, creating space for young learners to explore patience, focus and imagination.','https://images.unsplash.com/photo-1513364776144-60967b0f800f?auto=format&fit=crop&w=1100&q=85','Community collaboration')`,
          sql`INSERT INTO entries(kind,title,body,image,category) VALUES ('program','Seven months of small moments','A look back at workshops, community events and volunteer stories from the chapter’s first seven months.','https://images.unsplash.com/photo-1529390079861-591de354faf5?auto=format&fit=crop&w=1100&q=85','Chapter reflection')`,
          sql`INSERT INTO entries(kind,title,body,image) VALUES ('gallery','Learning side by side','A workshop is better when everyone joins in.','https://images.unsplash.com/photo-1509062522246-3755977927d7?auto=format&fit=crop&w=1000&q=85')`,
          sql`INSERT INTO entries(kind,title,body,image) VALUES ('gallery','Creativity in community','Making room for curiosity and play.','https://images.unsplash.com/photo-1529390079861-591de354faf5?auto=format&fit=crop&w=1000&q=85')`,
          sql`INSERT INTO entries(kind,title,body,image) VALUES ('gallery','A new fold takes shape','Hands-on learning, one fold at a time.','https://images.unsplash.com/photo-1513364776144-60967b0f800f?auto=format&fit=crop&w=1000&q=85')`,
          sql`INSERT INTO entries(kind,title,body,image,category) VALUES ('team','OFG Nepal volunteers','A youth-led team making space for creativity, connection and community service.','https://images.unsplash.com/photo-1529156069898-49953e39b3ac?auto=format&fit=crop&w=900&q=85','Chapter team')`,
        ]);
      }
      const email = str(process.env.ADMIN_EMAIL, 254).toLowerCase();
      const password = str(process.env.ADMIN_PASSWORD, 256);
      if (email && password) {
        const admins = await sql`SELECT id FROM users WHERE role='admin' LIMIT 1`;
        if (!admins.length) await sql`INSERT INTO users(name,email,password,role) VALUES ('Administrator',${email},${hash(password)},'admin') ON CONFLICT(email) DO NOTHING`;
      }
    })().catch(error => { bootstrapPromise = null; throw error; });
  }
  await bootstrapPromise;
}

async function currentUser(req, sql) {
  const raw = String(req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith('ofg_session='));
  if (!raw) return null;
  try {
    const token = raw.slice('ofg_session='.length), [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined) return null;
    const expected = Buffer.from(sign(payload)), actual = Buffer.from(signature);
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!Number.isInteger(session.id) || !Number.isInteger(session.version) || session.exp < Date.now()) return null;
    const rows = await sql`SELECT id,name,email,role,session_version FROM users WHERE id=${session.id}`;
    const user = rows[0];
    return user && user.session_version === session.version ? user : null;
  } catch { return null; }
}

async function sendMail(message) {
  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD || !process.env.CONTACT_EMAIL) return;
  const transport = nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD } });
  await transport.sendMail({ from: process.env.GMAIL_USER, to: process.env.CONTACT_EMAIL, replyTo: message.email, subject: 'OFG Nepal: ' + message.type, text: message.name + ' <' + message.email + '>\n\n' + message.body });
}
const defaultTemplates = { accepted: 'Hello {{name}},\n\nWe are happy to let you know that your volunteer application has been accepted. We look forward to having you with us.\n\nBest,\nOrigami For Good Nepal', rejected: 'Hello {{name}},\n\nThank you for applying to volunteer with us. We are unable to offer you a place at this time. We appreciate your interest and wish you the best.\n\nBest,\nOrigami For Good Nepal' };
function applicationVars(message) {
  const vars = { name: message.name, email: message.email };
  const labels = { age: /^Age$/i, phone: /^Phone number$/i, location: /^Where are you from\?$/i, instagram: /^Instagram Link$/i, grade: /^What grade are you in currently\?/i, activities: /^What activities are you interested/i, experience: /^Do you have any previous volunteering/i, skills: /^Any skills or hobbies/i, origami_skill: /^On a scale of 1 to 10/i, hours: /^How many hours per month/i };
  for (const block of message.body.split(/\n\n/)) { const i = block.indexOf('\n'); if (i < 0) continue; const label = block.slice(0, i).trim(), value = block.slice(i + 1).trim(); for (const [key, re] of Object.entries(labels)) if (re.test(label)) vars[key] = value || 'Not provided'; }
  return vars;
}

async function handle(req, res) {
  const requestUrl = new URL(req.url, 'https://vercel.invalid');
  const path = String(req.query?.path || requestUrl.searchParams.get('path') || requestUrl.pathname.replace(/^\/api\/?/, '')).replace(/^\/+|\/+$/g, '');
  const method = req.method || 'GET';
  if (method !== 'GET' && !sameOrigin(req)) return json(res, 403, { error: 'Request origin was not accepted.' });
  const sql = getSql();
  await ensureSchema(sql);
  const user = await currentUser(req, sql);

  if (path === 'public' && method === 'GET') return json(res, 200, { entries: await sql`SELECT * FROM entries ORDER BY id DESC` }, { 'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60' });
  if (path === 'me' && method === 'GET') return json(res, 200, { user: user ? { id: user.id, name: user.name, email: user.email, role: user.role } : null });
  if (path === 'login' && method === 'POST') {
    const key = clientKey(req), now = Date.now(), attempt = attempts.get(key) || { count: 0, until: now + 600000 };
    if (attempt.until < now) { attempt.count = 0; attempt.until = now + 600000; }
    if (attempt.count >= 30) return json(res, 429, { error: 'Try again later.' });
    attempt.count += 1; attempts.set(key, attempt);
    const body = await readBody(req), email = str(body.email, 254).toLowerCase(), password = str(body.password, 256);
    const rows = await sql`SELECT id,name,email,password,role,session_version FROM users WHERE email=${email}`;
    const account = rows[0];
    if (!account || !verify(password, account.password)) return json(res, 401, { error: 'Incorrect email or password.' });
    attempts.delete(key);
    return json(res, 200, { user: { id: account.id, name: account.name, email: account.email, role: account.role } }, { 'Set-Cookie': cookieHeader(account, account.session_version) });
  }
  if (path === 'logout' && method === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': clearCookie() });
  if (path === 'message' && method === 'POST') {
    const body = await readBody(req), message = { type: body.type === 'involved' ? 'Volunteer application' : 'Contact', name: need(str(body.name, 100), 'Name'), email: need(str(body.email, 254), 'Email'), body: need(str(body.body, 10000), 'Message') };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(message.email)) return json(res, 400, { error: 'Valid email required.' });
    await sql`INSERT INTO messages(type,name,email,body,created) VALUES (${message.type},${message.name},${message.email},${message.body},${new Date().toISOString()})`;
    try { await sendMail(message); } catch (error) { console.error('Email delivery failed:', error.message); }
    return json(res, 200, { ok: true });
  }
  if (path === 'password' && method === 'POST') {
    if (!user) return json(res, 401, { error: 'Please sign in.' });
    const body = await readBody(req), newPassword = str(body.password, 256), rows = await sql`SELECT password FROM users WHERE id=${user.id}`;
    if (!rows[0] || !verify(str(body.current_password, 256), rows[0].password)) return json(res, 400, { error: 'Current password is incorrect.' });
    if (newPassword.length < 8) return json(res, 400, { error: 'New password must be at least 8 characters.' });
    const changed = await sql`UPDATE users SET password=${hash(newPassword)},session_version=session_version+1 WHERE id=${user.id} RETURNING session_version`;
    return json(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(user, changed[0].session_version) });
  }
  if (!user) return json(res, 401, { error: 'Please sign in.' });
  if (path === 'portal' && method === 'GET') {
    const [hours, events] = await sql.transaction([
      sql`SELECT * FROM hours WHERE user_id=${user.id} ORDER BY date DESC,id DESC`,
      sql`SELECT e.*,a.status FROM entries e LEFT JOIN attendance a ON a.event_id=e.id AND a.user_id=${user.id} WHERE e.kind='event' ORDER BY e.date`,
    ]);
    return json(res, 200, { hours, events });
  }
  if (user.role !== 'admin') return json(res, 403, { error: 'Administrator access required.' });
  if (path === 'admin' && method === 'GET') {
    const [users, hours, attendance, messages, entries] = await sql.transaction([
      sql`SELECT id,name,email FROM users WHERE role='volunteer' ORDER BY name`,
      sql`SELECT h.*,u.name FROM hours h JOIN users u ON u.id=h.user_id ORDER BY h.date DESC`,
      sql`SELECT a.*,u.name,e.title FROM attendance a JOIN users u ON u.id=a.user_id JOIN entries e ON e.id=a.event_id`,
      sql`SELECT * FROM messages ORDER BY id DESC`,
      sql`SELECT * FROM entries ORDER BY id DESC`,
    ]);
    const setting = await sql`SELECT value FROM app_settings WHERE key='decision_templates'`;
    let templates = defaultTemplates; try { if (setting[0]) templates = JSON.parse(setting[0].value); } catch {}
    return json(res, 200, { users, hours, attendance, messages, entries, templates });
  }
  if (path === 'admin/templates' && method === 'POST') {
    const body = await readBody(req), templates = { accepted: need(str(body.accepted, 10000), 'Accepted message'), rejected: need(str(body.rejected, 10000), 'Rejected message') };
    await sql`INSERT INTO app_settings(key,value) VALUES ('decision_templates',${JSON.stringify(templates)}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    return json(res, 200, { ok: true });
  }
  if (path === 'admin/decision' && method === 'POST') {
    const body = await readBody(req), decision = body.decision;
    if (!['accepted', 'rejected'].includes(decision)) return json(res, 400, { error: 'Choose accepted or rejected.' });
    const rows = await sql`SELECT * FROM messages WHERE id=${Number(body.message_id)} AND type='Volunteer application'`;
    const message = rows[0]; if (!message) return json(res, 404, { error: 'Volunteer application not found.' });
    if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) return json(res, 503, { error: 'Email delivery is not configured on the server.' });
    const setting = await sql`SELECT value FROM app_settings WHERE key='decision_templates'`;
    let templates = defaultTemplates; try { if (setting[0]) templates = JSON.parse(setting[0].value); } catch {}
    const vars = applicationVars(message), draft = templates[decision].replace(/\{\{([a-z_]+)\}\}/gi, (_, key) => vars[key.toLowerCase()] || 'Not provided');
    const text = need(str(body.text, 20000) || draft, 'Message'), subject = need(str(body.subject, 250) || ('OFG Nepal: Volunteer application ' + decision), 'Subject');
    const transport = nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD } });
    await transport.sendMail({ from: process.env.GMAIL_USER, to: message.email, replyTo: process.env.GMAIL_USER, subject, text });
    return json(res, 200, { ok: true });
  }
  if (path === 'admin/reply' && method === 'POST') {
    const body = await readBody(req), rows = await sql`SELECT * FROM messages WHERE id=${Number(body.message_id)} AND type='Contact'`, message = rows[0];
    if (!message) return json(res, 404, { error: 'Contact message not found.' });
    if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) return json(res, 503, { error: 'Email delivery is not configured on the server.' });
    const subject = need(str(body.subject, 250), 'Subject'), text = need(str(body.text, 20000), 'Message');
    const transport = nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD } });
    await transport.sendMail({ from: process.env.GMAIL_USER, to: message.email, replyTo: process.env.GMAIL_USER, subject, text });
    return json(res, 200, { ok: true });
  }
  if (path === 'users' && method === 'POST') {
    const body = await readBody(req), email = need(str(body.email, 254), 'Email').toLowerCase(), password = str(body.password, 256);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) return json(res, 400, { error: 'Enter a valid email and password of at least 8 characters.' });
    await sql`INSERT INTO users(name,email,password,role) VALUES (${need(str(body.name, 100), 'Name')},${email},${hash(password)},'volunteer')`;
    return json(res, 200, { ok: true });
  }
  if (path === 'users/password' && method === 'POST') {
    const body = await readBody(req), id = Number(body.user_id), password = str(body.password, 256);
    if (password.length < 8) return json(res, 400, { error: 'Password must be at least 8 characters.' });
    const rows = await sql`UPDATE users SET password=${hash(password)},session_version=session_version+1 WHERE id=${id} AND role='volunteer' RETURNING id`;
    if (!rows.length) return json(res, 404, { error: 'Volunteer not found.' });
    return json(res, 200, { ok: true });
  }
  if (path === 'hours' && method === 'POST') {
    const body = await readBody(req), amount = Number(body.amount), userId = Number(body.user_id);
    if (!(Number.isFinite(amount) && amount !== 0 && Math.abs(amount) <= 24) || !validDate(str(body.date))) return json(res, 400, { error: 'Enter a valid volunteer, date and hours amount.' });
    const rows = await sql`INSERT INTO hours(user_id,date,amount,note) SELECT id,${body.date},${amount},${need(str(body.note, 500), 'Activity')} FROM users WHERE id=${userId} AND role='volunteer' RETURNING id`;
    if (!rows.length) return json(res, 400, { error: 'Volunteer not found.' });
    return json(res, 200, { ok: true });
  }
  if (path === 'attendance' && method === 'POST') {
    const body = await readBody(req), userId = Number(body.user_id), eventId = Number(body.event_id);
    if (!['attended', 'missed', 'pending'].includes(body.status)) return json(res, 400, { error: 'Choose a valid attendance status.' });
    const rows = await sql`INSERT INTO attendance(user_id,event_id,status) SELECT u.id,e.id,${body.status} FROM users u CROSS JOIN entries e WHERE u.id=${userId} AND u.role='volunteer' AND e.id=${eventId} AND e.kind='event' ON CONFLICT(user_id,event_id) DO UPDATE SET status=EXCLUDED.status RETURNING id`;
    if (!rows.length) return json(res, 400, { error: 'Volunteer or event not found.' });
    return json(res, 200, { ok: true });
  }
  if (path === 'entries' && (method === 'POST' || method === 'PUT')) {
    const body = await readBody(req);
    if (!['program', 'team', 'gallery', 'event'].includes(body.kind)) return json(res, 400, { error: 'Invalid content section.' });
    const title = need(str(body.title, 150), 'Title'), description = str(body.body, 3000), image = str(body.image, 2048), eventDate = body.date ? str(body.date, 10) : '', category = str(body.category, 100);
    if (body.kind === 'event' && !validDate(eventDate)) return json(res, 400, { error: 'A valid event date is required.' });
    if (image && !/^https:\/\//i.test(image) && !/^\/uploads\/[a-zA-Z0-9._-]+$/.test(image)) return json(res, 400, { error: 'Use an HTTPS image URL or uploaded image.' });
    if (method === 'PUT') await sql`UPDATE entries SET kind=${body.kind},title=${title},body=${description},image=${image},date=${eventDate},category=${category} WHERE id=${Number(body.id)}`;
    else await sql`INSERT INTO entries(kind,title,body,image,date,category) VALUES (${body.kind},${title},${description},${image},${eventDate},${category})`;
    return json(res, 200, { ok: true });
  }
  if (path === 'delete' && method === 'POST') {
    const body = await readBody(req), id = Number(body.id);
    if (body.kind === 'entry') await sql.transaction([sql`DELETE FROM attendance WHERE event_id=${id}`, sql`DELETE FROM entries WHERE id=${id}`]);
    else if (body.kind === 'hours') await sql`DELETE FROM hours WHERE id=${id}`;
    else if (body.kind === 'message') await sql`DELETE FROM messages WHERE id=${id}`;
    else if (body.kind === 'volunteer') {
      if (!Number.isSafeInteger(id) || id < 1) return json(res, 400, { error: 'Invalid volunteer.' });
      const rows = await sql`SELECT id FROM users WHERE id=${id} AND role='volunteer'`;
      if (!rows.length) return json(res, 404, { error: 'Volunteer not found.' });
      await sql.transaction([sql`DELETE FROM attendance WHERE user_id=${id}`, sql`DELETE FROM hours WHERE user_id=${id}`, sql`DELETE FROM users WHERE id=${id} AND role='volunteer'`]);
    }
    else return json(res, 400, { error: 'Invalid item.' });
    return json(res, 200, { ok: true });
  }
  if (path === 'upload' && method === 'POST') {
    const body = await readBody(req, 1000000), match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(body.data || '');
    if (!match) return json(res, 400, { error: 'PNG, JPEG or WebP required.' });
    const buffer = Buffer.from(match[2], 'base64');
    if (!buffer.length || buffer.length > 600000) return json(res, 400, { error: 'Image must be under 600 KB.' });
    const extension = match[1] === 'jpeg' ? 'jpg' : match[1];
    const blob = await put('uploads/' + crypto.randomUUID() + '.' + extension, buffer, { access: 'public', contentType: 'image/' + match[1], addRandomSuffix: false });
    return json(res, 200, { url: blob.url });
  }
  return json(res, 404, { error: 'Not found.' });
}

module.exports = async function handler(req, res) {
  try { await handle(req, res); }
  catch (error) {
    console.error('API request failed:', error.message);
    if (!res.headersSent) json(res, 500, { error: error.code === '23505' ? 'Email already exists.' : 'The request could not be completed.' });
    else res.end();
  }
};
