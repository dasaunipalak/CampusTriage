const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createAnalyzer, isValidAnalysis } = require('../src/analyzer');
const { openDatabase } = require('../src/database');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth/routes');
const env = { GEMINI_API_KEY: 'test-gemini-secret', GEMINI_MODEL: 'gemini-3.5-flash-lite', GEMINI_FREE_TIER_CONFIRMED: 'true' };
const description = 'wifi garden me khula taar hai';
const valid = { category: 'electrical', summary: 'Potential exposed electrical wire.', severity: 8, urgency: 9, impact: 6,
  possibleSafetyRisk: true, riskEvidence: 'khula taar', needsReview: true, priorityReason: 'Potential electrical shock risk requires prompt review.' };
const reply = value => ({ text: JSON.stringify(value), candidates: [{ finishReason: 'STOP' }] });
const client = generateContent => ({ models: { generateContent } });

test('Gemini is the sole AI provider; official SDK configuration is backend-only, non-Vertex and has no automatic retries', async () => {
  let options; let request;
  const analyzer = createAnalyzer({ env, clientFactory: settings => { options = settings; return client(async input => { request = input; return reply(valid); }); } });
  assert.equal(analyzer.mode, 'gemini'); assert.equal(analyzer.getStatus().liveVerified, false);
  assert.deepEqual(await analyzer(description), valid);
  assert.equal(options.apiKey, env.GEMINI_API_KEY); assert.equal(options.vertexai, false); assert.equal(options.enterprise, false);
  assert.equal(options.httpOptions.retryOptions.attempts, 1);
  assert.equal(request.model, env.GEMINI_MODEL); assert.equal(request.contents, description);
  assert.equal(request.config.responseMimeType, 'application/json');
  assert.equal(request.config.responseJsonSchema.additionalProperties, false);
  assert.equal(request.config.automaticContinuation, false);
  assert.match(request.config.systemInstruction, /Hindi/); assert.match(request.config.systemInstruction, /spelling mistakes/);
  assert.equal(analyzer.getStatus().liveVerified, true);
  assert.equal(JSON.stringify(analyzer.getStatus()).includes(env.GEMINI_API_KEY), false);
});

test('missing key, unconfirmed billing-disabled project and non-allowlisted model fail closed without a network call', async () => {
  for (const settings of [{}, { ...env, GEMINI_API_KEY: '' }, { ...env, GEMINI_FREE_TIER_CONFIRMED: 'false' }, { ...env, GEMINI_MODEL: 'paid-model' }]) {
    const analyzer = createAnalyzer({ env: settings, clientFactory: () => assert.fail('Unexpected SDK request') });
    assert.equal(analyzer.getStatus().ready, false);
    await assert.rejects(analyzer(description), error => error.detail.code === 'configuration' && error.detail.provider === 'gemini');
    assert.equal(analyzer.getStatus().liveVerified, false);
  }
});

test('contact information is removed and only the actual description is passed to Gemini', async () => {
  const input = description + '. Contact alice@example.edu or +91 98765 43210';
  const analyzer = createAnalyzer({ env, geminiClient: client(async request => {
    assert.equal(request.contents.includes('alice@example.edu'), false); assert.equal(request.contents.includes('98765'), false);
    assert.equal(request.contents.includes(description), true);
    assert.deepEqual(Object.keys(request).sort(), ['config', 'contents', 'model']); return reply(valid);
  }) });
  assert.deepEqual(await analyzer(input), valid);
});

test('numeric factors and rationale must be complete, finite and bounded; evidence must quote actual input', async () => {
  for (const value of [{ ...valid, severity: 11 }, { ...valid, severity: '8' }, { ...valid, urgency: -1 },
    { ...valid, impact: null }, { ...valid, priorityReason: '' }, { ...valid, priorityReason: undefined },
    { ...valid, riskEvidence: 'invented text' }, { ...valid, severity: undefined }, { ...valid, impact: Infinity }]) {
    assert.equal(isValidAnalysis(value, description, true), false);
    const analyzer = createAnalyzer({ env, geminiClient: client(async () => reply(value)) });
    await assert.rejects(analyzer(description), error => error.detail.code === 'invalid_output');
    assert.equal(analyzer.getStatus().liveVerified, false);
  }
});

test('Gemini errors are sanitized and free-tier rate limits never recommend paid billing or switch providers', async () => {
  for (const [status, code] of [[400,'request'],[401,'authentication'],[403,'authentication'],[404,'model'],[429,'rate_limit'],[503,'provider']]) {
    const analyzer = createAnalyzer({ env, geminiClient: client(async () => { throw Object.assign(new Error(env.GEMINI_API_KEY), { status }); }) });
    await assert.rejects(analyzer(description), error => {
      assert.equal(error.detail.provider, 'gemini'); assert.equal(error.detail.code, code); assert.equal(error.detail.httpStatus, status);
      assert.equal(JSON.stringify(error).includes(env.GEMINI_API_KEY), false);
      if (status === 429) assert.match(error.detail.remediation, /Do not enable paid billing/); return true;
    });
    assert.equal(analyzer.mode, 'gemini'); assert.equal(analyzer.getStatus().liveVerified, false);
  }
});

test('Gemini refusal, truncation, malformed JSON and timeout retain conservative failure behavior', async () => {
  for (const response of [{ promptFeedback: { blockReason: 'SAFETY' } }, { candidates: [{ finishReason: 'MAX_TOKENS' }], text: '{}' },
    { candidates: [{ finishReason: 'STOP' }], text: '{' }]) {
    const analyzer = createAnalyzer({ env, geminiClient: client(async () => response) }); await assert.rejects(analyzer(description));
    assert.equal(analyzer.getStatus().liveVerified, false);
  }
  let signal;
  const analyzer = createAnalyzer({ env: { ...env, AI_TIMEOUT_MS: '10' }, geminiClient: client(async request => { signal = request.config.abortSignal; return new Promise(() => {}); }) });
  await assert.rejects(analyzer(description), error => error.detail.code === 'timeout'); assert.equal(signal.aborted, true);
});

test('validated Gemini factors and reasoning persist, drive weighted scoring, and remain protected by admin auth', async t => {
  const db = openDatabase(':memory:'); const inputs = [];
  const analyzer = createAnalyzer({ env, geminiClient: client(async request => { inputs.push(request.contents); return reply(valid); }) });
  const server = createApp({ db, analyzer, adminUsername: 'admin', adminPasswordHash: hashPassword('gemini-api-test-password') }).listen(0,'127.0.0.1');
  await once(server,'listening'); t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base+'/complaints',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({description,location:'Not sent to provider',category:'electrical',severity:0})});
  assert.equal(response.status,201); const saved=await response.json();
  assert.deepEqual(inputs,[description]); assert.equal(saved.analysisMode,'gemini'); assert.equal(saved.analysisModel,env.GEMINI_MODEL);
  assert.equal(saved.severity,8);assert.equal(saved.urgency,9);assert.equal(saved.impact,6); assert.equal(saved.analysis.priorityReason,valid.priorityReason);
  assert.equal(saved.scoringSource,'gemini-analysis'); assert.equal(saved.ranking.provisional,false);
  assert.equal(saved.ranking.score,0.4*8+0.3*9+0.2*6); assert.equal(saved.ranking.tier,'safety');
  assert.equal((await fetch(base+'/api/admin/dashboard')).status,401);
  const row=db.prepare('SELECT * FROM complaints').get();assert.equal(row.analysis_mode,'gemini');assert.equal(row.severity,8);assert.equal(JSON.parse(row.analysis).priorityReason,valid.priorityReason);
});

test('HTTP 400 invalid-key errors are recognized without logging provider messages or key material',async()=>{
 const analyzer=createAnalyzer({env,geminiClient:client(async()=>{throw Object.assign(new Error(JSON.stringify({error:{details:[{reason:'API_KEY_INVALID'}],message:env.GEMINI_API_KEY}})),{status:400});})});
 await assert.rejects(analyzer('A broken fan'),error=>{assert.equal(error.detail.code,'authentication');assert.equal(JSON.stringify(error).includes(env.GEMINI_API_KEY),false);return true;});
});
