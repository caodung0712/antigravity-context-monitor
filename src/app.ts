import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type { ContextSnapshot } from './collector.js';

const app = new App({ name: 'Context', version: '1.0.0' }, {});

let currentSnapshot: ContextSnapshot | null = null;
let manualConversationId: string | undefined;
let mcpExpanded = false;
let memoryExpanded = false;
let connectorsExpanded = false;

function formatTokens(n: number): string {
  if (n >= 1_000_000) {
    const val = n / 1_000_000;
    return `${Number.isInteger(val) ? val : val.toFixed(1)}M`;
  }
  if (n >= 1_000) {
    const val = n / 1_000;
    return `${val >= 100 || (Number.isInteger(Number(val.toFixed(1))) && val.toFixed(1).endsWith('.0')) ? Math.round(val) : val.toFixed(1)}K`;
  }
  return String(n);
}

function formatResetCountdown(isoTime: string | null): string {
  if (!isoTime) return '—';
  const target = new Date(isoTime).getTime();
  if (Number.isNaN(target)) return '—';
  const diffMs = Math.max(0, target - Date.now());
  const totalMins = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return `Resets in ${days}d ${hours}h`;
  if (hours > 0) return `Resets in ${hours}h ${mins}m`;
  return `Resets in ${mins}m`;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function render(snapshot: ContextSnapshot | null) {
  const root = document.getElementById('app');
  if (!root) return;

  if (!snapshot) {
    root.innerHTML = `<div class="loading">Loading context…</div>`;
    return;
  }

  currentSnapshot = snapshot;
  const limitLabel = formatTokens(snapshot.contextLimit);
  const usedLabel = formatTokens(snapshot.usedTokens);

  const barSegmentsHtml = snapshot.breakdown
    .map((item) => {
      const widthPct = Math.max(0, (item.tokens / snapshot.contextLimit) * 100);
      if (widthPct <= 0.02) return '';
      return `<div class="bar-seg" style="width:${widthPct.toFixed(3)}%;background:${item.color}" title="${escapeHtml(item.label)}: ${formatTokens(item.tokens)}"></div>`;
    })
    .join('');

  const renderRow = (item: ContextSnapshot['breakdown'][number]) => {
    const pctText = item.percent === null ? '—' : `${item.percent.toFixed(1)}%`;
    const labelClass = item.dotted ? 'row-label dotted' : 'row-label';
    const titleAttr = item.tooltip ? ` title="${escapeHtml(item.tooltip)}"` : '';
    return `
      <div class="stat-row"${titleAttr}>
        <span class="swatch" style="background:${item.color}"></span>
        <span class="${labelClass}">${escapeHtml(item.label)}</span>
        <span class="stat-val">${formatTokens(item.tokens)}</span>
        <span class="stat-pct">${pctText}</span>
      </div>
    `;
  };

  const mcpServersHtml = snapshot.mcpServers.length
    ? snapshot.mcpServers
        .map(
          (s) => `
      <div class="sub-row">
        <span class="sub-name">${escapeHtml(s.name)}</span>
        <span class="sub-meta">${s.toolCount} tools · ${formatTokens(s.deferredTokens)}</span>
      </div>`
        )
        .join('')
    : `<div class="sub-empty">No MCP servers cached</div>`;

  const memoryFilesHtml = snapshot.memoryFiles.length
    ? snapshot.memoryFiles
        .map(
          (m) => `
      <div class="sub-row">
        <span class="sub-name" title="${escapeHtml(m.path)}">${escapeHtml(m.name)}</span>
        <span class="sub-meta">${formatTokens(m.tokens)}</span>
      </div>`
        )
        .join('')
    : `<div class="sub-empty">No memory files found</div>`;

  const visibleConnectors = connectorsExpanded
    ? snapshot.connectors
    : snapshot.connectors.slice(0, 3);

  const connectorsHtml = snapshot.connectors.length
    ? visibleConnectors
        .map(
          (c) => `
      <div class="connector-row">
        <div class="connector-left">
          <span class="connector-badge">${escapeHtml(c.letter)}</span>
          <span class="connector-name">${escapeHtml(c.name)}</span>
        </div>
        <span class="connector-status ${c.status}">${c.status === 'connected' ? 'Connected' : 'Connect'}</span>
      </div>`
        )
        .join('')
    : `<div class="sub-empty">No connectors configured</div>`;

  const quotaModels = snapshot.geminiQuota?.models || [];
  const primaryQuota = quotaModels[0];

  const renderQuotaWindow = (
    label: string,
    remainingPct: number | null,
    resetIso: string | null
  ) => {
    const countdown = resetIso
      ? formatResetCountdown(resetIso).replace(/^Resets in /, '')
      : '—';
    const usedPct =
      remainingPct !== null
        ? Math.max(0, Math.min(100, 100 - remainingPct))
        : null;
    const pctText = usedPct !== null ? `${usedPct}% used` : '—';
    const barWidth = usedPct !== null ? usedPct : 0;
    const barColor =
      usedPct === null
        ? '#9ca3af'
        : usedPct >= 90
          ? '#ef4444'
          : usedPct >= 75
            ? '#f59e0b'
            : '#2563eb';

    return `
      <div class="quota-win-block">
        <div class="quota-win-top">
          <span class="quota-win-label">${label} <span class="quota-win-time">· ${escapeHtml(countdown)}</span></span>
          <span class="quota-win-pct"><span class="quota-dot" style="background:${barColor}"></span>${pctText}</span>
        </div>
        <div class="quota-track">
          <div class="quota-fill" style="width:${barWidth}%;background:${barColor}"></div>
        </div>
      </div>
    `;
  };

  const quotaHtml = snapshot.geminiQuota?.error
    ? `<div class="sub-empty">${escapeHtml(snapshot.geminiQuota.error)}</div>`
    : primaryQuota
      ? `
        <div class="quota-group-title">Gemini Models</div>
        ${renderQuotaWindow('5h', primaryQuota.remainingPercent5h, primaryQuota.resetTime5h)}
        ${renderQuotaWindow('Weekly', primaryQuota.remainingPercentWeekly, primaryQuota.resetTimeWeekly)}
      `
      : `<div class="sub-empty">No Gemini quota data</div>`;

  const convOptionsHtml = [
    `<option value="" ${!manualConversationId ? 'selected' : ''}>Auto: ${escapeHtml(snapshot.conversationTitle)}</option>`,
    ...snapshot.conversations.map(
      (c) =>
        `<option value="${escapeHtml(c.id)}" ${manualConversationId === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
    ),
  ].join('');

  root.innerHTML = `
    <div class="panel">
      <div class="header-row">
        <h2 class="section-title">Context</h2>
        <div class="header-actions">
          <select id="conv-select" class="conv-select" title="Auto-follows active conversation, or pick manually">${convOptionsHtml}</select>
          <button id="refresh-btn" class="icon-btn" title="Refresh">
            <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.65"/>
              <path d="M13.5 2.5v2.75h-2.75"/>
            </svg>
          </button>
        </div>
      </div>

      <div class="usage-summary">
        <span class="usage-pct">${snapshot.usedPercent}% used</span>
        <span class="usage-ratio">${usedLabel} / ${limitLabel}</span>
      </div>

      <div class="progress-track">
        ${barSegmentsHtml}
      </div>

      <div class="stats-group">
        ${snapshot.breakdown.map(renderRow).join('')}
      </div>

      <div class="stats-group secondary">
        ${snapshot.secondaryBreakdown.map(renderRow).join('')}
      </div>

      <div class="accordions">
        <button id="toggle-mcp" class="accordion-btn">
          <span class="chevron ${mcpExpanded ? 'open' : ''}">›</span>
          <span class="accordion-label">MCP tools</span>
          <span class="accordion-count">${snapshot.totalMcpTools}</span>
        </button>
        ${mcpExpanded ? `<div class="accordion-body">${mcpServersHtml}</div>` : ''}

        <button id="toggle-memory" class="accordion-btn">
          <span class="chevron ${memoryExpanded ? 'open' : ''}">›</span>
          <span class="accordion-label">Memory files</span>
          <span class="accordion-count">${snapshot.memoryFiles.length}</span>
        </button>
        ${memoryExpanded ? `<div class="accordion-body">${memoryFilesHtml}</div>` : ''}
      </div>

      <hr class="divider" />

      <div class="section">
        <h3 class="section-title">Connectors</h3>
        <div class="connectors-list">
          ${connectorsHtml}
        </div>
        ${
          snapshot.connectors.length > 3
            ? `<button id="toggle-connectors" class="show-more-btn">${connectorsExpanded ? 'Show less' : `See more (${snapshot.connectors.length - 3})`}</button>`
            : ''
        }
      </div>

      <hr class="divider" />

      <div class="section">
        <div class="quota-header">
          <div class="quota-title-group">
            <h3 class="section-title">Quota</h3>
            ${snapshot.geminiQuota?.tierName ? `<span class="tier-badge">${escapeHtml(snapshot.geminiQuota.tierName)}</span>` : ''}
          </div>
          <button id="quota-refresh-btn" class="icon-btn" title="Refresh quota">
            <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.65"/>
              <path d="M13.5 2.5v2.75h-2.75"/>
            </svg>
          </button>
        </div>
        <div class="quota-list">
          ${quotaHtml}
        </div>
      </div>
    </div>
  `;

  document.getElementById('toggle-mcp')?.addEventListener('click', () => {
    mcpExpanded = !mcpExpanded;
    render(currentSnapshot);
  });

  document.getElementById('toggle-memory')?.addEventListener('click', () => {
    memoryExpanded = !memoryExpanded;
    render(currentSnapshot);
  });

  document.getElementById('toggle-connectors')?.addEventListener('click', () => {
    connectorsExpanded = !connectorsExpanded;
    render(currentSnapshot);
  });

  document.getElementById('refresh-btn')?.addEventListener('click', () => {
    void refreshSnapshot();
  });

  document.getElementById('quota-refresh-btn')?.addEventListener('click', () => {
    void refreshSnapshot();
  });

  document.getElementById('conv-select')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    manualConversationId = val || undefined;
    void refreshSnapshot();
  });
}

async function refreshSnapshot() {
  try {
    const res = await app.callServerTool({
      name: 'get_context_snapshot',
      arguments: manualConversationId
        ? { conversationId: manualConversationId }
        : {},
    });
    if (res?.structuredContent) {
      render(res.structuredContent as unknown as ContextSnapshot);
    }
  } catch {
    // ignore transient polling errors
  }
}

app.ontoolinput = () => {
  if (!currentSnapshot) render(null);
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    const snap = result.structuredContent as unknown as ContextSnapshot;
    render(snap);
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init() {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  if (!currentSnapshot) {
    await refreshSnapshot();
  }

  setInterval(() => {
    void refreshSnapshot();
  }, 3000);
}

void init();
