// Real Gemini calls using non-sensitive descriptions; never inserts application records.
const fs = require('node:fs');
const path = require('node:path');
const { createAnalyzer, isValidAnalysis } = require('../src/analyzer');
const { safeAnalysisError } = require('../src/analysis-errors');
async function main() {
  const analyzer = createAnalyzer(); const status = analyzer.getStatus();
  const report = { checkedAt: new Date().toISOString(), provider: 'gemini', model: status.model,
    configured: status.ready, liveAI: false, applicationRecordsAdded: 0, tests: [] };
  const cases = [
    ['wifi garden me khula taar hai', 'electrical', true],
    ['washing machine pipe damaged water all over 3rd floor', 'plumb', null],
    ['water is filled, pipes are leaking', 'plumb', null],
    ['classroom fan is not working', null, false],
    ['there is smoke coming from the electrical panel', 'electrical', true],
    ['बगीचे के पास बिजली का तार खुला है।', 'electrical', true],
  ];
  if (!status.ready) report.missingSettings = status.missingSettings;
  else for (const [description, category, hazard] of cases) {
    try {
      const analysis = await analyzer(description);
      const passed = isValidAnalysis(analysis, description, true)
        && (!category || analysis.category.toLowerCase().includes(category))
        && (hazard === null || analysis.possibleSafetyRisk === hazard)
        && (!analysis.possibleSafetyRisk || analysis.needsReview);
      report.tests.push({ description, passed, analysis });
    } catch (error) { report.tests.push({ description, passed: false, failure: safeAnalysisError(error) }); break; }
  }
  if (report.tests.length === cases.length && report.tests.every(test => test.passed)) {
    const fan = report.tests[3].analysis, smoke = report.tests[4].analysis;
    report.meaningfulScoreDifferences = smoke.severity > fan.severity && smoke.urgency > fan.urgency
      && new Set(report.tests.slice(0,5).map(test => [test.analysis.severity,test.analysis.urgency,test.analysis.impact].join(','))).size >= 3;
    report.liveAI = report.meaningfulScoreDifferences;
  }
  fs.writeFileSync(path.join(__dirname, '../../docs/live-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2)); if (!report.liveAI) process.exitCode = 1;
}
main().catch(() => { console.error('Gemini verification could not complete. No credentials were logged.'); process.exitCode = 1; });
