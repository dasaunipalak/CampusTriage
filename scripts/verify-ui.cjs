// End-to-end simulation: real React build + HTTP API + SQLite + explicit mock/stubbed AI.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../server/src/app');
const { openDatabase, insertComplaint } = require('../server/src/database');
const { createAnalyzer } = require('../server/src/analyzer');
const { fixtureAnalyzeComplaint } = require('../server/test/fixtures/analyzer');
const { hashPassword } = require('../server/src/auth/routes');
const adminPasswordHash = hashPassword('browser-test-password');
const { AFTER, BEFORE, fixtures } = require('../server/test/fixtures/scenario');

async function main() {
  if (!fs.existsSync(path.join(__dirname, '../client/dist/index.html'))) throw new Error('Run npm run build first.');
  const shots = path.join(__dirname, '../docs/screenshots');
  fs.mkdirSync(shots, { recursive: true });
  const checks = [];
  const pageErrors = [];
  const servers = [];
  let browser;
  async function serve(options) {
    const db = openDatabase(':memory:');
    const server = createApp({ db, adminUsername: 'admin', adminPasswordHash, ...options }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    servers.push({ server, db });
    return { db, url: `http://127.0.0.1:${server.address().port}` };
  }
  const record = message => { checks.push(message); console.log(`PASS: ${message}`); };
  async function submit(page, description, location) {
    await page.getByRole('link', { name: 'Student report', exact: true }).click();
    await page.getByLabel('Complaint category').selectOption('electrical');
    await page.getByLabel('Describe the issue').fill(description);
    await page.getByLabel('Where is it?').fill(location);
    await page.getByRole('button', { name: 'Submit complaint', exact: true }).click();
    await page.getByText('Complaint submitted successfully.', { exact: true }).waitFor();
  }
  async function signIn(page) {
    await page.getByLabel('Admin username').fill('admin');
    await page.getByLabel('Admin password').fill('browser-test-password');
    await page.getByRole('button', { name: 'Sign in as admin', exact: true }).click();
    await page.getByRole('heading', { name: 'Attention, in order.', exact: true }).waitFor();
  }
  const ids = page => page.locator('.ticket').evaluateAll(nodes => nodes.map(n => Number(n.dataset.testid.replace('ticket-', ''))));
  async function waitOrder(page, expected) {
    await page.waitForFunction(expected => JSON.stringify([...document.querySelectorAll('.ticket')]
      .map(n => Number(n.dataset.testid.replace('ticket-', '')))) === JSON.stringify(expected), expected);
  }
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    page.on('pageerror', error => pageErrors.push(error.message));
    let clock = new Date(AFTER);
    const app = await serve({ analyzer: fixtureAnalyzeComplaint, now: () => clock });
    const emptyPage = await browser.newPage();
    await emptyPage.goto(`${app.url}/#admin`);
    await signIn(emptyPage);
    await emptyPage.getByRole('heading', { name: 'No complaints have been submitted yet.', exact: true }).waitFor();
    for (const name of ['total', 'pending', 'resolved', 'safety', 'overdue']) assert.equal(await emptyPage.getByTestId('stat-' + name).innerText(), '0');
    await emptyPage.close();
    record('An unseeded dashboard shows the exact empty state and five database-derived zero counts.');
    await page.goto(app.url);
    await page.getByRole('heading', { name: 'Report an issue', exact: true }).waitFor();
    assert.equal(await page.locator('.modebar, .prototype, .success').count(), 0);
    assert.match(await page.locator('.form-footnote').innerText(), /Gemini processes your description externally/);
    assert.equal(await page.getByLabel('College email').count(), 0);
    await page.getByLabel('Complaint category').selectOption('infrastructure');
    record('Home opens the complaint form directly without student authentication.');
    await page.getByLabel('Describe the issue').fill('The classroom projector is not working.');
    await page.getByLabel('Where is it?').fill('Fictional Block A, Room 102');
    await page.screenshot({ path: path.join(shots, 'student.png'), fullPage: true });
    await page.getByRole('button', { name: 'Submit complaint', exact: true }).click();
    await page.getByText('Complaint submitted successfully.', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Complaint category').inputValue(), '');
    assert.equal(await page.getByLabel('Describe the issue').inputValue(), '');
    assert.equal(await page.getByLabel('Where is it?').inputValue(), '');
    assert.equal(await page.locator('.toast').textContent(), '✓Complaint submitted successfully.');
    await page.screenshot({ path: path.join(shots, 'submission-toast.png'), fullPage: true });
    await page.getByText('Complaint submitted successfully.', { exact: true }).waitFor({ state: 'hidden', timeout: 4000 });
    record('Success toast has no complaint ID or technical details, clears the form and dismisses after three seconds.');
    assert.equal(app.db.prepare('SELECT submitted_category FROM complaints').get().submitted_category, 'infrastructure');
    record('Anonymous routine submission saves the selected category and displays confirmation.');
    clock = new Date(Date.parse(AFTER) + 1000);
    await submit(page, 'washroom ke socket mein paani ja raha hai', 'Fictional hostel washroom');
    await page.getByRole('link', { name: 'Admin queue', exact: true }).click();
    await page.getByRole('heading', { name: 'Admin login', exact: true }).waitFor();
    assert.equal(await page.locator('.ticket').count(), 0);
    const unauthorized = await page.evaluate(async () => [(await fetch('/complaints')).status, (await fetch('/complaints/1/resolve', {method:'PATCH'})).status, (await fetch('/api/admin/dashboard')).status]);
    assert.deepEqual(unauthorized, [401, 401, 401]);
    record('Admin dashboard is gated and anonymous queue reads and resolutions return HTTP 401.');
    await signIn(page);
    await waitOrder(page, [2, 1]);
    assert.equal(await page.getByTestId('stat-total').innerText(), '2');
    assert.equal(await page.getByTestId('stat-pending').innerText(), '2');
    assert.equal(await page.getByTestId('stat-resolved').innerText(), '0');
    assert.equal(await page.getByTestId('stat-safety').innerText(), '1');
    assert.equal((await page.evaluate(async () => (await (await fetch('/api/admin/dashboard')).json()).statistics.priorityDistribution.routine)), 1);
    record('Dashboard counts and pending priority distribution update from actual submitted records.');
    assert.equal(await page.locator('.ticket').first().locator('.hazard-evidence q').textContent(), 'washroom ke socket mein paani ja raha hai');
    assert.match(await page.locator('.ticket').first().innerText(), /Safety concern/);
    assert.equal(await page.locator('details[open]').count(), 0);
    assert.doesNotMatch(await page.locator('.queue').innerText(), /#\d|Model:|Google Gemini|Gemini factors|provisional-defaults|Analysis:|AI category/);
    assert.equal(await page.getByTestId('ticket-1').getByText('Risk evidence', { exact: true }).count(), 0);
    const detailsToggle = page.locator('.ticket').first().locator('summary');
    await detailsToggle.focus(); await page.keyboard.press('Enter');
    assert.equal(await page.locator('.ticket').first().locator('details').getAttribute('open'), '');
    await page.locator('.ticket').first().getByRole('heading', { name: 'How the score is calculated', exact: true }).waitFor();
    await detailsToggle.press('Enter');
    assert.equal(await page.locator('details[open]').count(), 0);
    record('Technical metadata stays collapsed by default; keyboard navigation opens scoring details, while safety evidence remains visible and routine risk placeholders are absent.');
    await page.screenshot({ path: path.join(shots, 'admin.png'), fullPage: true });
    await page.locator('.ticket').first().screenshot({ path: path.join(shots, 'hazard-card.png') });
    record('Later Hinglish electrical hazard is rank 1, routine ticket rank 2; exact hazard evidence is visible.');
    await page.getByRole('button', { name: 'Resolve complaint 2', exact: true }).click();
    await page.getByText('Complaint marked as resolved.', { exact: true }).waitFor();
    await waitOrder(page, [1]);
    assert.equal(app.db.prepare('SELECT status FROM complaints WHERE id = 2').get().status, 'resolved');
    record('Resolve updates SQLite and refreshes the UI queue, removing the resolved hazard.');
    await page.route('**/api/admin/dashboard', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Simulated unavailable service"}' }));
    await page.getByRole('button', { name: 'Refresh queue', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Could not refresh' }).waitFor();
    record('Queue refresh failure displays an error and identifies stale results.');
    await page.unroute('**/api/admin/dashboard');
    await page.getByRole('button', { name: 'Refresh queue', exact: true }).click();
    await waitOrder(page, [1]);
    await page.getByRole('button', { name: 'Resolve complaint 1', exact: true }).click();
    await page.getByText('No pending complaints.', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('stat-total').innerText(), '2');
    assert.equal(await page.getByTestId('stat-pending').innerText(), '0');
    assert.equal(await page.getByTestId('stat-resolved').innerText(), '2');
    for (const tier of ['safety', 'overdue']) assert.equal(await page.getByTestId('stat-' + tier).innerText(), '0');
    record('Resolution updates pending/resolved totals and priority counts without deleting submitted records.');
    record('Empty queue state appears after all complaints are resolved.');
    await page.getByRole('link', { name: 'Student report', exact: true }).click();
    await page.route('**/complaints', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Simulated submission error"}' }));
    await page.getByLabel('Complaint category').selectOption('infrastructure');
    await page.getByLabel('Describe the issue').fill('Fictional broken chair.');
    await page.getByLabel('Where is it?').fill('Fictional hall');
    await page.getByRole('button', { name: 'Submit complaint', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Simulated submission error' }).waitFor();
    assert.equal(await page.getByLabel('Describe the issue').inputValue(), 'Fictional broken chair.');
    await page.unroute('**/complaints');
    record('Failed student submission shows an error and retains the form for retry.');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(shots, 'student-mobile.png'), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    record('Student screen fits a 390px mobile viewport without horizontal overflow.');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('link', { name: 'Admin queue', exact: true }).click();
    await page.getByRole('button', { name: 'Admin logout', exact: true }).click();
    await page.getByRole('heading', { name: 'Admin login', exact: true }).waitFor();
    assert.equal(await page.evaluate(async () => (await fetch('/complaints')).status), 401);
    await page.getByRole('link', { name: 'Student report', exact: true }).click();
    await submit(page, 'Fictional chair after admin logout', 'Fictional hall');
    record('Admin logout revokes access while students can still submit without a session.');

    // Controlled clock is injected only into this local test server; no public clock-change endpoint.
    clock = new Date(BEFORE);
    const scenario = await serve({ analyzer: fixtureAnalyzeComplaint, now: () => clock });
    for (const fixture of fixtures) insertComplaint(scenario.db, { ...fixture,
      analysis: await fixtureAnalyzeComplaint(fixture.description), analysisStatus: 'succeeded', analysisMode: 'mock', scoringSource: 'demo-fixture' });
    await page.goto(`${scenario.url}/#admin`);
    await signIn(page);
    await waitOrder(page, [3, 2, 1]);
    const beforeOrder = await ids(page);
    clock = new Date(AFTER);
    await page.getByRole('button', { name: 'Refresh queue', exact: true }).click();
    await waitOrder(page, [3, 1, 2]);
    const afterOrder = await ids(page);
    await page.screenshot({ path: path.join(shots, 'boundary.png'), fullPage: true });
    record('Exact boundary: routine #1 moves from rank 3 at 47h59m59.999s to rank 2 at 48h; hazard stays rank 1.');
    assert.deepEqual(scenario.db.prepare('SELECT id FROM complaints ORDER BY created_at ASC, id ASC').all().map(c => c.id), [1, 2, 3]);
    record('Same-ticket simulation records FIFO [1,2,3], ranked before [3,2,1], ranked at 48h [3,1,2].');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: path.join(shots, 'admin-mobile.png'), fullPage: true });
    record('Admin queue fits a 390px mobile viewport without horizontal overflow.');
    await page.setViewportSize({ width: 1440, height: 1000 });

    const geminiEnv = { GEMINI_API_KEY: 'test-placeholder', GEMINI_MODEL: 'gemini-3.5-flash-lite', GEMINI_FREE_TIER_CONFIRMED: 'true' };
    const failing = createAnalyzer({ env: { ...geminiEnv, AI_TIMEOUT_MS: '20' }, geminiClient: { models: { generateContent: () => new Promise(() => {}) } } });
    const failApp = await serve({ analyzer: failing, now: () => new Date(AFTER) });
    await page.goto(failApp.url);
    await submit(page, 'Water is entering a socket in the fictional washroom.', 'Fictional hostel');
    assert.equal(await page.locator('.toast').textContent(), '✓Complaint submitted successfully.');
    await page.getByRole('link', { name: 'Admin queue', exact: true }).click();
    await signIn(page);
    await waitOrder(page, [1]);
    await page.getByText('AI analysis unavailable. Non-AI safety fallback is active; staff review is required.', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('stat-safety').innerText(), '1');
    assert.equal((await page.evaluate(async () => (await (await fetch('/api/admin/dashboard')).json()).statistics.priorityDistribution.routine)), 0);
    assert.match(await page.locator('.ticket').innerText(), /Safety concern/);
    assert.equal(failApp.db.prepare('SELECT analysis_status FROM complaints').get().analysis_status, 'failed');
    await page.screenshot({ path: path.join(shots, 'manual-review.png'), fullPage: true });
    await page.locator('.ticket').first().screenshot({ path: path.join(shots, 'manual-review-card.png') });
    record('Simulated provider timeout preserves original text and shows labelled conservative safety fallback, failed Gemini analysis and safety priority.');
    let providerRestored = false;
    const retryAnalyzer = createAnalyzer({ env: geminiEnv, geminiClient: { models: { generateContent: async request => {
      if (!providerRestored) throw Object.assign(new Error('Rate limited'), { status: 429 });
      const input = request.contents;
      return { candidates: [{ finishReason: 'STOP' }], text: JSON.stringify({ category: 'electrical', summary: 'Potential exposed electrical conductor.', possibleSafetyRisk: true, riskEvidence: input, needsReview: true, severity: 8, urgency: 9, impact: 6, priorityReason: 'Electrical safety review is required.' }) };
    } } } });
    const retryApp = await serve({ analyzer: retryAnalyzer });
    await page.goto(retryApp.url);
    await submit(page, 'Fictional test: an exposed cable is beside the path.', 'Isolated test path');
    await page.getByRole('link', { name: 'Admin queue', exact: true }).click();
    await signIn(page); await waitOrder(page, [1]);
    await page.getByRole('button', { name: 'Reanalyse complaint 1', exact: true }).click();
    await page.getByText('Analysis remains unavailable. Non-AI safety fallback and priority review remain active.', { exact: true }).waitFor();
    assert.equal(retryApp.db.prepare('SELECT analysis_status FROM complaints').get().analysis_status, 'failed');
    assert.equal(await page.getByTestId('ticket-1').locator('details[open]').count(), 0);
    await page.getByTestId('ticket-1').locator('summary').click();
    await page.getByText('Gemini free-tier quota is exhausted or rate-limited.', { exact: false }).waitFor();
    await page.getByTestId('ticket-1').locator('summary').click();
    record('Admin retry retains labelled safety fallback and exposes safe quota diagnostics when free-tier quota is unavailable.');
    providerRestored = true;
    await page.getByRole('button', { name: 'Reanalyse complaint 1', exact: true }).click();
    await page.getByText('Analysis updated successfully.', { exact: true }).waitFor();
    await page.getByTestId('ticket-1').locator('summary').click();
    await page.getByText('Google Gemini', { exact: true }).waitFor();
    await page.getByTestId('ticket-1').locator('summary').click();
    assert.equal(await page.getByRole('button', { name: 'Reanalyse complaint 1', exact: true }).count(), 0);
    assert.equal(retryApp.db.prepare('SELECT COUNT(*) AS n FROM complaints').get().n, 1);
    assert.equal(retryApp.db.prepare('SELECT analysis_attempts FROM complaints').get().analysis_attempts, 3);
    record('A stubbed provider recovery updates the existing complaint through the admin retry UI and clears fallback without adding records.');
    providerRestored = false;
    await submit(page, 'Fictional test: something is wrong here.', 'Isolated test room');
    await page.getByRole('link', { name: 'Admin queue', exact: true }).click();
    await waitOrder(page, [1, 2]);
    assert.equal((await page.evaluate(async () => (await (await fetch('/api/admin/dashboard')).json()).statistics.priorityDistribution['manual-review'])), 1);
    assert.equal((await page.evaluate(async () => (await (await fetch('/api/admin/dashboard')).json()).statistics.priorityDistribution.routine)), 0);
    assert.match(await page.getByTestId('ticket-2').innerText(), /Priority review/);
    record('Unrecognized risk after API failure receives priority manual review and never increments routine counts.');

    const autoApp = await serve({ analyzer: fixtureAnalyzeComplaint });
    const adminPage = await browser.newPage();
    const reporterPage = await browser.newPage();
    await adminPage.goto(`${autoApp.url}/#admin`);
    await signIn(adminPage);
    await adminPage.getByRole('heading', { name: 'No complaints have been submitted yet.', exact: true }).waitFor();
    await reporterPage.goto(autoApp.url);
    await submit(reporterPage, 'Fictional test: a lamp needs repair.', 'Isolated test room');
    await adminPage.waitForFunction(() => document.querySelector('[data-testid="stat-total"]')?.textContent === '1', null, { timeout: 20000 });
    assert.equal(await adminPage.getByTestId('stat-pending').innerText(), '1');
    await waitOrder(adminPage, [1]);
    await reporterPage.close(); await adminPage.close();
    record('An open admin dashboard automatically refreshes totals and queue after submission in another browser context.');
    const polishApp = await serve({ analyzer: async description => ({ ...(await fixtureAnalyzeComplaint(description)), summary: 'A maintenance issue requiring attention in the classroom. '.repeat(4) }) });
    await page.goto(polishApp.url);
    const longDescription = 'Fictional isolated report: ' + 'a classroom fixture needs attention. '.repeat(8);
    await submit(page, longDescription, 'Isolated test classroom');
    await page.getByRole('link', { name: 'Admin queue', exact: true }).click();
    await signIn(page); await waitOrder(page, [1]);
    assert.ok(Array.from(await page.locator('.ticket h2').innerText()).length <= 91);
    assert.match(await page.locator('.ticket h2').innerText(), /…$/);
    assert.equal(await page.locator('.original-report p').textContent(), longDescription);
    assert.equal(polishApp.db.prepare('SELECT description FROM complaints').get().description, longDescription);
    record('Long display titles are shortened without changing the original report or database record.');
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await page.locator('.ticket summary').click();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.getByRole('button', { name: 'Resolve complaint 1', exact: true }).waitFor();
      await page.locator('.ticket summary').click();
      await page.getByRole('link', { name: 'Student report', exact: true }).click();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.getByRole('link', { name: 'Admin queue', exact: true }).click();
      await waitOrder(page, [1]);
    }
    record('Report form and expanded admin cards remain usable without horizontal scrolling at 320px, 390px and 768px.');
    assert.deepEqual(pageErrors, []);
    record('No uncaught browser JavaScript errors during the complete flow.');
    const report = { label: 'SIMULATION: fictional data; mock AI and a stubbed provider timeout; no live Gemini request',
      browser: await browser.version(), checksPassed: checks.length, checks,
      fifo: [1, 2, 3], rankedBefore48Hours: beforeOrder, rankedAt48Hours: afterOrder,
      liveAI: 'not exercised by this isolated mock/stub suite', screenshots: fs.readdirSync(shots).filter(f => f.endsWith('.png')) };
    fs.writeFileSync(path.join(__dirname, '../docs/browser-results.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(`BROWSER PASS: ${checks.length} checks; evidence in docs/browser-results.json and docs/screenshots/`);
  } finally {
    if (browser) await browser.close();
    for (const { server, db } of servers) { await new Promise(resolve => server.close(resolve)); db.close(); }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
