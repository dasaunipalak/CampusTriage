const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../src/app');
const { openDatabase } = require('../src/database');
const { hashPassword } = require('../src/auth/routes');
const { AnalysisError } = require('../src/analysis-errors');
const hash = hashPassword('reanalysis-test-password');
const description = 'wifi garden me khula taar hai';
async function setup(t) {
  const db = openDatabase(':memory:');
  const logs = []; let mode = 'quota'; let unblock; let enteredResolve;
  const entered = new Promise(resolve => { enteredResolve = resolve; });
  const analyzer = async input => {
    assert.equal(input, description);
    if (mode === 'quota') throw new AnalysisError('rate_limit', { httpStatus: 429 });
    if (mode === 'waiting') await new Promise(resolve => { unblock = resolve; enteredResolve(); });
    if (mode === 'invalid') return { category: 'electrical', summary: 'Bad evidence', possibleSafetyRisk: true, riskEvidence: 'invented evidence', needsReview: true };
    return { category: 'electrical', summary: 'Potential exposed wire near the garden.', possibleSafetyRisk: true, riskEvidence: 'khula taar', needsReview: true, severity: 8, urgency: 9, impact: 6, priorityReason: 'Potential shock hazard requires review.' };
  };
  analyzer.mode = 'gemini';
  const server = createApp({ db, analyzer, adminUsername: 'admin', adminPasswordHash: hash, logger: { warn: (...args) => logs.push(args) } }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(route, method = 'GET', body, cookie = '', headers = {}) {
    const response = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const login = await request('/api/auth/admin/login', 'POST', { username: 'admin', password: 'reanalysis-test-password' });
  const created = await request('/complaints', 'POST', { description, category: 'electrical', location: 'Near garden' });
  return { db, request, cookie: login.cookie, created, logs, entered, setMode: value => { mode = value; }, release: () => unblock() };
}

test('quota failure is saved with precise safe diagnostics and separate electrical safety fallback', async t => {
  const { created, logs } = await setup(t);
  assert.equal(created.status, 201); const complaint = created.body;
  assert.equal(complaint.analysis, null); assert.equal(complaint.analysisStatus, 'failed'); assert.equal(complaint.analysisMode, 'gemini');
  assert.equal(complaint.fallbackAnalysis.source, 'conservative-fallback'); assert.equal(complaint.fallbackAnalysis.category, 'electrical');
  assert.equal(complaint.ranking.tier, 'safety'); assert.equal(complaint.analysisFailure.code, 'rate_limit');
  assert.equal(logs[0][1].httpStatus, 429);
});

test('only admins can reanalyse, failure remains retryable, and success updates the same row without changing originals', async t => {
  const { db, request, cookie, created, setMode } = await setup(t);
  const route = `/complaints/${created.body.id}/reanalyse`;
  assert.equal((await request(route, 'POST')).status, 401);
  assert.equal((await request(route, 'POST', {}, cookie, { Origin: 'https://attacker.invalid' })).status, 403);
  assert.equal((await request('/complaints/999/reanalyse', 'POST', {}, cookie)).status, 404);
  const before = db.prepare('SELECT * FROM complaints').get();
  const failed = await request(route, 'POST', {}, cookie); assert.equal(failed.body.analysisStatus, 'failed'); assert.equal(failed.body.ranking.tier, 'safety');
  setMode('success');
  const success = await request(route, 'POST', {}, cookie);
  assert.equal(success.status, 200); assert.equal(success.body.analysisStatus, 'succeeded');
  assert.equal(success.body.fallbackAnalysis, null); assert.equal(success.body.analysisFailure, null);
  assert.equal(success.body.analysisMode, 'gemini'); assert.equal(success.body.analysisAttempts, 3); assert.equal(success.body.severity, 8); assert.equal(success.body.scoringSource, 'gemini-analysis');
  const after = db.prepare('SELECT * FROM complaints').get();
  for (const field of ['id','description','location','submitted_category','created_at','status','resolved_at']) assert.equal(after[field], before[field]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM complaints').get().n, 1);
  assert.equal((await request(route, 'POST', {}, cookie)).status, 409);
});

test('invalid retry output never clears safety fallback or stores ungrounded analysis', async t => {
  const { request, cookie, created, setMode } = await setup(t); setMode('invalid');
  const retry = await request(`/complaints/${created.body.id}/reanalyse`, 'POST', {}, cookie);
  assert.equal(retry.body.analysisStatus, 'failed'); assert.equal(retry.body.analysisFailure.code, 'invalid_output');
  assert.equal(retry.body.analysis, null); assert.equal(retry.body.ranking.tier, 'safety');
});

test('duplicate concurrent reanalysis requests do not make a second provider call', async t => {
  const { request, cookie, created, setMode, release, entered } = await setup(t); setMode('waiting');
  const route = `/complaints/${created.body.id}/reanalyse`;
  const pending = request(route, 'POST', {}, cookie);
  // Wait for the request to enter the analyzer without relying on a fixed delay.
  await entered;
  let duplicate;
  try { duplicate = await request(route, 'POST', {}, cookie); }
  finally { release(); }
  assert.equal(duplicate.status, 409); assert.equal((await pending).body.analysisStatus, 'succeeded');
});
