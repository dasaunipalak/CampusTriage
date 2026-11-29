// Conservative text normalization, not a semantic classifier. Never remove negation or location identifiers.
function normalize(value) {
  return String(value).normalize('NFKC').toLocaleLowerCase('en').replace(/[\p{P}\p{Z}\s]+/gu, ' ').trim();
}
function normalizeLocation(value) {
  return normalize(value).replace(/\b(\d+)(st|nd|rd|th)\b/g, '$1');
}
function exactPending(db, description, location, excludeId = 0) {
  return db.prepare(`SELECT c.* FROM complaints c JOIN complaints p ON p.id=COALESCE(c.primary_complaint_id,c.id)
    WHERE c.status='pending' AND p.status='pending' AND c.normalized_description=? AND c.normalized_location=? AND c.id!=? AND p.id!=?
    ORDER BY p.created_at,p.id,c.id LIMIT 1`).get(normalize(description), normalizeLocation(location), excludeId, excludeId);
}
function candidatesFor(db, description, location, excludeId = 0) {
  // Require the same normalized location. Categories alone can never make a candidate.
  // Ambiguous aliases and different locations deliberately stay separate rather than risking a false merge.
  const rows = db.prepare(`SELECT * FROM complaints WHERE status='pending' AND normalized_location=? AND id!=?
    ORDER BY created_at,id`).all(normalizeLocation(location), excludeId);
  const words = new Set(normalize(description).split(' '));
  const groups = new Map();
  for (const row of rows) {
    const id = row.primary_complaint_id || row.id;
    if (id === excludeId) continue;
    const group = groups.get(id) || { id, rows: [], relevance: 0 };
    group.rows.push(row);
    group.relevance = Math.max(group.relevance, normalize(row.description).split(' ').filter(word => words.has(word)).length);
    groups.set(id, group);
  }
  return [...groups.values()].filter(group => group.rows.some(row => row.id === group.id))
    .sort((a,b) => b.relevance-a.relevance || a.id-b.id).slice(0,3)
    .map(group => ({ id: group.id, location: group.rows[0].location,
      descriptions: [...new Set(group.rows.map(row => row.description))].slice(-4),
      safetyEvidence: [...new Set(group.rows.flatMap(row => {
        const analysis = row.analysis && JSON.parse(row.analysis);
        return analysis?.riskEvidence ? [analysis.riskEvidence] : [];
      }))].slice(-8) }));
}
const matchSchema = {
  type: 'object', additionalProperties: false, required: ['decision','candidateIndex','reason','additionalSafetyEvidence'],
  properties: { decision: { type:'string',enum:['same_incident','different_incident','uncertain'] },
    candidateIndex:{type:['integer','null'],minimum:0,maximum:2}, reason:{type:'string'}, additionalSafetyEvidence:{type:['string','null']} }
};
function isValidMatch(match, description, candidates) {
  return match && typeof match === 'object' && !Array.isArray(match)
    && Object.keys(match).length === 4 && Object.keys(match).every(key => Object.hasOwn(matchSchema.properties,key))
    && ['same_incident','different_incident','uncertain'].includes(match.decision)
    && typeof match.reason === 'string' && match.reason.trim().length > 0 && match.reason.length <= 2000
    && (match.decision === 'same_incident' ? Number.isInteger(match.candidateIndex) && match.candidateIndex >= 0 && match.candidateIndex < candidates.length : match.candidateIndex === null)
    && (match.additionalSafetyEvidence === null || (match.decision === 'same_incident' && typeof match.additionalSafetyEvidence === 'string' && match.additionalSafetyEvidence.trim().length > 0 && description.includes(match.additionalSafetyEvidence)));
}
module.exports = { normalize, normalizeLocation, exactPending, candidatesFor, matchSchema, isValidMatch };
