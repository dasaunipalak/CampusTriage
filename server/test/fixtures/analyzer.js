// Isolated test fixture, never imported by runtime code.
async function fixtureAnalyzeComplaint(description) {
  const electrical = /socket|wire|electrical|spark|bijli/i.test(description);
  const risk = electrical && /water|paani|spark|exposed|shock|smoke|burn/i.test(description);
  return { category: electrical ? 'electrical' : 'general', summary: description.trim().replace(/\s+/g,' '),
    severity: 5, urgency: 5, impact: 5, priorityReason: 'Isolated fixture assessment.',
    possibleSafetyRisk: risk, riskEvidence: risk ? description.trim() : null, needsReview: risk };
}
fixtureAnalyzeComplaint.mode = 'gemini';
module.exports = { fixtureAnalyzeComplaint };
