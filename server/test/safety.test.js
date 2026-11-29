const { test } = require('node:test');
const assert = require('node:assert/strict');
const { safetyFallback } = require('../src/safety-fallback');
const { rankComplaints } = require('../src/ranking');
const NOW = '2026-11-29T12:00:00Z';
function failed(description, extra = {}) { return { id: 1, description, submittedCategory: 'general', analysis: null,
  analysisStatus: 'failed', createdAt: NOW, severity: 5, urgency: 5, impact: 5, ...extra }; }

test('conservative fallback recognizes electrical danger in English, Hindi, Hinglish and common misspellings', () => {
  const descriptions = [
    'An exposed electric wire is hanging near the walkway.',
    'बगीचे के पास बिजली का तार खुला है।',
    'wifi garden me khula taar hai',
    'hostel mein nanga bijli ka taar latak raha h',
    'gardn me khulla tarr h',
    'exposd cabel near the gate',
    'There is water inside the power socket.',
    'सॉकेट में पानी और चिंगारी है',
  ];
  for (const description of descriptions) {
    const fallback = safetyFallback(description);
    assert.equal(fallback.category, 'electrical', description);
    assert.equal(fallback.possibleSafetyRisk, true, description);
    assert.equal(fallback.source, 'conservative-fallback');
    assert.equal(fallback.needsReview, true);
    assert.equal(description.includes(fallback.riskEvidence), true);
    const ranked = rankComplaints([failed(description)], NOW)[0];
    assert.equal(ranked.ranking.tier, 'safety', description);
    assert.equal(ranked.analysis, null);
  }
});

test('unknown risk after failure never becomes routine, even without matched keywords or a reliable category', () => {
  for (const description of ['Something seems wrong here', 'अजीब समस्या है', 'classroom projector stopped working', 'socket is not working']) {
    const fallback = safetyFallback(description);
    assert.equal(fallback.possibleSafetyRisk, null);
    assert.equal(fallback.state, 'uncertain-risk');
    assert.equal(rankComplaints([failed(description)], NOW)[0].ranking.tier, 'manual-review');
  }
});

test('fallback also conservatively routes fire, gas leaks and collapse for safety review', () => {
  for (const description of ['There is a gas leak in the canteen.', 'कैंटीन में गैस की गंध आ रही है', 'lab mein aag hai', 'The ceiling is collapsing.', 'छत गिर रही है']) {
    assert.equal(safetyFallback(description).possibleSafetyRisk, true, description);
  }
});

test('confirmed possible hazards rank first, uncertain manual review next, then overdue and routine', () => {
  const results = rankComplaints([
    failed('Something unclear', { id: 2 }),
    failed('Old known routine', { id: 3, analysisStatus: 'succeeded', analysis: { possibleSafetyRisk: false }, createdAt: '2026-11-25T12:00:00Z' }),
    failed('High numeric score', { id: 4, analysisStatus: 'succeeded', analysis: { possibleSafetyRisk: false }, severity: 10, impact: 10, urgency: 10 }),
    failed('खुला बिजली का तार', { id: 1 }),
  ], NOW);
  assert.deepEqual(results.map(c => c.id), [1, 2, 3, 4]);
  assert.deepEqual(results.map(c => c.ranking.tier), ['safety', 'manual-review', 'overdue', 'routine']);
});

test('successful Gemini uncertainty still receives priority manual review', () => {
  const result = rankComplaints([failed('Unclear issue', { analysisStatus: 'succeeded', analysis: { possibleSafetyRisk: false, needsReview: true } })], NOW)[0];
  assert.equal(result.ranking.tier, 'manual-review');
});
