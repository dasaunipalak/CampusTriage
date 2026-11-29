const express = require('express');
const { createAnalyzer, isValidAnalysis } = require('./analyzer');
const path = require('node:path');
const { AnalysisError, safeAnalysisError } = require('./analysis-errors');
const { insertComplaint, toComplaint } = require('./database');
const { submittedCategory } = require('./categories');
const { exactPending, candidatesFor, isValidMatch, normalize } = require('./duplicates');
const { readIncidents } = require('./incidents');
const { rankComplaints, PROVISIONAL_DEFAULTS } = require('./ranking');
const { deploymentConfig } = require('./deployment');
const { createQuotaGuard } = require('./quota');
const { mountAdminAuth } = require('./auth/routes');

function createApp({ db, analyzer = createAnalyzer(), now = () => new Date(),
  adminUsername = process.env.ADMIN_USERNAME, adminPasswordHash = process.env.ADMIN_PASSWORD_HASH,
  logger = console, deployment = deploymentConfig(), quotaLimits = {}, frontendDir = path.join(__dirname, '../../client/dist') }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', deployment.proxyHops);
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' });
    if (req.path.startsWith('/api/') || req.path.startsWith('/complaints')) res.set('Cache-Control', 'no-store');
    if (deployment.production) {
      res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
      if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
      if (!req.secure && req.path !== '/healthz') return res.status(426).json({ error: 'HTTPS is required.' });
    }
    next();
  });
  app.use(express.json({ limit: '32kb' }));
  const { requireAdmin, sameOrigin } = mountAdminAuth(app, { db, now, adminUsername, adminPasswordHash, appOrigin: deployment.appOrigin, secureCookies: deployment.production });

  const quota = createQuotaGuard(db, { now, limits: quotaLimits });
  // Serialize inference+commit within the documented single app instance; do not hold SQLite locks over network calls.
  let submissionTail = Promise.resolve();
  function exclusively(task) { const result=submissionTail.then(task); submissionTail=result.catch(()=>{}); return result; }
  async function runAnalysis(description, ip, location, candidates = []) {
    let release;
    try {
      if (analyzer.getStatus?.().ready === false) throw new AnalysisError('configuration');
      release = quota.acquire(ip);
      const compared = candidates.length ? await (analyzer.analyzeWithCandidates ? analyzer.analyzeWithCandidates(description,location,candidates) : Promise.reject(new AnalysisError('provider'))) : null;
      if (candidates.length && (!compared || !isValidMatch(compared.match,description,candidates))) throw new AnalysisError('invalid_output');
      const result = compared ? compared.analysis : await analyzer(description);
      const match = compared?.match;
      const matched = match?.decision === 'same_incident' ? candidates[match.candidateIndex] : null;
      const additional = match?.additionalSafetyEvidence;
      const novelSafety = result?.possibleSafetyRisk && matched && (!matched.safetyEvidence.length || (additional && ![...matched.descriptions,...matched.safetyEvidence].some(text=>normalize(text).includes(normalize(additional)))));
      if (!isValidAnalysis(result, description, true)) throw new AnalysisError('invalid_output');
      return { analysis: { category: result.category, summary: result.summary,
        possibleSafetyRisk: result.possibleSafetyRisk, riskEvidence: result.riskEvidence, needsReview: result.needsReview,
        ...(result.severity !== undefined ? { severity: result.severity, urgency: result.urgency, impact: result.impact, priorityReason: result.priorityReason } : {}) },
        ...(result.severity !== undefined ? { severity: result.severity, urgency: result.urgency, impact: result.impact, scoringSource: 'gemini-analysis' } : {}),
        analysisStatus: 'succeeded', analysisFailure: null, analyzedAt: now().toISOString(),
        duplicateState: match ? match.decision === 'same_incident' ? 'confirmed' : match.decision === 'uncertain' ? 'uncertain' : 'different' : 'original',
        duplicateReason: match?.reason ?? null, duplicateFailure:null, primaryComplaintId:matched?.id ?? null, addsSafetyEvidence:Boolean(novelSafety) };
    } catch (error) {
      const detail = safeAnalysisError(error);
      logger.warn?.('Complaint analysis failed', detail);
      return { analysis: null, analysisStatus: 'failed', analysisFailure: detail, analyzedAt: now().toISOString(), duplicateState:candidates.length?'uncertain':'original',duplicateFailure:candidates.length?detail:null }; 
    } finally { release?.(); }
  }
  app.get('/healthz', (req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', database: 'available' });
  });
  const reanalysing = new Set();
  app.get('/api/status', (req, res) => {
    res.json({ analysis: analyzer.getStatus?.() ?? { mode: 'gemini', ready: true,
      liveVerified: false, missingSettings: [] }, referenceTime: now().toISOString() });
  });

  function reuseExact(row, description) {
    const prior=toComplaint(row);
    return {...prior,id:undefined,description,analysis:prior.analysis ? {...prior.analysis,riskEvidence:prior.analysis.riskEvidence ? description.trim() : null} : null,
      primaryComplaintId:prior.primaryComplaintId || prior.id,duplicateState:'exact',duplicateReason:'Same normalized description and location as a pending report; existing assessment reused without a Gemini request.',
      duplicateFailure:null,addsSafetyEvidence:false,analysisAttempts:0};
  }
  function ensurePendingParent(outcome) {
    if (outcome.primaryComplaintId && !db.prepare("SELECT id FROM complaints WHERE id=? AND primary_complaint_id IS NULL AND status='pending'").get(outcome.primaryComplaintId)) {
      return {...outcome,primaryComplaintId:null,duplicateState:'uncertain',duplicateReason:'The matched incident changed or was resolved during analysis; report kept separate for staff review.',addsSafetyEvidence:false};
    }
    return outcome;
  }
  app.post('/complaints', async (req, res) => {
    const { description, location, category = 'other' } = req.body ?? {};
    const canonicalCategory=submittedCategory(category);
    if (!canonicalCategory) return res.status(400).json({error:'Select a valid complaint category.'});
    if (typeof description !== 'string' || !description.trim() || description.length > 5000
      || typeof location !== 'string' || !location.trim() || location.length > 200) {
      return res.status(400).json({error:'description (1–5000 characters) and location (1–200 characters) must be non-empty strings.'});
    }
    // Capture receipt time BEFORE waiting for an earlier concurrent submission.
    const referenceTime=now().toISOString();
    const saved=await exclusively(async()=>{
      const exact=exactPending(db,description,location);
      let outcome=exact ? reuseExact(exact,description) : await runAnalysis(description,req.ip,location,candidatesFor(db,description,location));
      db.exec('BEGIN IMMEDIATE');
      try {
        // Atomic recheck also protects against another writer or an admin resolving during inference.
        const latestExact=exactPending(db,description,location);
        if (latestExact) outcome=reuseExact(latestExact,description);
        outcome=ensurePendingParent(outcome);
        const report=insertComplaint(db,{...PROVISIONAL_DEFAULTS,scoringSource:'provisional-defaults',analysisAttempts:1,
          analysisModel:analyzer.getStatus?.().model??null,analysisMode:'gemini',...outcome,
          description,location,submittedCategory:canonicalCategory,createdAt:referenceTime});
        db.exec('COMMIT'); return report;
      } catch(error) { db.exec('ROLLBACK'); throw error; }
    });
    const incident=readIncidents(db).find(row=>row.id===(saved.primaryComplaintId || saved.id));
    const ranked=rankComplaints([incident],now())[0];
    res.status(201).json(saved.primaryComplaintId ? {...ranked,...saved,ranking:ranked.ranking,reportCount:incident.reportCount,lastReportedAt:incident.lastReportedAt} : ranked);
  });

  app.get('/complaints', requireAdmin, (req,res)=>{
    res.set('Cache-Control','no-store');
    res.json(rankComplaints(readIncidents(db).filter(row=>row.status==='pending'),now()));
  });
  app.get('/api/admin/dashboard', requireAdmin, (req,res)=>{
    const incidents=readIncidents(db);
    const pending=rankComplaints(incidents.filter(row=>row.status==='pending'),now());
    const resolved=incidents.filter(row=>row.status==='resolved').sort((a,b)=>Date.parse(b.resolvedAt)-Date.parse(a.resolvedAt)||b.id-a.id);
    const priorityDistribution={safety:0,'manual-review':0,overdue:0,routine:0};
    for(const incident of pending) priorityDistribution[incident.ranking.tier]++;
    const totalReports=incidents.reduce((sum,row)=>sum+row.reportCount,0);
    const pendingReports=pending.reduce((sum,row)=>sum+row.reportCount,0);
    res.json({complaints:pending,resolvedComplaints:resolved,statistics:{total:incidents.length,totalIncidents:incidents.length,totalReports,
      pending:pending.length,resolved:resolved.length,pendingReports,resolvedReports:totalReports-pendingReports,priorityDistribution}});
  });

  app.post('/complaints/:id/reanalyse', sameOrigin, requireAdmin, async (req,res)=>{
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(Number(req.params.id))) return res.status(404).json({error:'Complaint not found.'});
    const row=db.prepare('SELECT * FROM complaints WHERE id=?').get(Number(req.params.id));
    if (!row) return res.status(404).json({error:'Complaint not found.'});
    const rootId=row.primary_complaint_id || row.id;
    const members=db.prepare('SELECT * FROM complaints WHERE id=? OR primary_complaint_id=? ORDER BY id').all(rootId,rootId);
    const eligible=members.filter(report=>report.analysis_status==='failed' || report.duplicate_state==='uncertain' || report.analysis_mode!=='gemini' || (report.analysis_model??null)!==(analyzer.getStatus?.().model??null));
    if (!eligible.length) return res.status(409).json({error:'This complaint already has successful analysis.'});
    if (reanalysing.has(rootId)) return res.status(409).json({error:'Analysis is already in progress for this complaint.'});
    reanalysing.add(rootId);
    try {
      await exclusively(async()=>{
        for(const report of eligible) {
          const candidates=report.duplicate_state==='uncertain' && !report.primary_complaint_id && members.length===1 && report.status==='pending'
            ? candidatesFor(db,report.description,report.location,report.id) : [];
          const outcome=await runAnalysis(report.description,req.ip,report.location,candidates);
          db.exec('BEGIN IMMEDIATE');
          try {
            const current=db.prepare('SELECT * FROM complaints WHERE id=?').get(report.id);
            let parent=report.primary_complaint_id;
            let state=report.duplicate_state;
            if (!parent) { const checked=ensurePendingParent(outcome); parent=current.status==='pending'?checked.primaryComplaintId??null:null; state=checked.duplicateState; }
            db.prepare(`UPDATE complaints SET analysis=?,analysis_status=?,analysis_mode='gemini',analysis_error=?,analyzed_at=?,analysis_attempts=analysis_attempts+1,
              analysis_model=?,severity=?,urgency=?,impact=?,scoring_source=?,primary_complaint_id=?,duplicate_state=?,duplicate_reason=?,duplicate_error=?,adds_safety_evidence=? WHERE id=?`).run(
              outcome.analysis?JSON.stringify(outcome.analysis):null,outcome.analysisStatus,outcome.analysisFailure?JSON.stringify(outcome.analysisFailure):null,outcome.analyzedAt,
              analyzer.getStatus?.().model??null,outcome.severity??current.severity,outcome.urgency??current.urgency,outcome.impact??current.impact,outcome.scoringSource??current.scoring_source,
              parent,state,outcome.duplicateReason??current.duplicate_reason,outcome.duplicateFailure?JSON.stringify(outcome.duplicateFailure):null,
              current.adds_safety_evidence || outcome.addsSafetyEvidence?1:0,report.id);
            db.exec('COMMIT');
          } catch(error) {db.exec('ROLLBACK');throw error;}
        }
      });
      const current=db.prepare('SELECT * FROM complaints WHERE id=?').get(rootId);
      const incident=readIncidents(db).find(incident=>incident.id===(current.primary_complaint_id||rootId));
      res.json(rankComplaints([incident],now())[0]);
    } finally {reanalysing.delete(rootId);}
  });

  app.patch('/complaints/:id/resolve',sameOrigin,requireAdmin,(req,res)=>{
    const id=Number(req.params.id);
    if (!/^\d+$/.test(req.params.id)||!Number.isSafeInteger(id)||id<1) return res.status(404).json({error:'Complaint not found.'});
    const row=db.prepare('SELECT * FROM complaints WHERE id=?').get(id);
    if (!row) return res.status(404).json({error:'Complaint not found.'});
    const rootId=row.primary_complaint_id||id;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare("UPDATE complaints SET status='resolved',resolved_at=? WHERE (id=? OR primary_complaint_id=?) AND status='pending'").run(now().toISOString(),rootId,rootId);
      db.exec('COMMIT');
    } catch(error) {db.exec('ROLLBACK');throw error;}
    res.json(rankComplaints([readIncidents(db).find(incident=>incident.id===rootId)],now())[0]);
  });

  app.use(express.static(frontendDir));
  app.use((req, res) => res.status(404).json({ error: 'Route not found.' }));
  app.use((error, req, res, next) => {
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large.' });
    logger.error?.('Request failed.');
    res.status(500).json({ error: 'Internal server error.' });
  });
  return app;
}

module.exports = { createApp };
