const { toComplaint } = require('./database');
const { normalize } = require('./duplicates');
function groupIncidents(rows) {
  const members = new Map();
  for (const report of rows) { const key=report.primaryComplaintId || report.id; if (!members.has(key)) members.set(key,[]); members.get(key).push(report); }
  return rows.filter(row => !row.primaryComplaintId).map(primary => {
    const reports = members.get(primary.id).sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)||a.id-b.id);
    // Repetition is not a factor. Only an independently assessed NEW safety fact can raise factors.
    const assessed = reports.filter(row=>row.id===primary.id || row.addsSafetyEvidence);
    const strongest = assessed.reduce((best,row)=> row.analysis?.possibleSafetyRisk && (!best.analysis?.possibleSafetyRisk || .4*row.severity+.3*row.urgency+.2*row.impact > .4*best.severity+.3*best.urgency+.2*best.impact) ? row : best, primary);
    const failed = reports.find(row=>row.analysisStatus==='failed');
    const safetyEvidence=[]; const seen=new Set();
    for (const report of reports) {
      const evidence=report.analysis?.riskEvidence || report.fallbackAnalysis?.riskEvidence;
      if (evidence && !seen.has(normalize(evidence))) { seen.add(normalize(evidence)); safetyEvidence.push({reportId:report.id,evidence}); }
    }
    const safety = reports.some(row=>row.analysis?.possibleSafetyRisk || row.fallbackAnalysis?.possibleSafetyRisk);
    const duplicateReviewRequired=reports.some(row=>row.duplicateReviewRequired);
    const analysis=strongest.analysis ? {...strongest.analysis, possibleSafetyRisk:safety,needsReview:reports.some(row=>row.needsReview)||duplicateReviewRequired} : null;
    return {...primary, severity:Math.max(...assessed.map(row=>row.severity)),urgency:Math.max(...assessed.map(row=>row.urgency)),impact:Math.max(...assessed.map(row=>row.impact)),
      analysis, analysisStatus:failed?'failed':primary.analysisStatus,analysisFailure:failed?.analysisFailure ?? null,
      fallbackAnalysis:failed?.fallbackAnalysis ?? null, analysisModel:strongest.analysisModel, analysisMode:strongest.analysisMode,
      needsReview:reports.some(row=>row.needsReview)||duplicateReviewRequired, duplicateReviewRequired,
      reportCount:reports.length,lastReportedAt:reports.at(-1).createdAt,relatedReports:reports.filter(row=>row.id!==primary.id),safetyEvidence,
      // The original incident clock never resets when another report arrives.
      createdAt:reports[0].createdAt,scoringSource:primary.scoringSource};
  });
}
function readIncidents(db) { return groupIncidents(db.prepare('SELECT * FROM complaints ORDER BY created_at,id').all().map(toComplaint)); }
module.exports={groupIncidents,readIncidents};
