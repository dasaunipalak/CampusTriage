const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('../src/auth/routes');

test('actual server startup never seeds; submitted complaints, admin sessions and resolution survive restart', { timeout: 20000 }, async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'campustriage-runtime-'));
  const adminPasswordHash = hashPassword('runtime-test-password');
  const children = new Set();
  async function stop(child) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; children.delete(child);
  }
  t.after(async () => { for (const child of children) await stop(child); rmSync(directory, { recursive: true, force: true }); });
  async function start() {
    const child = spawn(process.execPath, [path.join(__dirname, '../src/index.js')], {
      env: { ...process.env, DB_PATH: path.join(directory, 'runtime.sqlite'), PORT: '0', 
        GEMINI_API_KEY: '', GEMINI_MODEL: 'gemini-3.5-flash-lite', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD_HASH: adminPasswordHash },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.add(child);
    const base = await new Promise((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error('Server startup timed out')), 5000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error('Server exited before startup: ' + code)); });
      child.stdout.on('data', chunk => { output += chunk; const match = output.match(/http:\/\/localhost:(\d+)/); if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`); } });
    });
    return { child, base };
  }
  let runtime = await start();
  const request = (route, options = {}) => fetch(runtime.base + route, options);
  assert.equal((await request('/api/admin/dashboard')).status, 401);
  const login = await request('/api/auth/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'runtime-test-password' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const dashboard = async () => (await request('/api/admin/dashboard', { headers: { Cookie: cookie } })).json();
  assert.equal((await dashboard()).statistics.total, 0);
  const created = await request('/complaints', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category: 'plumbing', description: 'A leaking tap reported through the form workflow.', location: 'Test room' }) });
  assert.equal(created.status, 201);
  const complaint = await created.json();
  assert.equal(complaint.analysisMode, 'gemini'); assert.equal(complaint.analysisStatus, 'failed');
  const audit = new DatabaseSync(path.join(directory, 'runtime.sqlite'), { readOnly: true });
  assert.equal(audit.prepare('SELECT COUNT(*) AS n FROM ai_rate_limits').get().n, 0, 'Missing Gemini configuration must not spend request budgets');
  audit.close();
  assert.equal(complaint.needsReview, true); assert.equal(complaint.ranking.tier, 'manual-review');
  await stop(runtime.child); runtime = await start();
  const persisted = await dashboard();
  assert.equal(persisted.statistics.total, 1); assert.equal(persisted.statistics.pending, 1);
  assert.equal(persisted.complaints[0].description, complaint.description);
  assert.equal(persisted.complaints[0].submittedCategory, 'plumbing');
  const resolved = await request(`/complaints/${complaint.id}/resolve`, { method: 'PATCH', headers: { Cookie: cookie } });
  assert.equal(resolved.status, 200);
  await stop(runtime.child); runtime = await start();
  assert.deepEqual((await dashboard()).statistics, { total: 1, pending: 0, resolved: 1, priorityDistribution: { 'manual-review': 0, safety: 0, overdue: 0, routine: 0 } });
  assert.deepEqual((await dashboard()).complaints, []);
});
