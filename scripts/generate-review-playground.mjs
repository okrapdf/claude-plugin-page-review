#!/usr/bin/env node
/**
 * generate-review-playground.mjs
 *
 * Fetches verify data for an OkraPDF document and generates a self-contained
 * HTML review playground matching the web app's visual system (Inter font,
 * slate palette, same overlay / confidence colors).
 *
 * Usage:
 *   node scripts/generate-review-playground.mjs <docId> [--page N] [--sort strategy] [--out file.html]
 *
 * Environment:
 *   OKRA_API_KEY  — API key (fallback: ~/.okra/config.json)
 *   OKRA_API_URL  — API base URL (default: https://api.okrapdf.com)
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

// ── Args ────────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const docId = args.find(a => a.startsWith('doc-'));
if (!docId) {
  console.error('Usage: node scripts/generate-review-playground.mjs <docId> [--page N] [--sort strategy] [--out file.html]');
  console.error('  --sort: tables | confidence | failed | needs_review | entities');
  process.exit(1);
}

const pageFlag = args.indexOf('--page');
const filterPage = pageFlag !== -1 ? parseInt(args[pageFlag + 1], 10) : null;
const sortFlag = args.indexOf('--sort');
const sortStrategy = sortFlag !== -1 ? args[sortFlag + 1] : null;
const outFlag = args.indexOf('--out');
const outFile = outFlag !== -1
  ? args[outFlag + 1]
  : path.join(process.cwd(), `review-${docId}.html`);

// ── API ─────────────────────────────────────────────────────────────────────
const API_BASE = process.env.OKRA_API_URL || 'https://api.okrapdf.com';

function resolveApiKey() {
  if (process.env.OKRA_API_KEY) return process.env.OKRA_API_KEY;
  const configPath = path.join(process.env.HOME, '.okra', 'config.json');
  try {
    const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    if (config.apiKey) return config.apiKey;
  } catch {}
  console.error('No API key found. Set OKRA_API_KEY env var or create ~/.okra/config.json with {"apiKey":"okra_..."}');
  process.exit(1);
}

const apiKey = resolveApiKey();

async function apiFetch(urlPath) {
  const res = await fetch(`${API_BASE}${urlPath}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
  return res.json();
}

console.log(`Fetching verification data for ${docId}...`);
const summary = await apiFetch(`/document/${docId}/verify`);
summary.pages.forEach(p => {
  p.image_url = `${API_BASE}/v1/documents/${docId}/pages/${p.page}/image`;
});

const pagesToReview = filterPage
  ? summary.pages.filter(p => p.page === filterPage)
  : summary.pages;

const pageDetails = [];
for (const pg of pagesToReview) {
  const detail = await apiFetch(`/document/${docId}/verify?page=${pg.page}`);
  detail.image_url = `${API_BASE}/v1/documents/${docId}/pages/${pg.page}/image`;
  pageDetails.push(detail);
  process.stdout.write('.');
}
console.log(` ${pageDetails.length} pages loaded.`);

// ── Sort ────────────────────────────────────────────────────────────────────
if (sortStrategy) {
  const tableDensity = (p) => (p.issues || []).filter(n => ['table', 'row', 'cell'].includes(n.type)).length;
  const sorters = {
    tables:       (a, b) => tableDensity(b) - tableDensity(a),
    confidence:   (a, b) => (a.confidence ?? -1) - (b.confidence ?? -1),
    failed:       (a, b) => (b.failed || 0) - (a.failed || 0),
    needs_review: (a, b) => (b.needs_review || 0) - (a.needs_review || 0),
    entities:     (a, b) => (b.node_count || 0) - (a.node_count || 0),
  };
  const fn = sorters[sortStrategy];
  if (!fn) {
    console.error(`Unknown sort strategy: ${sortStrategy}. Options: ${Object.keys(sorters).join(', ')}`);
    process.exit(1);
  }
  pageDetails.sort(fn);
  console.log(`Sorted by: ${sortStrategy}`);
}

// ── Fetch WS token ──────────────────────────────────────────────────────────
console.log('Fetching WS token...');
const tokenRes = await fetch(`${API_BASE}/v1/tokens/ws`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ resourceId: docId, resourceType: 'document' }),
});
const wsToken = tokenRes.ok ? (await tokenRes.json()).token : null;
if (wsToken) console.log('WS token acquired (2h TTL).');
else console.warn('WS token unavailable — playground will be static-only.');

// ── Generate & write ────────────────────────────────────────────────────────
fs.writeFileSync(outFile, generateHTML(docId, summary, pageDetails, wsToken, API_BASE), 'utf-8');
console.log(`Review playground → ${outFile}`);

// Serve via local HTTP to avoid file:// ORB blocking on cross-origin images
import http from 'http';
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(outFile));
});
server.listen(0, () => {
  const port = server.address().port;
  const url = `http://localhost:${port}`;
  console.log(`Serving at ${url}`);
  try { execSync(`open "${url}"`, { stdio: 'ignore' }); } catch {}
});

// ── HTML Generator ──────────────────────────────────────────────────────────
function generateHTML(docId, summary, pages, wsToken, apiBase) {
  const wsBase = apiBase.replace(/^http/, 'ws');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Review: ${docId}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
/* ── Reset & base ──────────────────────────────────────────────── */
* { margin: 0; padding: 0; box-sizing: border-box; }
:root {
  --slate-50: #f8fafc; --slate-100: #f1f5f9; --slate-200: #e2e8f0;
  --slate-300: #cbd5e1; --slate-400: #94a3b8; --slate-500: #64748b;
  --slate-600: #475569; --slate-700: #334155; --slate-800: #1f2937;
  --slate-900: #111827;
  --green-500: #22c55e; --green-100: #dcfce7;
  --yellow-500: #eab308; --yellow-100: #fef9c3;
  --red-500: #ef4444; --red-100: #fee2e2; --red-700: #b91c1c;
  --blue-500: #3b82f6; --blue-100: #dbeafe;
}
body {
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  background: var(--slate-100); color: var(--slate-800);
  height: 100vh; display: flex; flex-direction: column; overflow: hidden;
}

/* ── Scrollbar ─────────────────────────────────────────────────── */
::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: #e5e7eb; border-radius: 4px; }
::-webkit-scrollbar-thumb:hover { background: #d1d5db; }

/* ── Header ────────────────────────────────────────────────────── */
.header {
  display: flex; align-items: center; gap: 16px;
  padding: 10px 20px; background: #fff; border-bottom: 1px solid var(--slate-200);
  flex-shrink: 0;
}
.header h1 { font-size: 15px; font-weight: 700; color: var(--slate-900); }
.header .meta { color: var(--slate-500); font-size: 12px; }
.nav-btn {
  background: #fff; border: 1px solid var(--slate-200); color: var(--slate-700);
  padding: 5px 12px; border-radius: 8px; cursor: pointer; font-size: 12px;
  font-family: inherit; font-weight: 500;
  transition: all 0.15s;
}
.nav-btn:hover { border-color: var(--blue-500); color: var(--blue-500); }
.nav-btn:disabled { opacity: 0.3; cursor: default; }
.page-indicator { font-size: 13px; font-weight: 600; min-width: 110px; text-align: center; }

.stats { margin-left: auto; display: flex; gap: 14px; font-size: 12px; font-weight: 500; }
.stat { display: flex; align-items: center; gap: 5px; color: var(--slate-600); }
.dot { width: 8px; height: 8px; border-radius: 50%; }
.dot-green { background: var(--green-500); }
.dot-yellow { background: var(--yellow-500); }
.dot-red { background: var(--red-500); }

/* ── Main layout ───────────────────────────────────────────────── */
.main { display: flex; flex: 1; overflow: hidden; }

/* ── Page viewer ───────────────────────────────────────────────── */
.page-viewer {
  flex: 1; overflow: auto; padding: 20px;
  display: flex; justify-content: center; align-items: flex-start;
  background: var(--slate-50);
  scrollbar-gutter: stable;
}
.page-container {
  position: relative; display: inline-block;
  border-radius: 6px; overflow: hidden;
  box-shadow: 0 1px 3px rgba(0,0,0,0.1), 0 1px 2px rgba(0,0,0,0.06);
}
.page-container img {
  display: block; max-height: calc(100vh - 180px); width: auto;
}

.page-badge {
  position: absolute; top: 8px; right: 12px;
  background: rgba(0,0,0,0.7); color: #fff; font-size: 10px;
  padding: 2px 8px; border-radius: 4px; font-weight: 500;
}

/* ── Bbox overlays ─────────────────────────────────────────────── */
.bbox-overlay {
  position: absolute; border: 2px solid var(--yellow-500);
  background: rgba(234,179,8,0.1);
  cursor: pointer; transition: all 0.15s; border-radius: 2px;
}
.bbox-overlay:hover { background: rgba(234,179,8,0.2); }
.bbox-overlay.conf-high { border-color: var(--green-500); background: rgba(34,197,94,0.1); }
.bbox-overlay.conf-high:hover { background: rgba(34,197,94,0.2); }
.bbox-overlay.conf-low { border-color: var(--red-500); background: rgba(239,68,68,0.1); }
.bbox-overlay.conf-low:hover { background: rgba(239,68,68,0.2); }
.bbox-overlay.approved { border-color: var(--green-500); background: rgba(34,197,94,0.15); }
.bbox-overlay.flagged { border-color: var(--red-500); background: rgba(239,68,68,0.15); }
.bbox-overlay.active { box-shadow: 0 0 0 2px var(--blue-500); }
.bbox-label {
  position: absolute; top: -22px; left: 0; font-size: 10px; font-weight: 500;
  background: var(--slate-800); color: #fff; padding: 2px 6px; border-radius: 3px;
  white-space: nowrap; opacity: 0; transition: opacity 0.15s; pointer-events: none;
}
.bbox-overlay:hover .bbox-label { opacity: 1; }

/* ── Entity panel (right sidebar) ──────────────────────────────── */
.entity-panel {
  width: 380px; flex-shrink: 0; border-left: 1px solid var(--slate-200);
  display: flex; flex-direction: column; background: #fff;
}
.panel-header {
  padding: 12px 16px; border-bottom: 1px solid var(--slate-200);
  display: flex; align-items: center; justify-content: space-between;
}
.panel-header h2 { font-size: 13px; font-weight: 600; color: var(--slate-700); }

.filter-pills { display: flex; gap: 4px; flex-wrap: wrap; }
.pill {
  font-size: 11px; padding: 2px 8px; border-radius: 9999px;
  background: var(--slate-100); border: 1px solid var(--slate-200);
  cursor: pointer; color: var(--slate-500); font-weight: 500;
  transition: all 0.15s; font-family: inherit;
}
.pill:hover { border-color: var(--slate-400); color: var(--slate-700); }
.pill.active { background: var(--blue-100); border-color: #93c5fd; color: #1d4ed8; }

.entity-list { flex: 1; overflow-y: auto; padding: 8px; }

.entity-card {
  padding: 10px 12px; margin-bottom: 6px; border-radius: 8px;
  border: 1px solid var(--slate-200); background: #fff;
  cursor: pointer; transition: all 0.15s;
}
.entity-card:hover { border-color: var(--slate-300); box-shadow: 0 1px 3px rgba(0,0,0,0.05); }
.entity-card.selected { border-color: var(--blue-500); background: rgba(59,130,246,0.05); }
.entity-card.verified-card { border-left: 3px solid var(--green-500); }
.entity-card.flagged-card { border-left: 3px solid var(--red-500); }

.entity-type {
  font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px;
  color: var(--slate-400); font-weight: 600; margin-bottom: 3px;
}
.entity-type-badge {
  display: inline-block; font-size: 10px; padding: 1px 6px; border-radius: 9999px;
  font-weight: 500; margin-bottom: 4px;
}
.badge-header { background: #fef3c7; border: 1px solid #fcd34d; color: #d97706; }
.badge-text { background: var(--slate-100); border: 1px solid var(--slate-300); color: var(--slate-600); }
.badge-table { background: #ccfbf1; border: 1px solid #5eead4; color: #0d9488; }
.badge-cell { background: var(--blue-100); border: 1px solid #93c5fd; color: #1d4ed8; }
.badge-row { background: #f3e8ff; border: 1px solid #c4b5fd; color: #7c3aed; }
.badge-figure { background: #ffe4e6; border: 1px solid #fecdd3; color: #e11d48; }

.entity-label { font-size: 13px; font-weight: 600; color: var(--slate-800); margin-bottom: 2px; }
.entity-value {
  font-size: 12px; color: var(--slate-500); line-height: 1.4;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  overflow: hidden; max-width: 330px;
}
.entity-conf {
  font-size: 11px; color: var(--slate-400); margin-top: 2px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.entity-actions { display: flex; gap: 6px; margin-top: 8px; }
.action-btn {
  font-size: 11px; padding: 4px 10px; border-radius: 6px;
  border: 1px solid var(--slate-200); background: #fff;
  cursor: pointer; color: var(--slate-600); font-family: inherit; font-weight: 500;
  transition: all 0.15s;
}
.action-btn.approve:hover { border-color: var(--green-500); color: var(--green-500); background: var(--green-100); }
.action-btn.flag:hover { border-color: var(--red-500); color: var(--red-500); background: var(--red-100); }
.action-btn.active-approve { background: var(--green-500); color: #fff; border-color: var(--green-500); }
.action-btn.active-flag { background: var(--red-500); color: #fff; border-color: var(--red-500); }

.correction-input {
  width: 100%; margin-top: 6px; padding: 6px 8px; font-size: 12px;
  background: #fff; border: 1px solid var(--red-500); border-radius: 6px;
  color: var(--slate-800); outline: none; font-family: inherit;
}
.correction-input::placeholder { color: var(--slate-400); }
.correction-input:focus { border-color: var(--blue-500); box-shadow: 0 0 0 2px rgba(59,130,246,0.15); }

/* ── Bulk actions bar ──────────────────────────────────────────── */
.bulk-bar {
  padding: 10px 16px; border-top: 1px solid var(--slate-200);
  display: flex; gap: 6px; flex-wrap: wrap;
}
.bulk-btn {
  font-size: 11px; padding: 5px 12px; border-radius: 6px;
  border: 1px solid var(--slate-200); cursor: pointer; color: var(--slate-600);
  background: #fff; font-family: inherit; font-weight: 500;
  transition: all 0.15s;
}
.bulk-btn:hover { border-color: var(--blue-500); color: var(--blue-500); }

/* ── Prompt bar (bottom) ───────────────────────────────────────── */
.prompt-bar {
  border-top: 1px solid var(--slate-200); background: #fff; flex-shrink: 0;
}
.prompt-toggle {
  padding: 10px 20px; cursor: pointer; display: flex;
  align-items: center; justify-content: space-between;
  font-size: 12px; font-weight: 500; color: var(--slate-500);
  user-select: none;
}
.prompt-toggle:hover { color: var(--slate-700); }
.prompt-content { padding: 0 20px 14px; display: none; }
.prompt-content.open { display: block; }
.prompt-text {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px; line-height: 1.6;
  background: var(--slate-50); padding: 12px; border-radius: 8px;
  border: 1px solid var(--slate-200); white-space: pre-wrap;
  max-height: 200px; overflow-y: auto; color: var(--slate-700);
}
.copy-btn {
  margin-top: 8px; padding: 6px 16px; font-size: 12px; font-weight: 500;
  background: var(--slate-900); color: #fff; border: none;
  border-radius: 8px; cursor: pointer; font-family: inherit;
  transition: all 0.15s;
}
.copy-btn:hover { background: var(--slate-800); }
.copy-btn.copied { background: var(--green-500); }

/* ── Thumbnail strip ───────────────────────────────────────────── */
.thumb-strip {
  display: flex; gap: 6px; padding: 8px 20px; overflow-x: auto;
  border-top: 1px solid var(--slate-200); background: #fff; flex-shrink: 0;
}
.thumb {
  width: 44px; height: 58px; border: 2px solid var(--slate-200);
  border-radius: 4px; cursor: pointer; overflow: hidden; flex-shrink: 0;
  position: relative; transition: all 0.15s;
}
.thumb img { width: 100%; height: 100%; object-fit: cover; }
.thumb:hover { border-color: var(--slate-400); }
.thumb.active { border-color: var(--blue-500); box-shadow: 0 0 0 1px var(--blue-500); }
.thumb-badge {
  position: absolute; bottom: 1px; right: 1px; font-size: 8px; font-weight: 600;
  padding: 1px 3px; border-radius: 2px; background: rgba(0,0,0,0.6); color: #fff;
}
.thumb-status {
  position: absolute; top: 1px; left: 1px; width: 6px; height: 6px; border-radius: 50%;
}

/* ── Keyboard hint ─────────────────────────────────────────────── */
.kbd-hint {
  position: fixed; bottom: 60px; right: 20px; font-size: 10px;
  color: var(--slate-400); background: #fff; padding: 6px 10px;
  border-radius: 6px; border: 1px solid var(--slate-200);
  box-shadow: 0 1px 3px rgba(0,0,0,0.05);
}
kbd {
  background: var(--slate-100); padding: 1px 5px; border-radius: 3px;
  border: 1px solid var(--slate-300); font-size: 10px; font-family: inherit;
}
/* ── WS status ─────────────────────────────────────────────────── */
.ws-dot {
  display: inline-block; width: 6px; height: 6px; border-radius: 50%;
  margin-right: 4px; vertical-align: middle;
}
.ws-connected .ws-dot { background: var(--green-500); }
.ws-disconnected .ws-dot { background: var(--slate-300); }
.ws-error .ws-dot { background: var(--red-500); }
.entity-card.synced { animation: syncFlash 0.6s ease; }
@keyframes syncFlash {
  0% { box-shadow: 0 0 0 2px var(--green-500); }
  100% { box-shadow: none; }
}
</style>
</head>
<body>

<div class="header">
  <h1>Page Review</h1>
  <span class="meta" id="docMeta"></span>
  <div style="display:flex;align-items:center;gap:6px;">
    <button class="nav-btn" id="prevBtn" onclick="navigate(-1)">&#8592; Prev</button>
    <span class="page-indicator" id="pageIndicator"></span>
    <button class="nav-btn" id="nextBtn" onclick="navigate(1)">Next &#8594;</button>
  </div>
  <div class="stats" id="statsBar"></div>
  <span id="wsStatus" style="font-size:11px;color:var(--slate-400);margin-left:8px;"></span>
</div>

<div class="main">
  <div class="page-viewer" id="pageViewer">
    <div class="page-container" id="pageContainer">
      <img id="pageImage" alt="Page" crossorigin="anonymous" />
      <div class="page-badge" id="pageBadge"></div>
      <div id="bboxLayer"></div>
    </div>
  </div>
  <div class="entity-panel">
    <div class="panel-header">
      <h2 id="panelTitle">Entities</h2>
      <div class="filter-pills" id="filterPills"></div>
    </div>
    <div class="entity-list" id="entityList"></div>
    <div class="bulk-bar">
      <button class="bulk-btn" onclick="bulkApproveAll()">Approve all on page</button>
      <button class="bulk-btn" onclick="bulkApproveHighConf()">Approve conf &ge; 0.9</button>
      <button class="bulk-btn" onclick="resetPage()">Reset page</button>
    </div>
  </div>
</div>

<div class="thumb-strip" id="thumbStrip"></div>

<div class="prompt-bar">
  <div class="prompt-toggle" onclick="togglePrompt()">
    <span>Review Prompt <span id="reviewCount" style="color:var(--blue-500)"></span></span>
    <span id="promptArrow">&#9660;</span>
  </div>
  <div class="prompt-content" id="promptContent">
    <div class="prompt-text" id="promptText"></div>
    <button class="copy-btn" id="copyBtn" onclick="copyPrompt()">Copy to clipboard</button>
  </div>
</div>

<div class="kbd-hint">
  <kbd>&#8592;</kbd><kbd>&#8594;</kbd> navigate &nbsp;
  <kbd>a</kbd> approve all &nbsp;
  <kbd>p</kbd> toggle prompt
</div>

<script>
// ── Data ────────────────────────────────────────────────────────
const DOC_ID = ${JSON.stringify(docId)};
const summary = ${JSON.stringify(summary)};
const pages = ${JSON.stringify(pages)};

// ── State ───────────────────────────────────────────────────────
let currentPageIdx = 0;
let selectedNodeIdx = null;
let activeFilter = 'all';
const decisions = pages.map(p =>
  (p.issues || []).map(() => ({ action: null, correction: null }))
);

// ── Init ────────────────────────────────────────────────────────
document.getElementById('docMeta').textContent =
  DOC_ID + '  \\u00b7  ' + (summary.vendor || 'unknown') + '  \\u00b7  ' + summary.total_pages + ' pages';
renderThumbs();
renderPage();

// ── Navigation ──────────────────────────────────────────────────
function navigate(d) {
  const n = currentPageIdx + d;
  if (n >= 0 && n < pages.length) { currentPageIdx = n; selectedNodeIdx = null; renderPage(); }
}
function goToPage(i) { currentPageIdx = i; selectedNodeIdx = null; renderPage(); }

// ── Render ──────────────────────────────────────────────────────
function renderPage() {
  const pg = pages[currentPageIdx];
  document.getElementById('pageImage').src = pg.image_url;
  document.getElementById('pageBadge').textContent = 'Page ' + pg.page;
  document.getElementById('pageIndicator').textContent = 'Page ' + pg.page + ' of ' + summary.total_pages;
  document.getElementById('prevBtn').disabled = currentPageIdx === 0;
  document.getElementById('nextBtn').disabled = currentPageIdx === pages.length - 1;

  const dec = decisions[currentPageIdx];
  const ap = dec.filter(d => d.action === 'approved').length;
  const fl = dec.filter(d => d.action === 'flagged').length;
  const pe = dec.length - ap - fl;
  document.getElementById('statsBar').innerHTML =
    stat('dot-green', ap + ' approved') + stat('dot-yellow', pe + ' pending') + stat('dot-red', fl + ' flagged');

  renderEntities();
  renderThumbs();
  updatePrompt();
}

function stat(cls, txt) {
  return '<div class="stat"><span class="dot ' + cls + '"></span>' + txt + '</div>';
}

// ── Entity list ─────────────────────────────────────────────────
function renderEntities() {
  const pg = pages[currentPageIdx];
  const issues = pg.issues || [];
  const dec = decisions[currentPageIdx];
  const list = document.getElementById('entityList');

  const types = [...new Set(issues.map(n => n.type))];
  const pills = document.getElementById('filterPills');
  pills.innerHTML = pillHTML('all', 'All', issues.length);
  types.forEach(t => pills.innerHTML += pillHTML(t, t, issues.filter(n => n.type === t).length));

  list.innerHTML = '';
  issues.forEach((node, idx) => {
    if (activeFilter !== 'all' && node.type !== activeFilter) return;
    const d = dec[idx];
    const card = document.createElement('div');
    card.className = 'entity-card' +
      (d.action === 'approved' ? ' verified-card' : '') +
      (d.action === 'flagged' ? ' flagged-card' : '') +
      (selectedNodeIdx === idx ? ' selected' : '');
    card.onclick = () => { selectedNodeIdx = idx; renderEntities(); };

    const badgeCls = ({header:'badge-header',text:'badge-text',table:'badge-table',cell:'badge-cell',row:'badge-row',figure:'badge-figure'})[node.type] || 'badge-text';
    const confStr = node.confidence != null ? (node.confidence * 100).toFixed(0) + '%' : '';

    card.innerHTML =
      '<span class="entity-type-badge ' + badgeCls + '">' + esc(node.type) + '</span>' +
      (confStr ? '<span class="entity-conf"> ' + confStr + '</span>' : '') +
      (node.label ? '<div class="entity-label">' + esc(node.label) + '</div>' : '') +
      (node.value ? '<div class="entity-value">' + esc(node.value) + '</div>' : '') +
      '<div class="entity-actions">' +
        actionBtn(idx, 'approved', '\\u2713 Approve', 'approve') +
        actionBtn(idx, 'flagged', '\\u2717 Flag', 'flag') +
      '</div>' +
      (d.action === 'flagged'
        ? '<input class="correction-input" placeholder="Correction or note..." ' +
          'value="' + escAttr(d.correction || '') + '" ' +
          'oninput="setCorrection(' + idx + ',this.value)" onclick="event.stopPropagation()" />'
        : '');

    list.appendChild(card);
  });

  document.getElementById('panelTitle').textContent = 'Entities \\u00b7 Page ' + pg.page;
}

function pillHTML(key, label, count) {
  return '<span class="pill ' + (activeFilter === key ? 'active' : '') +
    '" onclick="setFilter(\\'' + key + '\\')">' + label + ' (' + count + ')</span>';
}

function actionBtn(idx, action, label, cls) {
  const d = decisions[currentPageIdx][idx];
  const activeCls = d.action === action ? (action === 'approved' ? ' active-approve' : ' active-flag') : '';
  return '<button class="action-btn ' + cls + activeCls +
    '" onclick="event.stopPropagation();setDecision(' + idx + ',\\'' + action + '\\')">' + label + '</button>';
}

function setFilter(f) { activeFilter = f; renderEntities(); }

// ── Decisions ───────────────────────────────────────────────────
function setDecision(idx, action) {
  const d = decisions[currentPageIdx][idx];
  d.action = d.action === action ? null : action;
  if (d.action !== 'flagged') d.correction = null;

  const node = (pages[currentPageIdx].issues || [])[idx];
  if (node && d.action) {
    sendVerifyToServer(
      node.node_id,
      d.action === 'approved',
      d.action === 'flagged' ? (d.correction || 'Flagged for review') : null,
    );
  }

  renderPage();
}
function setCorrection(idx, val) {
  decisions[currentPageIdx][idx].correction = val;
  updatePrompt();
}
function bulkApproveAll() {
  const issues = pages[currentPageIdx].issues || [];
  decisions[currentPageIdx].forEach((d, i) => {
    d.action = 'approved'; d.correction = null;
    if (issues[i]) sendVerifyToServer(issues[i].node_id, true, null);
  });
  renderPage();
}
function bulkApproveHighConf() {
  const issues = pages[currentPageIdx].issues || [];
  decisions[currentPageIdx].forEach((d, i) => {
    if (issues[i].confidence != null && issues[i].confidence >= 0.9) {
      d.action = 'approved'; d.correction = null;
    }
  });
  renderPage();
}
function resetPage() {
  decisions[currentPageIdx].forEach(d => { d.action = null; d.correction = null; });
  selectedNodeIdx = null;
  renderPage();
}

// ── Thumbnails ──────────────────────────────────────────────────
function renderThumbs() {
  const strip = document.getElementById('thumbStrip');
  strip.innerHTML = '';
  pages.forEach((pg, idx) => {
    const dec = decisions[idx];
    const allOk = dec.length > 0 && dec.every(d => d.action === 'approved');
    const hasFlag = dec.some(d => d.action === 'flagged');
    const statusColor = allOk ? 'var(--green-500)' : hasFlag ? 'var(--red-500)' : 'transparent';

    const t = document.createElement('div');
    t.className = 'thumb' + (idx === currentPageIdx ? ' active' : '');
    t.onclick = () => goToPage(idx);
    t.innerHTML =
      '<img src="' + escAttr(pg.image_url) + '" loading="lazy" />' +
      '<span class="thumb-badge">' + pg.page + '</span>' +
      '<span class="thumb-status" style="background:' + statusColor + '"></span>';
    strip.appendChild(t);
  });
}

// ── Prompt ───────────────────────────────────────────────────────
function updatePrompt() {
  const lines = [];
  let totalApproved = 0, totalFlagged = 0;
  const approvePages = [], flagActions = [];

  pages.forEach((pg, pi) => {
    const dec = decisions[pi];
    const issues = pg.issues || [];
    const approved = [], flagged = [];

    dec.forEach((d, i) => {
      if (d.action === 'approved') approved.push(issues[i]);
      if (d.action === 'flagged') flagged.push({ ...issues[i], correction: d.correction });
    });

    if (!approved.length && !flagged.length) return;

    lines.push('## Page ' + pg.page);
    if (approved.length === issues.length) {
      lines.push('All ' + approved.length + ' entities verified correct.');
      approvePages.push(pg.page);
    } else {
      if (approved.length) {
        lines.push('Approved (' + approved.length + '): ' +
          approved.map(n => (n.label || n.type) + (n.value ? ': ' + trunc(n.value, 40) : '')).join('; '));
      }
    }

    flagged.forEach(n => {
      let l = 'FLAG ' + (n.label || n.type);
      if (n.value) l += ' (extracted: "' + trunc(n.value, 50) + '")';
      if (n.correction) l += ' -> correction: "' + n.correction + '"';
      lines.push(l);
      flagActions.push({ page: pg.page, node: n.label || n.type, correction: n.correction });
    });

    lines.push('');
    totalApproved += approved.length;
    totalFlagged += flagged.length;
  });

  if (!lines.length) {
    document.getElementById('promptText').textContent = 'No review decisions yet. Approve or flag entities to generate a prompt.';
  } else {
    lines.unshift('Review for ' + DOC_ID + ':\\n');
    lines.push('---');
    lines.push('Summary: ' + totalApproved + ' approved, ' + totalFlagged + ' flagged');
    if (approvePages.length) {
      lines.push('');
      lines.push('okra verify ' + DOC_ID + ' --approve ' + approvePages.join(','));
    }
    flagActions.forEach(f => {
      lines.push('okra verify ' + DOC_ID + ' --flag ' + f.page + ' --reason "' + (f.correction || f.node + ' needs re-extraction') + '"');
    });
    document.getElementById('promptText').textContent = lines.join('\\n');
  }

  const count = totalApproved + totalFlagged;
  document.getElementById('reviewCount').textContent = count > 0 ? '(' + count + ' decisions)' : '';
}

function togglePrompt() {
  const c = document.getElementById('promptContent');
  c.classList.toggle('open');
  document.getElementById('promptArrow').textContent = c.classList.contains('open') ? '\\u25B2' : '\\u25BC';
}

function copyPrompt() {
  navigator.clipboard.writeText(document.getElementById('promptText').textContent).then(() => {
    const btn = document.getElementById('copyBtn');
    btn.textContent = 'Copied!';
    btn.classList.add('copied');
    setTimeout(() => { btn.textContent = 'Copy to clipboard'; btn.classList.remove('copied'); }, 1500);
  });
}

// ── Keyboard ────────────────────────────────────────────────────
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'ArrowLeft' || e.key === 'h') navigate(-1);
  if (e.key === 'ArrowRight' || e.key === 'l') navigate(1);
  if (e.key === 'a') bulkApproveAll();
  if (e.key === 'p') togglePrompt();
});

// ── WebSocket (live connection to DO) ────────────────────────────
const WS_TOKEN = ${JSON.stringify(wsToken || '')};
let ws = null;
let wsReconnectTimer = null;

function initWebSocket() {
  if (!WS_TOKEN) {
    setWsStatus('disconnected', 'No token (static mode)');
    return;
  }

  const wsUrl = '${wsBase}/document/' + DOC_ID + '?token=' + encodeURIComponent(WS_TOKEN);
  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    setWsStatus('connected', 'Live');
    ws.send(JSON.stringify({ type: 'GET_STATUS' }));
  };

  ws.onmessage = (event) => {
    let data;
    const raw = event.data;

    if (typeof raw === 'string' && raw.startsWith('cf_agent_state:')) {
      try { data = JSON.parse(raw.slice('cf_agent_state:'.length)); } catch { return; }
      handleAgentState(data.state || data);
      return;
    }

    try { data = JSON.parse(raw); } catch { return; }

    if (data.type === 'VERIFY_ACK') {
      console.log('[ws] Verify ack:', data);
      const nodeId = data.nodeId;
      if (nodeId) markSynced(nodeId);
    }
    if (data.type === 'DOCUMENT_STATUS') {
      console.log('[ws] Status:', data);
    }
  };

  ws.onclose = () => {
    setWsStatus('disconnected', 'Disconnected');
    wsReconnectTimer = setTimeout(initWebSocket, 3000);
  };

  ws.onerror = () => {
    setWsStatus('error', 'Connection error');
  };
}

function setWsStatus(state, label) {
  const el = document.getElementById('wsStatus');
  el.className = 'ws-' + state;
  el.innerHTML = '<span class="ws-dot"></span>' + label;
}

function handleAgentState(state) {
  if (state && typeof state.verifiedNodes === 'number') {
    console.log('[ws] Agent state update:', state.verificationPercent + '% verified');
  }
}

function markSynced(nodeId) {
  const cards = document.querySelectorAll('.entity-card');
  const pg = pages[currentPageIdx];
  const issues = pg.issues || [];
  cards.forEach((card, i) => {
    if (issues[i] && issues[i].node_id === nodeId) {
      card.classList.add('synced');
      setTimeout(() => card.classList.remove('synced'), 600);
    }
  });
}

function sendVerifyToServer(nodeId, approved, notes) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({
    type: 'HUMAN_VERIFY',
    nodeId: nodeId,
    approved: approved,
    notes: notes || null,
  }));
  console.log('[ws] Sent HUMAN_VERIFY:', nodeId, approved ? 'approved' : 'flagged');
}

initWebSocket();

// ── Helpers ─────────────────────────────────────────────────────
function esc(s) { return s ? s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;') : ''; }
function escAttr(s) { return s ? s.replace(/"/g,'&quot;') : ''; }
function trunc(s, n) { return s && s.length > n ? s.slice(0, n) + '...' : (s || ''); }
</script>
</body>
</html>`;
}
