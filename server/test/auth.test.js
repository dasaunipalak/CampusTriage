const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../src/app');
const { openDatabase } = require('../src/database');
const { hashPassword } = require('../src/auth/routes');
const PASSWORD = 'test-admin-password';
const HASH = hashPassword(PASSWORD);
async function setup(t, options = {}) {
  const db = openDatabase(':memory:');
  let time = Date.parse('2026-11-29T12:00:00Z');
  const analyzer = async description => ({ category: 'general', summary: description, possibleSafetyRisk: false, riskEvidence: null, needsReview: false, severity: 5, urgency: 5, impact: 5, priorityReason: 'Routine assessment.' });
  const server = createApp({ db, analyzer, now: () => new Date(time), adminUsername: 'admin', adminPasswordHash: HASH, ...options }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(route, method = 'GET', body, cookie = '', headers = {}) {
    const response = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0], setCookie: response.headers.get('set-cookie'), headers: response.headers };
  }
  const login = () => request('/api/auth/admin/login', 'POST', { username: 'admin', password: PASSWORD });
  return { db, request, login, advance: ms => { time += ms; } };
}
test('anonymous complaint submission preserves category and ignores forged analysis and scoring', async t => {
  const { db, request, login } = await setup(t);
  const created = await request('/complaints', 'POST', { category: 'plumbing', description: 'Broken tap', location: 'Hall', severity: 10, status: 'resolved', studentId: 999 });
  assert.equal(created.status, 201); assert.equal(created.body.submittedCategory, 'plumbing');
  assert.equal(created.body.severity, 5); assert.equal(created.body.status, 'pending');
  assert.equal((await request('/complaints')).status, 401);
  const admin = await login();
  assert.equal((await request('/complaints', 'GET', undefined, admin.cookie)).body[0].id, created.body.id);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='students'").get(), undefined);
});
test('anonymous, forged and former student cookies cannot read or resolve complaints', async t => {
  const { request } = await setup(t);
  await request('/complaints', 'POST', { description: 'Broken fan', location: 'Hall' });
  for (const cookie of ['', 'campustriage_admin=forged', 'campustriage_session=old-student-cookie']) {
    assert.equal((await request('/complaints', 'GET', undefined, cookie)).status, 401);
    assert.equal((await request('/api/admin/dashboard', 'GET', undefined, cookie)).status, 401);
    assert.equal((await request('/complaints/1/resolve', 'PATCH', {}, cookie)).status, 401);
    assert.equal((await request('/api/auth/admin/me', 'GET', undefined, cookie)).status, 401);
  }
});
test('admin session is opaque, HttpOnly, expires and is revoked server-side on logout', async t => {
  const { db, request, login, advance } = await setup(t);
  const admin = await login(); assert.equal(admin.status, 200);
  assert.match(admin.setCookie, /HttpOnly/); assert.match(admin.setCookie, /SameSite=Strict/);
  assert.equal((await request('/api/auth/admin/me', 'GET', undefined, admin.cookie)).body.admin.username, 'admin');
  assert.equal(db.prepare('SELECT token_hash FROM admin_sessions').get().token_hash.includes(admin.cookie.split('=')[1]), false);
  const logout = await request('/api/auth/admin/logout', 'POST', {}, admin.cookie);
  assert.match(logout.setCookie, /Max-Age=0/);
  assert.equal((await request('/complaints', 'GET', undefined, admin.cookie)).status, 401);
  const next = await login(); advance(12 * 60 * 60 * 1000);
  assert.equal((await request('/complaints', 'GET', undefined, next.cookie)).status, 401);
});
test('admin credentials are required, invalid logins are limited, and cross-origin mutations are rejected', async t => {
  const { request, login, advance } = await setup(t);
  for (let i = 0; i < 10; i++) assert.equal((await request('/api/auth/admin/login', 'POST', { username: 'admin', password: 'wrong' })).status, 401);
  assert.equal((await login()).status, 429); advance(60001);
  const admin = await login(); assert.equal(admin.status, 200);
  assert.equal((await request('/complaints/1/resolve', 'PATCH', {}, admin.cookie, { Origin: 'https://attacker.invalid' })).status, 403);
  assert.equal((await request('/api/auth/admin/logout', 'POST', {}, admin.cookie, { Origin: 'https://attacker.invalid' })).status, 403);
});
test('admin access fails closed when credentials are missing', async t => {
  const { login, request } = await setup(t, { adminUsername: '', adminPasswordHash: '' });
  assert.equal((await login()).status, 503); assert.equal((await request('/complaints')).status, 401);
});
test('all obsolete student authentication endpoints are absent', async t => {
  const { request } = await setup(t);
  for (const [route, method] of [['login','POST'],['signup','POST'],['me','GET'],['logout','POST'],['request-otp','POST'],['verify-otp','POST']]) {
    assert.equal((await request('/api/auth/student/' + route, method)).status, 404);
  }
});
