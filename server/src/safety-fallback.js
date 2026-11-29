// A conservative triage guard, not a substitute for language-model analysis or a diagnosis.
// Failure without a recognized signal still receives priority manual review, never a safe/routine classification.
function safetyFallback(description, submittedCategory = 'general') {
  const text = String(description || '').normalize('NFKC').toLowerCase();
  const electrical = /\b(wir(?:e|es|ing)?|cab(?:le|les|el|els)|sock(?:et|ets)|outlet|switch|electr?i?c\w*|power\s*line|current|bijl[ie]+|ta+r+|tarr)\b|तार|बिजली|करंट|सॉकेट|केबल/u.test(text);
  const exposure = /\b(expos\w*|bare|naked|open|loose|brok\w*|spar\w*|shock\w*|smok\w*|burn\w*|wet|water|paa?ni|khull?[aei]?|nang[aei]?|tut[aei]?|toot\w*)\b|खुल[ाीे]?|नंग[ाीे]?|टूट|चिंगारी|धु[आँं]|पानी|झटका/u.test(text);
  const fire = /\b(fire|flames?|aag|electrocut\w*)\b|आग|लपट|करंट लग/u.test(text);
  const gas = /(?:\bgas\b|\blpg\b|गैस).{0,60}(?:leak|smell|odor|रिस|गंध)|(?:leak|smell|odor|रिस|गंध).{0,60}(?:\bgas\b|गैस)/u.test(text);
  const collapse = /(?:ceiling|roof|wall|chhat|deewar|छत|दीवार).{0,60}(?:collaps|fall|gir\b|गिर)|(?:collaps|fall|गिर).{0,60}(?:ceiling|roof|wall|छत|दीवार)/u.test(text);
  const electricalRisk = electrical && exposure;
  const potentialRisk = electricalRisk || fire || gas || collapse;
  const category = electricalRisk ? 'electrical' : fire ? 'fire' : gas ? 'gas' : collapse ? 'infrastructure' : submittedCategory;
  return { source: 'conservative-fallback', state: potentialRisk ? 'potential-safety-hazard' : 'uncertain-risk',
    category, summary: potentialRisk ? `Potential ${category === 'general' ? 'safety' : category + ' safety'} concern; manual review required.` : 'Analysis unavailable; priority manual review required.',
    possibleSafetyRisk: potentialRisk ? true : null,
    riskEvidence: potentialRisk ? description.trim() : null, needsReview: true,
    reason: potentialRisk ? 'Conservative safety indicators in the submitted text require human review. This is fallback triage, not successful AI analysis.'
      : 'Risk could not be established because analysis failed. Priority manual review is required; absence of a matched signal does not mean safe.' };
}
module.exports = { safetyFallback };
