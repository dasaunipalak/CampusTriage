const { createGeminiAnalyzer } = require('./gemini-analyzer');
const { isValidAnalysis } = require('./analysis-contract');
// Gemini is the sole runtime AI integration. Dependency injection is for isolated tests.
const createAnalyzer = createGeminiAnalyzer;
let defaultAnalyzer;
async function analyzeComplaint(description) { defaultAnalyzer ??= createAnalyzer(); return defaultAnalyzer(description); }
module.exports = { createAnalyzer, analyzeComplaint, isValidAnalysis };
