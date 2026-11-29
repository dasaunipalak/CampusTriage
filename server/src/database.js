const { DatabaseSync } = require('node:sqlite');
const { mkdirSync } = require('node:fs');
const path = require('node:path');
const { safetyFallback } = require('./safety-fallback');
const { categoryIds } = require('./categories');
const { normalize, normalizeLocation } = require('./duplicates');

const DEFAULT_DB_PATH = path.join(__dirname, '..', 'data', 'campus-triage.sqlite');

function openDatabase(filename = DEFAULT_DB_PATH) {
  if (filename !== ':memory:') mkdirSync(path.dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS complaints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      description TEXT NOT NULL,
      location TEXT NOT NULL,
      analysis TEXT,
      analysis_status TEXT NOT NULL CHECK (analysis_status IN ('succeeded', 'failed')),
      created_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved')),
      resolved_at TEXT,
      severity REAL NOT NULL CHECK (severity BETWEEN 0 AND 10),
      urgency REAL NOT NULL CHECK (urgency BETWEEN 0 AND 10),
      impact REAL NOT NULL CHECK (impact BETWEEN 0 AND 10),
      scoring_source TEXT NOT NULL
    );
  `);
  db.exec(`CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, expires_at INTEGER NOT NULL
  )`);
  // Existing milestone databases contain mock analysis. Preserve it and its provenance.
  if (!db.prepare('PRAGMA table_info(complaints)').all().some(column => column.name === 'analysis_mode')) {
    db.exec("ALTER TABLE complaints ADD COLUMN analysis_mode TEXT NOT NULL DEFAULT 'historical'");
  }
  if (!db.prepare('PRAGMA table_info(complaints)').all().some(column => column.name === 'submitted_category')) {
    db.exec("ALTER TABLE complaints ADD COLUMN submitted_category TEXT NOT NULL DEFAULT 'general'");
  }
  for (const [name, type] of [['analysis_model', 'TEXT'], ['analysis_error', 'TEXT'], ['analyzed_at', 'TEXT'], ['analysis_attempts', 'INTEGER NOT NULL DEFAULT 0']]) {
    if (!db.prepare('PRAGMA table_info(complaints)').all().some(column => column.name === name)) db.exec(`ALTER TABLE complaints ADD COLUMN ${name} ${type}`);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ai_rate_limits (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires_at INTEGER NOT NULL);`);
  const fields = [['primary_complaint_id','INTEGER REFERENCES complaints(id)'], ['duplicate_state',"TEXT NOT NULL DEFAULT 'original'"],
    ['duplicate_reason','TEXT'], ['duplicate_error','TEXT'], ['adds_safety_evidence','INTEGER NOT NULL DEFAULT 0'],
    ['normalized_description',"TEXT NOT NULL DEFAULT ''"], ['normalized_location',"TEXT NOT NULL DEFAULT ''"]];
  for (const [name,type] of fields) if (!db.prepare('PRAGMA table_info(complaints)').all().some(column => column.name === name)) db.exec(`ALTER TABLE complaints ADD COLUMN ${name} ${type}`);
  const normalizeRow = db.prepare('UPDATE complaints SET normalized_description=?, normalized_location=? WHERE id=?');
  for (const row of db.prepare("SELECT id,description,location FROM complaints WHERE normalized_description='' OR normalized_location=''").all()) normalizeRow.run(normalize(row.description), normalizeLocation(row.location),row.id);
  const allowedCategories = [...categoryIds,'general'].map(value => `'${value}'`).join(',');
  db.exec(`CREATE INDEX IF NOT EXISTS complaint_exact_match ON complaints(status,normalized_location,normalized_description);
    CREATE INDEX IF NOT EXISTS complaint_primary ON complaints(primary_complaint_id);
    CREATE TRIGGER IF NOT EXISTS complaint_category_insert BEFORE INSERT ON complaints
      WHEN NEW.submitted_category NOT IN (${allowedCategories}) BEGIN SELECT RAISE(ABORT,'Invalid complaint category'); END;
    CREATE TRIGGER IF NOT EXISTS complaint_category_update BEFORE UPDATE OF submitted_category ON complaints
      WHEN NEW.submitted_category NOT IN (${allowedCategories}) BEGIN SELECT RAISE(ABORT,'Invalid complaint category'); END;
    CREATE TRIGGER IF NOT EXISTS complaint_parent_insert BEFORE INSERT ON complaints WHEN NEW.primary_complaint_id IS NOT NULL
      BEGIN SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM complaints p WHERE p.id=NEW.primary_complaint_id AND p.primary_complaint_id IS NULL AND p.status='pending')
        THEN RAISE(ABORT,'Incident must be a pending primary complaint') END; END;
    CREATE TRIGGER IF NOT EXISTS complaint_parent_update BEFORE UPDATE OF primary_complaint_id ON complaints WHEN NEW.primary_complaint_id IS NOT NULL
      BEGIN SELECT CASE WHEN NEW.primary_complaint_id=NEW.id OR NOT EXISTS(SELECT 1 FROM complaints p WHERE p.id=NEW.primary_complaint_id AND p.primary_complaint_id IS NULL AND p.status='pending')
        THEN RAISE(ABORT,'Incident must be a pending primary complaint') END; END;`);
  // Historical student tables/IDs remain inert. Never delete existing records.
  return db;
}

function toComplaint(row) {
  if (!row) return null;
  const analysis = row.analysis === null ? null : JSON.parse(row.analysis);
  const needsReview = row.analysis_status === 'failed'
    || analysis?.needsReview === true || analysis?.possibleSafetyRisk === true;
  return {
    id: row.id, primaryComplaintId: row.primary_complaint_id ?? null, duplicateState: row.duplicate_state ?? 'original',
    duplicateReason: row.duplicate_reason ?? null, duplicateFailure: row.duplicate_error ? JSON.parse(row.duplicate_error) : null,
    addsSafetyEvidence: Boolean(row.adds_safety_evidence), duplicateReviewRequired: row.duplicate_state === 'uncertain',
    submittedCategory: row.submitted_category, description: row.description, location: row.location,
    analysis, analysisStatus: row.analysis_status, analysisMode: row.analysis_mode, analysisModel: row.analysis_model ?? null,
    analysisFailure: row.analysis_error ? JSON.parse(row.analysis_error) : null,
    analyzedAt: row.analyzed_at ?? null, analysisAttempts: row.analysis_attempts ?? 0,
    fallbackAnalysis: row.analysis_status === 'failed' ? safetyFallback(row.description, row.submitted_category) : null,
    analysisError: row.analysis_status === 'failed'
      ? 'Analysis unavailable or invalid; manual review required.' : null,
    needsReview, reviewStatus: needsReview ? 'required' : 'not_required',
    createdAt: row.created_at, status: row.status, resolvedAt: row.resolved_at,
    severity: row.severity, urgency: row.urgency, impact: row.impact,
    scoringSource: row.scoring_source,
  };
}

function insertComplaint(db, complaint) {
  const result = db.prepare(`INSERT INTO complaints
    (description, location, analysis, analysis_status, created_at, severity, urgency, impact, scoring_source, analysis_mode, submitted_category, analysis_error, analyzed_at, analysis_attempts, analysis_model, primary_complaint_id, duplicate_state, duplicate_reason, duplicate_error, adds_safety_evidence, normalized_description, normalized_location)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    complaint.description, complaint.location,
    complaint.analysis === null ? null : JSON.stringify(complaint.analysis),
    complaint.analysisStatus, complaint.createdAt,
    complaint.severity, complaint.urgency, complaint.impact, complaint.scoringSource, complaint.analysisMode ?? 'gemini', complaint.submittedCategory ?? 'other',
    complaint.analysisFailure ? JSON.stringify(complaint.analysisFailure) : null, complaint.analyzedAt ?? null, complaint.analysisAttempts ?? 0, complaint.analysisModel ?? null, complaint.primaryComplaintId ?? null, complaint.duplicateState ?? 'original', complaint.duplicateReason ?? null,
    complaint.duplicateFailure ? JSON.stringify(complaint.duplicateFailure) : null, complaint.addsSafetyEvidence ? 1 : 0, normalize(complaint.description), normalizeLocation(complaint.location),
  );
  return toComplaint(db.prepare('SELECT * FROM complaints WHERE id = ?').get(result.lastInsertRowid));
}

module.exports = { openDatabase, insertComplaint, toComplaint, DEFAULT_DB_PATH };
