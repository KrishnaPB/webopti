/* WebOpti dashboard — vanilla JS + ECharts. All dynamic text uses textContent (XSS-safe). */
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));

const state = {
  siteId: null, scanId: null, scan: null, summary: null,
  pages: [], issues: [], pageFilter: 'all', pageQuery: '',
  sevFilter: '', catFilter: '', issueQuery: '', statusFilter: 'open',
  drawerPageId: null,
};

const fmtBytes = (b) => b == null ? '—' : b >= 1048576 ? (b / 1048576).toFixed(2) + ' MB' : b >= 1024 ? Math.round(b / 1024) + ' KB' : b + ' B';
const fmtMs = (ms) => ms == null ? '—' : ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : Math.round(ms) + ' ms';
const scoreClass = (s) => s == null ? '' : s < 70 ? 'score-bad' : s < 90 ? 'score-mid' : 'score-good';
const statusClass = (s) => s >= 500 ? 's5' : s >= 400 ? 's4' : s >= 300 ? 's3' : 's2';
const pathOf = (u) => { try { const x = new URL(u); return x.pathname + x.search; } catch { return String(u ?? ''); } };

function toast(msg, isErr = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

async function getJson(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

/* ─────────────────── view switching ─────────────────── */
function toggleNav(open) {
  $('#siteNav').classList.toggle('mobile-open', open);
  $('#navToggle').setAttribute('aria-expanded', String(open));
}
$('#navToggle').addEventListener('click', () => toggleNav($('#navToggle').getAttribute('aria-expanded') !== 'true'));
document.addEventListener('keydown', e => { if (e.key === 'Escape') toggleNav(false); });
function setView(name) {
  toggleNav(false);
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
  $$('.nav-btn[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  document.querySelectorAll('a[data-view]').forEach(a => a.classList.toggle('active', a.dataset.view === name));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
$$('.nav-btn[data-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
$$('a[data-view]').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); setView(a.dataset.view); }));

/* ─────────────────── boot ─────────────────── */
init().catch(e => { console.error(e); toast('Failed to load WebOpti data: ' + e.message, true); });

async function init() {
  const health = await getJson('/api/v1/health').catch(() => ({ dialect: null }));
  $('#envChip').textContent = health.dialect === 'mysql' ? 'mysql 8' : health.dialect === 'sqlite' ? 'sqlite · local' : 'database unknown';

  const { sites } = await getJson('/api/v1/sites');
  const demo = sites.find(s => (s.root_url || '').includes('/demo-site/')) || sites[0];
  if (!demo) { toast('No sites yet', true); return; }
  state.siteId = demo.id;
  $('#crumbTitle').textContent = $('#scoreSite').textContent = demo.name;

  const latest = demo.latest_scan;
  if (latest) { state.scanId = latest.id; }
  await loadScan();
  await loadRules();
  wireGlobalSearch();
}

async function loadScan() {
  if (!state.scanId) return;
  const { scan, issue_counts } = await getJson(`/api/v1/scans/${state.scanId}`);
  state.scan = scan;
  state.summary = scan.summary_json || null;
  const { pages } = await getJson(`/api/v1/scans/${state.scanId}/pages`);
  state.pages = pages;
  await loadIssues();

  // crumb + nav
  $('#crumbSub').textContent = `scan #${scan.id} · ${scan.status}${scan.pages_count != null ? ` · ${scan.pages_count} pages` : ''}${state.summary?.scope ? ` · ${state.summary.scope}` : ''}`;
  $('#navPages').textContent = state.pages.length;
  $('#navIssues').textContent = Object.values(issue_counts || {}).reduce((a, b) => a + Number(b), 0) || '0';

  // No stale scan-1 downloads before hydration, including when the database is empty.
  $$('#view-reports [data-report-path]').forEach(a => {
    a.href = a.dataset.reportPath.replace('{id}', String(scan.id));
    a.removeAttribute('aria-disabled');
  });

  const base = window.location.origin + '/api/v1';
  $('#scanApiExamples').textContent = `curl -fsS '${base}/scans/${scan.id}' | jq '.scan.score_composite'

curl -X POST '${base}/sites/${state.siteId}/scans' -H 'Content-Type: application/json' -d '{"maxPages": 500}'

# Use the scanId returned by POST to follow that new scan.
curl -N "${base}/scans/$SCAN_ID/events"`;
  renderKpis(scan, issue_counts);
  renderCategoryBars(scan);
  renderDonut(issue_counts);
  renderTopFixes();
  renderLowPages();
  renderPagesTable();
  renderIssues();

  if (scan.status === 'completed' && state.lastSeenScanId !== state.scanId) {
    $('#heroStrip').hidden = false;
    $('#heroText').textContent = `${scan.pages_count} pages · composite ${scan.score_composite}/100 (grade ${scan.grade}) · ${state.summary?.durationMs ? (state.summary.durationMs / 1000).toFixed(1) + 's' : ''}`;
  }
  state.lastSeenScanId = state.scanId;
  document.body.dataset.scanId = String(scan.id);
}

async function loadIssues() {
  const { issues } = await getJson(`/api/v1/scans/${state.scanId}/issues`);
  state.issues = issues;
}

/* ─────────────────── KPIs & gauge ─────────────────── */
function animateNumber(el, target, suffix = '') {
  const dur = 1100, t0 = performance.now();
  const from = 0;
  function frame(t) {
    const p = Math.min(1, (t - t0) / dur), ease = 1 - Math.pow(2, -8 * p);
    el.textContent = (p === 1 ? target : Math.round(from + (target - from) * ease)) + suffix;
    if (p < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
function renderKpis(scan, issueCounts) {
  animateNumber($('#kpiPages'), scan.pages_count ?? state.pages.length);
  animateNumber($('#kpiCrit'), issueCounts?.critical ?? 0);
  animateNumber($('#kpiWarn'), issueCounts?.warning ?? 0);
  animateNumber($('#kpiNotice'), issueCounts?.notice ?? 0);
  $('#kpiPagesSub').textContent = `${fmtBytes(scan.bytes_total)} transferred · ${scan.requests_total ?? '—'} requests`;
  const composite = scan.score_composite;
  $('#gaugeNum').textContent = composite ?? '—';
  const C = 2 * Math.PI * 52;
  requestAnimationFrame(() => { $('#gaugeArc').style.strokeDashoffset = String(C * (1 - composite / 100)); });
  const chip = $('#gradeChip');
  chip.textContent = 'Grade ' + (scan.grade || '—');
  chip.className = 'grade-chip grade-' + String(scan.grade || 'f').toLowerCase();
  $('#scanMeta').textContent = `scan #${scan.id} · ${scan.finished_at ? new Date(scan.finished_at).toLocaleString() : 'in progress'}`;
}
function renderCategoryBars(scan) {
  const cats = [['performance', 'Performance'], ['technical', 'Technical SEO'], ['onpage', 'On-page SEO'], ['security', 'Security'], ['accessibility', 'Accessibility'], ['best_practices', 'Best practices'], ['content', 'Content'], ['mobile', 'Mobile']];
  const host = $('#categoryBars'); host.textContent = '';
  for (const [key, label] of cats) {
    const v = scan['score_' + key];
    const row = document.createElement('div'); row.className = 'cat-row';
    const name = document.createElement('div'); name.className = 'cat-name'; name.textContent = label;
    const bar = document.createElement('div'); bar.className = 'cat-bar';
    const fill = document.createElement('div'); fill.className = 'cat-fill' + (v < 60 ? ' bad' : v < 80 ? ' warn' : '');
    const val = document.createElement('div'); val.className = 'cat-val'; val.textContent = v ?? '—';
    bar.appendChild(fill); row.append(name, bar, val); host.appendChild(row);
    requestAnimationFrame(() => { fill.style.width = v + '%'; });
  }
}
let donut = null;
function renderDonut(issueCounts) {
  const el = $('#donutChart');
  const data = [
    { value: issueCounts?.critical ?? 0, name: 'Critical', itemStyle: { color: '#f87171' } },
    { value: issueCounts?.warning ?? 0, name: 'Warning', itemStyle: { color: '#fbbf24' } },
    { value: issueCounts?.notice ?? 0, name: 'Notice', itemStyle: { color: '#38bdf8' } },
  ].filter(d => d.value > 0);
  if (window.echarts) {
    donut?.dispose();
    donut = echarts.init(el, null, { renderer: 'canvas' });
    donut.setOption({
      tooltip: { trigger: 'item' },
      series: [{ type: 'pie', radius: ['52%', '82%'], itemStyle: { borderRadius: 8, borderColor: '#121722', borderWidth: 3 }, label: { show: false }, data }],
    });
    window.addEventListener('resize', () => donut?.resize());
  } else { el.textContent = data.map(d => `${d.name}: ${d.value}`).join(' · '); }
  const legend = $('#donutLegend'); legend.textContent = '';
  for (const d of data) {
    const item = document.createElement('div'); item.className = 'legend-item';
    const dot = document.createElement('span'); dot.className = 'legend-dot'; dot.style.background = d.itemStyle.color;
    const txt = document.createElement('span'); txt.textContent = `${d.name}: ${d.value} issues`;
    item.append(dot, txt); legend.appendChild(item);
  }
}
function renderTopFixes() {
  const host = $('#topFixes'); host.textContent = '';
  const fixes = state.summary?.topFixes || [];
  if (!fixes.length) { host.innerHTML = '<div class="empty">No findings — clean scan.</div>'; return; }
  fixes.slice(0, 8).forEach((f, i) => {
    const row = document.createElement('button');
    row.className = 'fix-row'; row.style.width = '100%'; row.style.textAlign = 'left';
    row.innerHTML = `<span class="fix-rank">${String(i + 1).padStart(2, '0')}</span>
      <span class="fix-name"></span>
      <span class="fix-count"></span>`;
    row.querySelector('.fix-name').textContent = f.name;
    const small = document.createElement('small'); small.textContent = `${f.ruleId} · ${f.category} · penalty ${Math.round(f.penalty)}`;
    row.querySelector('.fix-name').appendChild(small);
    row.querySelector('.fix-count').textContent = `×${f.count} ${f.count === 1 ? 'page' : 'pages'}`;
    row.addEventListener('click', () => { setView('issues'); $('#issueSearch').value = f.ruleId; state.issueQuery = f.ruleId; renderIssues(); });
    host.appendChild(row);
  });
}
function renderLowPages() {
  const host = $('#lowPages'); host.textContent = '';
  const low = [...state.pages].sort((a, b) => (a.score_composite ?? 101) - (b.score_composite ?? 101)).slice(0, 6);
  for (const p of low) {
    const row = document.createElement('button');
    row.className = 'fix-row'; row.style.width = '100%'; row.style.textAlign = 'left';
    row.innerHTML = `<span class="score-badge ${scoreClass(p.score_composite)}">${p.score_composite ?? '—'}</span><span class="fix-name"></span><span class="fix-count" style="color:var(--muted);background:var(--panel-3);border-color:var(--border)">${p.issue_count ?? 0} ⚠</span>`;
    row.querySelector('.fix-name').textContent = pathOf(p.url);
    row.addEventListener('click', () => openDrawer(p));
    host.appendChild(row);
  }
}

/* ─────────────────── pages table ─────────────────── */
function pageMatches(p) {
  if (state.pageFilter === '2' && !(p.http_status >= 200 && p.http_status < 300)) return false;
  if (state.pageFilter === '3' && !(p.http_status >= 300 && p.http_status < 400)) return false;
  if (state.pageFilter === '4' && !(p.http_status >= 400 || p.http_status === 0)) return false;
  if (state.pageFilter === 'low' && !((p.score_composite ?? 100) < 90)) return false;
  if (state.pageQuery) {
    const q = state.pageQuery.toLowerCase();
    if (!((p.url || '').toLowerCase().includes(q) || (p.title || '').toLowerCase().includes(q))) return false;
  }
  return true;
}
function renderPagesTable() {
  const tbody = $('#pagesTable'); tbody.textContent = '';
  const rows = state.pages.filter(pageMatches);
  if (!rows.length) { tbody.innerHTML = '<tr><td colspan="7" class="empty">No pages match this filter.</td></tr>'; return; }
  for (const p of rows) {
    const tr = document.createElement('tr'); tr.className = 'clickable'; tr.tabIndex = 0;
    const tdScore = document.createElement('td'); tdScore.innerHTML = `<span class="score-badge ${scoreClass(p.score_composite)}">${p.score_composite ?? '—'}</span>`;
    const tdUrl = document.createElement('td'); tdUrl.innerHTML = `<span class="url-cell" title="${esc(p.url)}"></span>`; tdUrl.firstChild.textContent = pathOf(p.url);
    const tdStatus = document.createElement('td'); tdStatus.innerHTML = `<span class="status-chip ${statusClass(p.http_status ?? 0)}">${p.http_status ?? 'ERR'}</span>`;
    const tdTtfb = document.createElement('td'); tdTtfb.textContent = fmtMs(p.ttfb_ms);
    const tdBytes = document.createElement('td'); tdBytes.textContent = fmtBytes(p.bytes);
    const tdWords = document.createElement('td'); tdWords.textContent = p.word_count ?? '—';
    const tdIssues = document.createElement('td'); tdIssues.textContent = p.issue_count ?? 0;
    tr.append(tdScore, tdUrl, tdStatus, tdTtfb, tdBytes, tdWords, tdIssues);
    tr.addEventListener('click', () => openDrawer(p));
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') openDrawer(p); });
    tbody.appendChild(tr);
  }
}
$$('[data-pagefilter]').forEach(b => b.addEventListener('click', () => { state.pageFilter = b.dataset.pagefilter; $$('[data-pagefilter]').forEach(x => x.classList.toggle('active', x === b)); renderPagesTable(); }));
$('#pageSearch').addEventListener('input', (e) => { state.pageQuery = e.target.value.trim(); renderPagesTable(); });

/* ─────────────────── drawer ─────────────────── */
async function openDrawer(p) {
  state.drawerPageId = p.id;
  $('#drawerUrl').textContent = p.url;
  $('#drawerUrl').title = p.url;
  const ds = $('#drawerScore'); ds.textContent = p.score_composite ?? '—'; ds.className = 'score-badge ' + scoreClass(p.score_composite);
  $('#drawerStatus').textContent = `HTTP ${p.http_status ?? 'ERR'} · TTFB ${fmtMs(p.ttfb_ms)} · ${fmtBytes(p.bytes)}`;
  $('#drawerIndex').textContent = `indexability: ${p.indexability} · depth ${p.depth} · ${p.word_count ?? '—'} words`;
  const dl = $('#drawerMetrics'); dl.textContent = '';
  const rows = [['Path', pathOf(p.url)], ['Fetched', p.fetched_at ? new Date(p.fetched_at).toLocaleString() : '—'], ['Title', p.title || '(missing)']];
  const m = p.measurements;
  if (m) {
    rows.push(['Layout / axe', m.browser], ['Asset sampling', m.resources], ['Mobile Lighthouse lab', m.labStatus], ['Mobile CrUX field (p75)', m.fieldStatus]);
    if (m.axe) rows.push(['axe-core ' + m.axe.version, `${m.axe.violations.length} violated rules · ${m.axe.needsReview.length} require review`]);
    if (m.lab) rows.push(['Lab source / captured', [m.lab.source,m.lab.device,m.lab.capturedAt].filter(Boolean).join(' · ')], ['Lab LCP / FCP / Speed Index', [m.lab.lcpMs,m.lab.fcpMs,m.lab.speedIndexMs].map(fmtMs).join(' / ')], ['Lab CLS', m.lab.cls ?? '—'], ['Lab TBT (not INP)', fmtMs(m.lab.tbtMs)]);
    if (m.field) rows.push(['Field LCP / INP', [m.field.lcpMs,m.field.inpMs].map(fmtMs).join(' / ')], ['Field CLS', m.field.cls ?? '—']);
  } else rows.push(['Extended measurements', 'Not recorded']);
  for (const [k, v] of rows) { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; dl.append(dt, dd); }
  const list = $('#drawerIssues'); list.textContent = 'Loading…';
  $('#pageDrawer').classList.add('open'); $('#pageDrawer').setAttribute('aria-hidden', 'false');
  const { issues } = await getJson(`/api/v1/scans/${state.scanId}/issues?q=${encodeURIComponent(p.url)}`);
  const pageIssues = issues.filter(i => i.page_id === p.id);
  $('#drawerIssueCount').textContent = pageIssues.length;
  list.textContent = '';
  if (!pageIssues.length) { list.innerHTML = '<div class="empty">No issues on this page 🎉</div>'; return; }
  for (const i of pageIssues) {
    const b = document.createElement('button'); b.className = 'fix-row'; b.style.cssText = 'width:100%;text-align:left';
    b.innerHTML = `<span class="sev sev-${i.severity}">${i.severity}</span><span class="fix-name"></span>`;
    b.querySelector('.fix-name').textContent = `${i.rule_id} — ${i.title}`;
    b.addEventListener('click', () => openIssueModal(i.id));
    list.appendChild(b);
  }
}
$('#drawerClose').addEventListener('click', () => { $('#pageDrawer').classList.remove('open'); $('#pageDrawer').setAttribute('aria-hidden', 'true'); });

/* ─────────────────── issues ─────────────────── */
const sevOrder = { critical: 0, warning: 1, notice: 2 };
function filteredIssues() {
  return state.issues.filter(i => {
    if (state.sevFilter && i.severity !== state.sevFilter) return false;
    if (state.catFilter && i.category !== state.catFilter) return false;
    if (state.statusFilter !== 'all' && (i.status || 'open') !== state.statusFilter) return false;
    if (state.issueQuery) { const q = state.issueQuery.toLowerCase(); if (!((i.title || '').toLowerCase().includes(q) || (i.rule_id || '').toLowerCase().includes(q) || (i.page_url || '').toLowerCase().includes(q))) return false; }
    return true;
  });
}
function groupByRule(issues) {
  const map = new Map();
  for (const i of issues) { if (!map.has(i.rule_id)) map.set(i.rule_id, []); map.get(i.rule_id).push(i); }
  return [...map.entries()].sort((a, b) => (sevOrder[a[1][0].severity] - sevOrder[b[1][0].severity]) || b[1].length - a[1].length);
}
function renderIssues() {
  const host = $('#issuesList'); host.textContent = '';
  const issues = filteredIssues();
  if (!issues.length) { host.innerHTML = '<div class="empty">No issues match these filters. 🎉</div>'; return; }
  for (const [ruleId, list] of groupByRule(issues)) {
    const first = list[0];
    const group = document.createElement('div'); group.className = 'issue-group';
    const pages = list.filter(i => i.page_url).length;
    group.innerHTML = `
      <button class="issue-head" aria-expanded="false">
        <svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 6 15 12 9 18"/></svg>
        <span class="sev sev-${first.severity}">${first.severity}</span>
        <span style="font-family:var(--mono);font-size:.7rem;color:var(--muted)">${esc(ruleId)}</span>
        <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(first.title)}</span>
        <span class="fix-count" style="color:var(--muted);background:var(--panel-3);border-color:var(--border)">×${list.length}${pages ? '' : ' · site'}</span>
      </button>
      <div class="issue-body">
        ${list.slice(0, 30).map(i => `<div class="issue-page"><b title="${esc(i.page_url || '')}">${esc(pathOf(i.page_url || 'site-wide'))}</b><button class="btn btn-ghost btn-sm" data-fix="${i.id}">Fix →</button></div>`).join('')}
        ${list.length > 30 ? `<div class="issue-page"><b>…and ${list.length - 30} more</b></div>` : ''}
      </div>`;
    group.querySelector('.issue-head').addEventListener('click', () => { group.classList.toggle('open'); group.querySelector('.issue-head').setAttribute('aria-expanded', group.classList.contains('open')); });
    host.appendChild(group);
  }
  host.querySelectorAll('[data-fix]').forEach(btn => btn.addEventListener('click', () => openIssueModal(Number(btn.dataset.fix))));
}
$$('[data-sevfilter]').forEach(b => b.addEventListener('click', () => { state.sevFilter = b.dataset.sevfilter; $$('[data-sevfilter]').forEach(x => x.classList.toggle('active', x === b)); renderIssues(); }));
$('#issueSearch').addEventListener('input', (e) => { state.issueQuery = e.target.value.trim(); renderIssues(); });
$('#categoryFilter').addEventListener('change', (e) => { state.catFilter = e.target.value; renderIssues(); });

/* populate category filter once issues are loaded */
const originalLoadIssues = loadIssues;
loadIssues = async function () {
  await originalLoadIssues();
  const sel = $('#categoryFilter');
  if (sel.options.length <= 1) {
    const cats = [...new Set(state.issues.map(i => i.category))].sort();
    for (const c of cats) { const o = document.createElement('option'); o.value = c; o.textContent = c.replace('_', ' '); sel.appendChild(o); }
  }
};

/* ─────────────────── issue modal ─────────────────── */
let modalIssueId = null;
async function openIssueModal(issueId) {
  modalIssueId = issueId;
  const { issue } = await getJson(`/api/v1/scans/${state.scanId}/issues/${issueId}`);
  const sev = $('#modalSev'); sev.textContent = issue.severity; sev.className = 'sev sev-' + issue.severity;
  $('#modalRule').textContent = issue.rule_id;
  $('#issueModalTitle').textContent = issue.title;
  const chips = $('#modalChips'); chips.textContent = '';
  const affected = state.issues.filter(i => i.rule_id === issue.rule_id);
  const rec = issue.recommendation;
  const meta = [['Category', issue.category?.replace('_', ' ')], ['Effort', rec?.effort || 'M'], ['Impact', rec?.impact || 'medium'], ['Pages', String(affected.length)], ['Status', issue.status || 'open']];
  for (const [k, v] of meta) { const c = document.createElement('span'); c.className = 'meta-chip'; c.innerHTML = `${k}: <b>${esc(v)}</b>`; chips.appendChild(c); }
  $('#modalEvidence').textContent = JSON.stringify(issue.detail ?? {}, null, 2);
  const ul = $('#modalAffected'); ul.textContent = '';
  for (const i of affected.slice(0, 40)) { const li = document.createElement('li'); li.textContent = i.page_url || 'site-wide'; ul.appendChild(li); }
  $('#modalFixTitle').textContent = rec?.fix_title || 'See documentation';
  const snippets = rec?.snippets || {};
  const tabs = $('#snippetTabs'); tabs.textContent = '';
  const keys = Object.keys(snippets).filter(k => typeof snippets[k] === 'string');
  const code = $('#modalSnippet');
  const renderStack = (stack) => {
    $$('.snippet-tab', tabs).forEach(t => t.classList.toggle('active', t.dataset.stack === stack));
    code.textContent = snippets[stack] || '—';
    const btn = document.createElement('button'); btn.className = 'copy-btn'; btn.textContent = 'Copy';
    btn.addEventListener('click', async () => { await navigator.clipboard.writeText(snippets[stack] || ''); btn.textContent = 'Copied!'; setTimeout(() => (btn.textContent = 'Copy'), 1200); });
    code.appendChild(btn);
  };
  if (keys.length) { keys.forEach(k => { const b = document.createElement('button'); b.className = 'snippet-tab'; b.dataset.stack = k; b.textContent = k; b.addEventListener('click', () => renderStack(k)); tabs.appendChild(b); }); renderStack(keys[0]); }
  else { code.textContent = rec?.snippet || 'No snippet generated for this rule yet — see the fix guidance above.'; }
  $('#issueModal').classList.add('open');
}
$('#modalClose').addEventListener('click', () => $('#issueModal').classList.remove('open'));
$('#issueModal').addEventListener('click', (e) => { if (e.target.id === 'issueModal') e.target.classList.remove('open'); });
$$('#issueModal [data-status-action]').forEach(btn => btn.addEventListener('click', async () => {
  if (modalIssueId == null) return;
  const status = btn.dataset.statusAction;
  try {
    await getJson(`/api/v1/scans/${state.scanId}/issues/${modalIssueId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
    toast(`Issue marked as "${status}"`);
    $('#issueModal').classList.remove('open');
    await loadIssues(); $('#navIssues').textContent = state.issues.length; renderIssues();
  } catch (e) { toast('Update failed: ' + e.message, true); }
}));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('#issueModal').classList.remove('open'); $('#pageDrawer').classList.remove('open'); } });

/* ─────────────────── rules coverage & settings ─────────────────── */
async function loadRules() {
  try {
    const data = await getJson('/api/v1/rules');
    const byCat = {};
    for (const r of data.rules) { (byCat[r.category] ??= { total: 0, impl: 0 }); byCat[r.category].total++; if (r.implemented) byCat[r.category].impl++; }
    const host = $('#ruleCoverage'); host.textContent = '';
    for (const [cat, { total, impl }] of Object.entries(byCat).sort()) {
      const row = document.createElement('div'); row.className = 'rule-cat';
      row.innerHTML = `<span>${cat.replace('_', ' ')}</span><div class="rule-bar"><div class="rule-fill" style="width:${Math.round(100 * impl / total)}%"></div></div><span style="font-family:var(--mono);font-size:.68rem;text-align:right">${impl}/${total}</span>`;
      host.appendChild(row);
    }
    $('#ruleCoverageSummary').textContent = `${data.implemented} of ${data.total} catalog rules implemented in this build. A rule can be supported but not measured on this page. Open its page details for data sources.`;
  } catch (e) { $('#ruleCoverageSummary').textContent = 'Could not load rule catalog.'; }
  try {
    const { site } = await getJson(`/api/v1/sites/${state.siteId}`);
    $('#siteConfig').textContent = JSON.stringify(site.crawl_config, null, 2);
  } catch { $('#siteConfig').textContent = '—'; }
}

/* ─────────────────── rescan demo + SSE ─────────────────── */
$('#rescanDemo').addEventListener('click', async function () {
  toggleNav(false);
  const btn = this; btn.disabled = true;
  try {
    const { scanId } = await getJson(`/api/v1/sites/${state.siteId}/scans`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    toast(`Scan #${scanId} started…`);
    $('#scanPillText').textContent = 'Scanning…';
    const es = new EventSource(`/api/v1/scans/${scanId}/events`);
    es.onmessage = async (ev) => {
      try {
        const evt = JSON.parse(ev.data);
        if (evt.type === 'completed') {
          es.close();
          state.scanId = scanId;
          $('#scanPillText').textContent = 'Live';
          toast(`Scan #${scanId} complete — score ${evt.composite} (${evt.grade})`);
          await loadScan(); btn.disabled = false;
        } else if (evt.type === 'failed') { es.close(); toast('Scan failed: ' + evt.message, true); btn.disabled = false; $('#scanPillText').textContent = 'Live'; }
        else if (evt.type === 'progress') { $('#scanPillText').textContent = `Crawling ${evt.committed}/${evt.budget}`; }
      } catch { /* keep-alive */ }
    };
    es.onerror = () => { $('#scanPillText').textContent = 'Reconnecting…'; }; // EventSource retries on EOF
  } catch (e) { toast('Could not start scan: ' + e.message, true); btn.disabled = false; }
});
$('#heroDismiss').addEventListener('click', () => { $('#heroStrip').hidden = true; });

function wireGlobalSearch() {
  const input = $('#globalSearch');
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && input.value.trim()) { setView('issues'); $('#issueSearch').value = input.value.trim(); state.issueQuery = input.value.trim(); renderIssues(); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); input.focus(); } });
}
