const { randomBytes, createHmac } = require('node:crypto');
const { AnalysisError } = require('./analysis-errors');
function createQuotaGuard(db, { now = () => new Date(), limits = {}, env = process.env } = {}) {
  const read = (key, value) => {
    const number = Number(env[key] || value);
    if (!Number.isInteger(number) || number < 1 || number > 100000) throw new Error(`${key} must be a positive integer.`);
    return number;
  };
  const settings = { perMinute: read('AI_REQUESTS_PER_MINUTE', 5), perDay: read('AI_REQUESTS_PER_DAY', 20),
    perIp: read('AI_REQUESTS_PER_IP_PER_HOUR', 5), maxConcurrent: read('AI_MAX_CONCURRENT', 1), ...limits };
  db.prepare("INSERT OR IGNORE INTO app_settings (key, value) VALUES ('quota_salt', ?)").run(randomBytes(32).toString('hex'));
  const salt = db.prepare("SELECT value FROM app_settings WHERE key = 'quota_salt'").get().value;
  let active = 0;
  function acquire(ip) {
    const time = now().getTime();
    if (active >= settings.maxConcurrent) throw new AnalysisError('quota_budget');
    const address = createHmac('sha256', salt).update(String(ip || 'unknown')).digest('hex');
    const budgets = [['minute', 60000, settings.perMinute], ['day', 86400000, settings.perDay], ['ip:' + address, 3600000, settings.perIp]];
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM ai_rate_limits WHERE expires_at <= ?').run(time);
      const entries = budgets.map(([scope, window, limit]) => ({ key: scope + ':' + Math.floor(time / window), expiry: (Math.floor(time / window) + 1) * window, limit }));
      for (const entry of entries) {
        const used = db.prepare('SELECT hits FROM ai_rate_limits WHERE bucket = ?').get(entry.key)?.hits || 0;
        if (used >= entry.limit) throw new AnalysisError('quota_budget');
      }
      for (const entry of entries) db.prepare('INSERT INTO ai_rate_limits (bucket, hits, expires_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET hits = hits + 1').run(entry.key, entry.expiry);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    active++;
    let released = false;
    return () => { if (!released) { active--; released = true; } };
  }
  return { acquire };
}
module.exports = { createQuotaGuard };
