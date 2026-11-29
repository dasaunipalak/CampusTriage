import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

async function api(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(190000),
    headers: { 'Content-Type': 'application/json', ...options.headers } });
  const body = await response.json();
  if (!response.ok) { const error = new Error(body.error || 'The request could not be completed.'); error.status = response.status; throw error; }
  return body;
}
const dateLabel = date => new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function App() {
  const [screen, setScreen] = useState(location.hash === '#admin' ? 'admin' : 'student');
  const [status, setStatus] = useState(null);
  const loadStatus = useCallback(async () => {
    try { setStatus(await api('/api/status')); } catch { /* Per-complaint errors remain visible in the admin queue. */ }
  }, []);
  useEffect(() => { loadStatus(); }, [loadStatus]);
  useEffect(() => {
    const onHash = () => setScreen(location.hash === '#admin' ? 'admin' : 'student');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const analysis = status?.analysis;
  return <>
    <header className="topbar">
      <a href="#student" className="brand" aria-label="CampusTriage home"><span className="brand-mark">ct</span><span>Campus<span className="brand-light">Triage</span><small>CAMPUS MAINTENANCE</small></span></a>
      <nav aria-label="Main navigation"><a href="#student" aria-current={screen === 'student' ? 'page' : undefined}>Student report</a><a href="#admin" aria-current={screen === 'admin' ? 'page' : undefined}>Admin queue</a></nav>
    </header>
    <main>{screen === 'student' ? <Student/> : <AdminAccess onRefresh={loadStatus} activeAnalysis={analysis}/>}</main>
    <footer><span>CampusTriage</span><span>Care for your campus.</span></footer>
  </>;
}

function AdminAccess({ onRefresh, activeAnalysis }) {
  const [admin, setAdmin] = useState(null);
  const [checked, setChecked] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api('/api/auth/admin/me').then(result => { if (active) setAdmin(result.admin); })
      .catch(() => {}).finally(() => { if (active) setChecked(true); });
    return () => { active = false; };
  }, []);
  async function login(event) {
    event.preventDefault(); setBusy(true); setError('');
    try { setAdmin((await api('/api/auth/admin/login', { method: 'POST', body: JSON.stringify({ username, password }) })).admin); setPassword(''); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function logout() {
    setBusy(true); setError('');
    try { await api('/api/auth/admin/logout', { method: 'POST' }); setAdmin(null); }
    catch (e) { if (e.status === 401) setAdmin(null); else setError(e.message); }
    finally { setBusy(false); }
  }
  if (!checked) return <p className="state" role="status">Checking admin access…</p>;
  if (admin) return <>{error && <p className="error" role="alert">{error}</p>}<div className="admin-session"><span>Admin: {admin.username}</span><button className="secondary" disabled={busy} onClick={logout}>Admin logout</button></div><Admin activeAnalysis={activeAnalysis} onRefresh={onRefresh} onUnauthorized={() => setAdmin(null)}/></>;
  return <div className="student-layout"><section className="intro"><p className="eyebrow">CAMPUS OPERATIONS</p><h1>Care for<br/>your campus.</h1><p className="lead">Sign in to review the maintenance queue and resolve complaints.</p></section>
    <section className="form-card"><span className="small-tag">ADMIN DESK</span><h2>Admin login</h2><p>Authorized campus staff only.</p>{error && <p className="error" role="alert">{error}</p>}
      <form onSubmit={login}><label htmlFor="admin-username">Admin username</label><input id="admin-username" autoComplete="username" required value={username} disabled={busy} onChange={e => setUsername(e.target.value)}/><label htmlFor="admin-password">Admin password</label><input id="admin-password" type="password" autoComplete="current-password" required value={password} disabled={busy} onChange={e => setPassword(e.target.value)}/><button className="primary submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in as admin'}</button></form>
    </section></div>;
}

function Student() {
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [locationValue, setLocationValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 3000);
    return () => window.clearTimeout(timer);
  }, [saved]);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError(''); setSaved(false);
    try {
      await api('/complaints', { method: 'POST', body: JSON.stringify({ category, description, location: locationValue }) });
      setSaved(true); setCategory(''); setDescription(''); setLocationValue('');
    } catch (error) { setError(error.name === 'TimeoutError' ? 'The request timed out. Contact the campus team to confirm receipt before retrying.' : error.message); }
    finally { setBusy(false); }
  }
  return <div className="student-layout">
    <section className="intro">
      <p className="eyebrow">A CAMPUS THAT LISTENS</p>
      <h1>Small report.<br/>Better campus.</h1>
      <p className="lead">Tell us what needs attention and where to find it.</p>
      <p className="language-note">Write in English, Hindi or Hinglish.</p>
      <p className="urgent-note">Immediate danger? Contact campus emergency staff directly.</p>
    </section>
    <section className="form-card" aria-labelledby="report-title">
      <h2 id="report-title">Report an issue</h2><p>A few details help us take care of it.</p>
      <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">{saved && <div className="toast"><span aria-hidden="true">✓</span><span>Complaint submitted successfully.</span></div>}</div>
      {error && <p className="error" role="alert">{error}</p>}
      <form onSubmit={submit}>
        <label htmlFor="category">Complaint category</label>
        <select id="category" required value={category} disabled={busy} onChange={e => setCategory(e.target.value)}>
          <option value="" disabled>Select a category</option><option value="electrical">Electrical</option><option value="plumbing">Plumbing</option><option value="infrastructure">Infrastructure</option><option value="cleanliness">Cleanliness</option><option value="internet">Internet / network</option><option value="general">Other / general</option>
        </select>
        <label htmlFor="location">Where is it?</label>
        <input id="location" required maxLength={200} value={locationValue} disabled={busy} onChange={e => setLocationValue(e.target.value)} placeholder="Building, floor, room or nearby landmark"/>
        <label htmlFor="description">Describe the issue</label>
        <textarea id="description" required maxLength={5000} rows={5} value={description} disabled={busy} onChange={e => setDescription(e.target.value)} placeholder="For example: washroom ke socket mein paani ja raha hai…"/>
        <div className="field-meta"><span>{description.length}/5000</span></div>
        <button className="primary submit" disabled={busy || !category || !description.trim() || !locationValue.trim()}>{busy ? 'Submitting…' : 'Submit complaint'}</button>
        <p className="form-footnote">Gemini processes your description externally. Please avoid personal information; email addresses and phone numbers are redacted.</p>
      </form>
    </section>
  </div>;
}

function Admin({ onRefresh, onUnauthorized, activeAnalysis }) {
  const [queue, setQueue] = useState([]);
  const [statistics, setStatistics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [resolving, setResolving] = useState(null);
  const [reanalysing, setReanalysing] = useState(null);
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { const dashboard = await api('/api/admin/dashboard'); setQueue(dashboard.complaints); setStatistics(dashboard.statistics); onRefresh(); }
    catch (error) { if (error.status === 401) { onUnauthorized(); return; } setError(`Could not refresh the queue: ${error.message}`); }
    finally { setLoading(false); }
  }, [onRefresh]);
  useEffect(() => {
    load();
    const timer = window.setInterval(load, 15000);
    const onFocus = () => { if (!document.hidden) load(); };
    window.addEventListener('focus', onFocus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [load]);
  async function resolve(id) {
    setResolving(id); setError(''); setNotice('');
    try {
      await api(`/complaints/${id}/resolve`, { method: 'PATCH' });
      setNotice('Complaint marked as resolved.');
      await load();
    } catch (error) { if (error.status === 401) { onUnauthorized(); return; } setError(`Could not resolve complaint: ${error.message}`); }
    finally { setResolving(null); }
  }
  async function reanalyse(id) {
    setReanalysing(id); setError(''); setNotice('');
    try {
      const result = await api(`/complaints/${id}/reanalyse`, { method: 'POST' });
      setNotice(result.analysisStatus === 'succeeded' ? 'Analysis updated successfully.' : 'Analysis remains unavailable. Non-AI safety fallback and priority review remain active.');
      await load();
    } catch (error) { if (error.status === 401) { onUnauthorized(); return; } setError(`Could not reanalyse complaint: ${error.message}`); }
    finally { setReanalysing(null); }
  }
  return <section className="admin" aria-labelledby="queue-title">
    <div className="queue-heading"><div><p className="eyebrow">CAMPUS OPERATIONS</p><h1 id="queue-title">Attention, in order.</h1></div><button className="secondary" onClick={load} disabled={loading}>Refresh queue</button></div>
    <dl className="dashboard-statistics" aria-label="Complaint statistics">
      <div><dt>Total complaints</dt><dd data-testid="stat-total">{statistics?.total ?? '—'}</dd></div>
      <div><dt>Pending</dt><dd data-testid="stat-pending">{statistics?.pending ?? '—'}</dd></div>
      <div><dt>Resolved</dt><dd data-testid="stat-resolved">{statistics?.resolved ?? '—'}</dd></div>
      <div><dt>Safety concerns</dt><dd data-testid="stat-safety">{statistics?.priorityDistribution.safety ?? '—'}</dd></div>
      <div><dt>Overdue</dt><dd data-testid="stat-overdue">{statistics?.priorityDistribution.overdue ?? '—'}</dd></div>
    </dl>
    {notice && <p className="action-notice" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error} Previously loaded tickets may be out of date.</p>}
    {loading && <p className="state" role="status">Loading the ranked queue…</p>}
    {!loading && !error && queue.length === 0 && <div className="empty"><span className="empty-symbol">✓</span><h2>{statistics?.total === 0 ? 'No complaints have been submitted yet.' : 'No pending complaints.'}</h2><p>{statistics?.total === 0 ? 'Submitted complaints will appear here for review.' : 'All submitted complaints have been resolved.'}</p><a href="#student">Submit a report</a></div>}
    <ol className="queue" aria-label="Ranked pending complaints">{queue.map((complaint, index) => <ComplaintCard key={complaint.id} complaint={complaint} rank={index + 1}
      activeAnalysis={activeAnalysis} disabled={resolving !== null || reanalysing !== null || loading}
      resolving={resolving === complaint.id} reanalysing={reanalysing === complaint.id} onResolve={resolve} onReanalyse={reanalyse}/>)}</ol>
  </section>;
}

// Display-only shortening: the original description and stored analysis are never modified.
function concise(text, max = 90) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const characters = Array.from(clean);
  if (characters.length <= max) return clean;
  const excerpt = characters.slice(0, max).join('');
  const boundary = excerpt.lastIndexOf(' ');
  return (boundary > max * 0.65 ? excerpt.slice(0, boundary) : excerpt).replace(/[.,;:!?]+$/, '') + '…';
}

function ComplaintCard({ complaint, rank, activeAnalysis, disabled, resolving, reanalysing, onResolve, onReanalyse }) {
  const { ranking, analysis, fallbackAnalysis } = complaint;
  const failed = complaint.analysisStatus === 'failed';
  const safety = ranking.tier === 'safety';
  const evidence = analysis?.riskEvidence || fallbackAnalysis?.riskEvidence;
  const retryable = failed || (activeAnalysis && (complaint.analysisMode !== activeAnalysis.mode || (complaint.analysisModel ?? null) !== (activeAnalysis.model ?? null)));
  const classification = { safety: 'Safety concern', 'manual-review': 'Priority review', overdue: 'Overdue · 48+ hours', routine: 'Routine' }[ranking.tier];
  const reason = ranking.tier === 'overdue' ? 'Waiting at least 48 hours; escalated for attention.' : ranking.tier === 'manual-review'
    ? 'Risk is uncertain and needs staff assessment.' : analysis?.priorityReason || (safety ? 'Potential hazard identified in the report; prompt staff review is needed.' : 'Ranked by impact, urgency and time waiting.');
  return <li className={`ticket ${ranking.tier}`} data-testid={`ticket-${complaint.id}`}>
    <div className="rank-number" aria-label={`Queue rank ${rank}`}><small>RANK</small><strong>{String(rank).padStart(2, '0')}</strong></div>
    <article>
      <div className="ticket-top"><span className={`badge ${ranking.tier}`}>{classification}</span><time className="ticket-meta" dateTime={complaint.createdAt}>{dateLabel(complaint.createdAt)}</time></div>
      <h2>{concise(analysis?.summary || complaint.description)}</h2><p className="location">{complaint.location}</p>
      <div className="original-report"><h3>Original report</h3><p>{complaint.description}</p></div>
      {safety && evidence && <p className="hazard-evidence"><strong>Potential hazard</strong> <q>{evidence}</q></p>}
      {failed && <p className="analysis-warning" role="status">AI analysis unavailable. Non-AI safety fallback is active; staff review is required.</p>}
      <div className="priority-summary"><div className="priority-score"><span>Priority score{ranking.provisional ? ' (estimate)' : ''}</span><strong>{ranking.score.toFixed(2)}<small> / 10</small></strong></div><p>{concise(reason, 190)}</p></div>
      <details className="analysis-details">
        <summary>View analysis details</summary>
        <div className="analysis-content">
          <dl className="analysis-factors">
            <div><dt>AI category</dt><dd>{analysis?.category || 'Unavailable'}</dd></div>
            <div><dt>Severity</dt><dd>{complaint.severity} / 10</dd></div>
            <div><dt>Urgency</dt><dd>{complaint.urgency} / 10</dd></div>
            <div><dt>Impact</dt><dd>{complaint.impact} / 10</dd></div>
            <div><dt>Waiting-time contribution</dt><dd>{(ranking.factors.waiting * 0.1).toFixed(2)} points <span className="detail-muted">({ranking.factors.waiting.toFixed(2)} / 10 factor)</span></dd></div>
            <div><dt>Analysis source</dt><dd>{fallbackAnalysis ? 'Non-AI safety fallback' : complaint.analysisMode === 'gemini' ? 'Google Gemini' : 'Previous analysis'}</dd></div>
            {complaint.analysisModel && <div><dt>{failed ? 'Attempted model' : 'Model'}</dt><dd>{complaint.analysisModel}</dd></div>}
          </dl>
          {evidence && <div className="analysis-prose"><h3>Risk evidence</h3><p><q>{evidence}</q></p></div>}
          <div className="analysis-prose"><h3>{analysis ? 'AI assessment' : 'Safety assessment'}</h3><p>{analysis?.priorityReason || fallbackAnalysis?.reason || 'Staff assessment is required.'}</p></div>
          {failed && <div className="analysis-prose failure-details"><h3>Analysis could not be completed</h3><p>{complaint.analysisFailure ? `${complaint.analysisFailure.message} ${complaint.analysisFailure.remediation}` : complaint.analysisError || 'Retry analysis when the service is available.'}</p></div>}
          <div className="analysis-prose"><h3>How the score is calculated</h3><p>40% severity + 30% urgency + 20% impact + 10% waiting time. Safety concerns are reviewed first, followed by uncertain risks and complaints waiting 48 hours or more.</p><p>{ranking.rankReason}</p>{ranking.provisional && <p>Temporary scores are used while AI analysis is unavailable. These are not a completed AI assessment.</p>}</div>
        </div>
      </details>
      <div className="ticket-actions">{retryable && <button className="secondary" aria-label={`Reanalyse complaint ${complaint.id}`} disabled={disabled} onClick={() => onReanalyse(complaint.id)}>{reanalysing ? 'Analysing…' : 'Retry AI analysis'}</button>}
        <button className="resolve" aria-label={`Resolve complaint ${complaint.id}`} disabled={disabled} onClick={() => onResolve(complaint.id)}>{resolving ? 'Resolving…' : 'Mark resolved'}</button></div>
    </article>
  </li>;
}

createRoot(document.getElementById('root')).render(<App/>);
