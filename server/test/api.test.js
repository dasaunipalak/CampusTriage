const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/app');
const { openDatabase, insertComplaint, toComplaint } = require('../src/database');
const { seed } = require('./fixtures/seed');
const { fixtureAnalyzeComplaint } = require('./fixtures/analyzer');

const { hashPassword } = require('../src/auth/routes');
const adminPasswordHash = hashPassword('api-test-password');
const NOW = '2026-11-23T12:00:00.000Z';
async function setup(t, options = {}) {
  const db = openDatabase(':memory:');
  const server = createApp({ db, analyzer: fixtureAnalyzeComplaint, adminUsername: 'admin', adminPasswordHash, now: () => new Date(NOW), quotaLimits: { perMinute: 100, perDay: 100, perIp: 100 }, ...options }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    db.close();
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${url}/api/auth/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'api-test-password' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  async function request(route = '/complaints', method = 'GET', body) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  return { db, request, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

test('POST preserves originals, persists UTC time, pending status, successful safe analysis and defaults', async t => {
  const { db, request } = await setup(t);
  const input = { description: '  Projector is broken.  ', location: ' Room 102 ' };
  const response = await request('/complaints', 'POST', input);
  assert.equal(response.status, 201);
  assert.equal(response.body.description, input.description);
  assert.equal(response.body.location, input.location);
  assert.equal(response.body.createdAt, NOW);
  assert.equal(response.body.status, 'pending');
  assert.equal(response.body.analysisStatus, 'succeeded');
  assert.equal(response.body.analysis.possibleSafetyRisk, false);
  assert.equal(response.body.analysisError, null);
  assert.equal(response.body.reviewStatus, 'not_required');
  assert.equal(response.body.ranking.provisional, false);
  assert.deepEqual(response.body.ranking.factors, { severity: 5, urgency: 5, impact: 5, waiting: 0 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM complaints').get().n, 1);
  const listed = await request();
  assert.deepEqual(listed.body, [response.body]);
});

test('POST validates both fields and never invokes analyzer for invalid input', async t => {
  let called = false;
  const { db, request } = await setup(t, { analyzer: async () => { called = true; } });
  for (const input of [null, {}, [], { description: 'x' }, { description: ' ', location: 'x' },
    { description: 'x', location: 123 }, { description: 'x', location: '\t' },
    { description: 'x'.repeat(5001), location: 'x' }, { description: 'x', location: 'x'.repeat(201) }, { description: 'x', location: 'x', category: 'invalid' }, { description: 'x', location: 'x', category: null }]) {
    assert.equal((await request('/complaints', 'POST', input)).status, 400);
  }
  assert.equal(called, false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM complaints').get().n, 0);
});

test('thrown analysis saves original complaint with unknown risk and manual review', async t => {
  const { request } = await setup(t, { analyzer: async () => { throw new Error('Provider down'); } });
  const response = await request('/complaints', 'POST', { description: 'Potential problem', location: 'Library' });
  assert.equal(response.status, 201);
  assert.equal(response.body.analysis, null);
  assert.equal(response.body.analysisStatus, 'failed');
  assert.equal(response.body.needsReview, true);
  assert.equal(response.body.reviewStatus, 'required');
  assert.match(response.body.analysisError, /manual review/);
  assert.equal((await request()).body[0].description, 'Potential problem');
});

test('invalid analyzer output is distinguishable from successful no-risk analysis', async t => {
  const valid = { category: 'general', summary: 'Broken chair', possibleSafetyRisk: false,
    riskEvidence: null, needsReview: false, severity: 5, urgency: 5, impact: 5, priorityReason: 'Routine repair.' };
  let result;
  const { request } = await setup(t, { analyzer: async () => result });
  for (result of [null, {}, { ...valid, possibleSafetyRisk: 'false' },
    { ...valid, summary: '' }, { ...valid, category: '' }, { ...valid, needsReview: null },
    { ...valid, riskEvidence: undefined }, { ...valid, possibleSafetyRisk: true }]) {
    const response = await request('/complaints', 'POST', { description: 'Broken chair', location: 'Hall' });
    assert.equal(response.status, 201);
    assert.equal(response.body.analysisStatus, 'failed');
    assert.equal(response.body.analysis, null);
    assert.equal(response.body.reviewStatus, 'required');
  }
  result = valid;
  const response = await request('/complaints', 'POST', { description: 'Broken chair', location: 'Hall' });
  assert.equal(response.body.analysisStatus, 'succeeded');
  assert.equal(response.body.analysis.possibleSafetyRisk, false);
  assert.equal(response.body.reviewStatus, 'not_required');
});

test('hazard requires admin review even if analyzer needsReview is false', async t => {
  const { request } = await setup(t, { analyzer: async () => ({ category: 'electrical',
    summary: 'Wet socket', possibleSafetyRisk: true, riskEvidence: 'water in socket', needsReview: false, severity: 8, urgency: 9, impact: 6, priorityReason: 'Potential electrical risk.' }) });
  const response = await request('/complaints', 'POST', { description: 'water in socket', location: 'Hall' });
  assert.equal(response.body.reviewStatus, 'required');
  assert.equal(response.body.ranking.tier, 'safety');
});

test('demo fixture ranks hazard, overdue and routine; seed refuses existing data', async t => {
  const { db, request } = await setup(t);
  await seed(db, NOW);
  const response = await request();
  assert.deepEqual(response.body.map(c => c.id), [3, 2, 1]);
  assert.deepEqual(response.body.map(c => c.ranking.tier), ['safety', 'overdue', 'routine']);
  assert.equal(response.body[0].analysis.riskEvidence, 'socket mein paani ja raha hai');
  assert.equal(response.body[1].ranking.elapsedHours, 48);
  assert.equal(response.body[2].ranking.scoringSource, 'demo-fixture');
  assert.equal(response.body[2].ranking.provisional, false);
  assert.ok(Math.abs(response.body[2].ranking.score - 4.1) < 1e-12);
  await assert.rejects(seed(db, NOW), /empty database/);
  assert.equal((await request()).body.length, 3);
});

test('resolve persists status, removes complaint from pending queue and is idempotent', async t => {
  const { db, request } = await setup(t);
  const created = await request('/complaints', 'POST', { description: 'sparking socket', location: 'Hall' });
  const route = `/complaints/${created.body.id}/resolve`;
  const resolved = await request(route, 'PATCH');
  assert.equal(resolved.status, 200);
  assert.equal(resolved.body.status, 'resolved');
  assert.equal(resolved.body.resolvedAt, NOW);
  assert.equal(db.prepare('SELECT status FROM complaints WHERE id = ?').get(created.body.id).status, 'resolved');
  assert.deepEqual((await request()).body, []);
  assert.deepEqual((await request(route, 'PATCH')).body, resolved.body);
  for (const id of ['99999', 'abc', '1.5', '0', '9007199254740992']) {
    assert.equal((await request(`/complaints/${id}/resolve`, 'PATCH')).status, 404);
  }
});

test('SQLite persists original and analysis across database reopen', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'campustriage-persistence-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'complaints.sqlite');
  const first = openDatabase(filename);
  await seed(first, NOW);
  first.close();
  const second = openDatabase(filename);
  try {
    const row = second.prepare('SELECT * FROM complaints WHERE id = 3').get();
    assert.equal(row.description, 'socket mein paani ja raha hai');
    assert.equal(JSON.parse(row.analysis).possibleSafetyRisk, true);
    assert.equal(row.analysis_status, 'succeeded');
  } finally { second.close(); }
});

test('invalid JSON and oversized bodies return JSON errors without saving', async t => {
  const { db, baseUrl } = await setup(t);
  for (const [body, status] of [['{', 400], [JSON.stringify({ description: 'x'.repeat(40000), location: 'Hall' }), 413]]) {
    const response = await fetch(`${baseUrl}/complaints`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal(response.status, status);
    assert.equal(typeof (await response.json()).error, 'string');
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM complaints').get().n, 0);
});

test('ungrounded evidence triggers manual review even for injected analyzers', async t => {
  const { request } = await setup(t, { analyzer: async () => ({ category: 'electrical', summary: 'Water in socket',
    possibleSafetyRisk: true, riskEvidence: 'invented phrase', needsReview: true }) });
  const response = await request('/complaints', 'POST', { description: 'water in socket', location: 'Hall' });
  assert.equal(response.status, 201);
  assert.equal(response.body.analysisStatus, 'failed');
  assert.equal(response.body.analysis, null);
  assert.equal(response.body.reviewStatus, 'required');
});

test('migration preserves old database records and labels historical analysis without changing records', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'campustriage-migration-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'legacy.sqlite');
  const first = openDatabase(filename);
  insertComplaint(first, { description: 'Broken chair', location: 'Hall', analysis: await fixtureAnalyzeComplaint('Broken chair'),
    analysisStatus: 'succeeded', createdAt: NOW, severity: 5, urgency: 5, impact: 5, scoringSource: 'provisional-defaults' });
  first.exec('ALTER TABLE complaints DROP COLUMN analysis_mode');
  first.close();
  const second = openDatabase(filename);
  try {
    const complaint = toComplaint(second.prepare('SELECT * FROM complaints').get());
    assert.equal(complaint.description, 'Broken chair');
    assert.equal(complaint.analysisMode, 'historical');
    assert.equal(complaint.analysisStatus, 'succeeded');
  } finally { second.close(); }
});

test('migration retains all historical complaint and student data and new reports have no student identity', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'campustriage-student-removal-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'history.sqlite');
  const first = openDatabase(filename);
  first.exec(`CREATE TABLE students (id INTEGER PRIMARY KEY, email TEXT);
    INSERT INTO students VALUES (1, 'historical@iiitl.ac.in');
    CREATE TABLE otp_codes (email TEXT, code_hash TEXT);
    INSERT INTO otp_codes VALUES ('historical@iiitl.ac.in', 'historical-hash');
    ALTER TABLE complaints ADD COLUMN student_id INTEGER REFERENCES students(id);`);
  await seed(first, NOW);
  first.exec('UPDATE complaints SET student_id = 1; ALTER TABLE complaints DROP COLUMN submitted_category');
  const before = first.prepare('SELECT * FROM complaints ORDER BY id').all().map(row => ({ ...row }));
  first.close();
  const second = openDatabase(filename);
  try {
    const after = second.prepare('SELECT * FROM complaints ORDER BY id').all();
    assert.deepEqual(after.map(({ submitted_category, ...row }) => row), before);
    assert.equal(second.prepare('SELECT COUNT(*) AS n FROM students').get().n, 1);
    assert.equal(second.prepare('SELECT COUNT(*) AS n FROM otp_codes').get().n, 1);
    const fresh = insertComplaint(second, { description: 'New report', location: 'Hall', analysis: null,
      analysisStatus: 'failed', createdAt: NOW, severity: 5, urgency: 5, impact: 5, scoringSource: 'provisional-defaults' });
    assert.equal(second.prepare('SELECT student_id FROM complaints WHERE id = ?').get(fresh.id).student_id, null);
    assert.equal(fresh.submittedCategory, 'general');
  } finally { second.close(); }
});

test('dashboard starts empty and derives counts and priority distribution from database rows', async t => {
  let clock = new Date(NOW);
  let analyzed = [];
  const { db, request } = await setup(t, { now: () => clock, analyzer: async description => {
    analyzed.push(description); return fixtureAnalyzeComplaint(description);
  } });
  const snapshot = async () => (await request('/api/admin/dashboard')).body;
  assert.deepEqual(await snapshot(), { complaints: [], statistics: { total: 0, pending: 0, resolved: 0, priorityDistribution: { 'manual-review': 0, safety: 0, overdue: 0, routine: 0 } } });
  const routine = await request('/complaints', 'POST', { category: 'general', description: 'Broken chair', location: 'Hall' });
  const hazard = await request('/complaints', 'POST', { category: 'electrical', description: 'socket mein paani ja raha hai', location: 'Hostel' });
  assert.deepEqual(analyzed, ['Broken chair', 'socket mein paani ja raha hai']);
  assert.deepEqual((await snapshot()).statistics, { total: 2, pending: 2, resolved: 0, priorityDistribution: { 'manual-review': 0, safety: 1, overdue: 0, routine: 1 } });
  db.prepare('UPDATE complaints SET created_at = ?').run(new Date(Date.parse(NOW) - 48 * 3600000).toISOString());
  assert.deepEqual((await snapshot()).statistics.priorityDistribution, { 'manual-review': 0, safety: 1, overdue: 1, routine: 0 });
  await request(`/complaints/${hazard.body.id}/resolve`, 'PATCH');
  assert.deepEqual((await snapshot()).statistics, { total: 2, pending: 1, resolved: 1, priorityDistribution: { 'manual-review': 0, safety: 0, overdue: 1, routine: 0 } });
  await request(`/complaints/${routine.body.id}/resolve`, 'PATCH');
  assert.deepEqual((await snapshot()).statistics, { total: 2, pending: 0, resolved: 2, priorityDistribution: { 'manual-review': 0, safety: 0, overdue: 0, routine: 0 } });
  assert.deepEqual((await snapshot()).complaints, []);
});

test('test fixture helper refuses databases outside isolated temporary storage', async () => {
  const db = { prepare() { return { all() { return [{ name: 'main', file: __filename }]; } }; } };
  await assert.rejects(seed(db, NOW), /isolated temporary test database/);
});
