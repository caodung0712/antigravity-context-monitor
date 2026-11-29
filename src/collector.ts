import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export interface ContextBreakdownItem {
  id: string;
  label: string;
  tokens: number;
  percent: number | null;
  color: string;
  tooltip?: string;
  dotted?: boolean;
}

export interface McpServerSummary {
  name: string;
  toolCount: number;
  deferredTokens: number;
  instructionsTokens: number;
  tools: string[];
}

export interface MemoryFileSummary {
  name: string;
  path: string;
  tokens: number;
  bytes: number;
}

export interface ConnectorSummary {
  id: string;
  name: string;
  letter: string;
  status: 'connected' | 'connect';
  detail?: string;
}

export interface GeminiQuotaItem {
  family: string;
  remainingPercent5h: number | null;
  resetTime5h: string | null;
  remainingPercentWeekly: number | null;
  resetTimeWeekly: string | null;
}

export interface GeminiQuotaSummary {
  tierName: string;
  models: GeminiQuotaItem[];
  error?: string;
}

export interface ConversationOption {
  id: string;
  label: string;
  updatedAt: string;
  model?: string;
}

export interface ContextSnapshot {
  conversationId: string;
  conversationTitle: string;
  isAutoDetected: boolean;
  model: string;
  contextLimit: number;
  usedTokens: number;
  usedPercent: number;
  freeSpaceTokens: number;
  breakdown: ContextBreakdownItem[];
  secondaryBreakdown: ContextBreakdownItem[];
  mcpServers: McpServerSummary[];
  totalMcpTools: number;
  memoryFiles: MemoryFileSummary[];
  connectors: ConnectorSummary[];
  geminiQuota: GeminiQuotaSummary;
  conversations: ConversationOption[];
  updatedAt: string;
}

const HOME = os.homedir();
const GEMINI_DIR = path.join(HOME, '.gemini');
const ANTIGRAVITY_DIR = path.join(GEMINI_DIR, 'antigravity');
const CONFIG_DIR = path.join(GEMINI_DIR, 'config');
const BRAIN_DIR = path.join(ANTIGRAVITY_DIR, 'brain');
const CONVERSATIONS_DIR = path.join(ANTIGRAVITY_DIR, 'conversations');
const PRESENCE_DIR = path.join(ANTIGRAVITY_DIR, 'presence');
const MCP_CACHE_DIR = path.join(ANTIGRAVITY_DIR, 'mcp');

function estimateTokensFromChars(chars: number): number {
  return Math.max(0, Math.round(chars / 4));
}

function safeReadText(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function safeReadDir(dirPath: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
}

function getFileMtimeMs(filePath: string): number {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

function getConversationActivityMtime(convId: string): number {
  return Math.max(
    getFileMtimeMs(path.join(CONVERSATIONS_DIR, `${convId}.db-wal`)),
    getFileMtimeMs(path.join(CONVERSATIONS_DIR, `${convId}.db`)),
    getFileMtimeMs(path.join(PRESENCE_DIR, `${convId}.lock`)),
    getFileMtimeMs(
      path.join(BRAIN_DIR, convId, '.system_generated', 'logs', 'transcript.jsonl')
    ),
    getFileMtimeMs(path.join(BRAIN_DIR, convId))
  );
}

function getRecentConversations(): ConversationOption[] {
  const entries = safeReadDir(BRAIN_DIR).filter(
    (d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'tempmediaStorage'
  );
  const results: Array<ConversationOption & { mtimeMs: number }> = [];

  for (const entry of entries) {
    const convDir = path.join(BRAIN_DIR, entry.name);
    const transcriptPath = path.join(
      convDir,
      '.system_generated',
      'logs',
      'transcript.jsonl'
    );
    const mtimeMs = getConversationActivityMtime(entry.name);
    if (mtimeMs <= 0) continue;

    let model: string | undefined;
    let firstUserPrompt = '';

    if (fs.existsSync(transcriptPath)) {
      const text = safeReadText(transcriptPath);
      const lines = text.split('\n').filter(Boolean);
      for (const line of lines.slice(0, 15)) {
        try {
          const obj = JSON.parse(line);
          if (!firstUserPrompt && obj.type === 'USER_INPUT' && obj.content) {
            firstUserPrompt = String(obj.content)
              .replace(/<\/?USER_REQUEST>/g, '')
              .trim()
              .replace(/\s+/g, ' ')
              .slice(0, 48);
          }
          if (obj.model) {
            model = String(obj.model);
          }
        } catch {
          // ignore malformed lines
        }
      }
    }

    results.push({
      id: entry.name,
      label: firstUserPrompt || entry.name.slice(0, 8),
      updatedAt: new Date(mtimeMs).toISOString(),
      model,
      mtimeMs,
    });
  }

  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results.slice(0, 15).map(({ mtimeMs: _m, ...rest }) => rest);
}

function collectSkillsStats(): { count: number; tokens: number; names: string[] } {
  const skillRoots = [
    path.join(ANTIGRAVITY_DIR, 'builtin', 'skills'),
    path.join(CONFIG_DIR, 'skills'),
  ];

  for (const pluginDir of safeReadDir(path.join(CONFIG_DIR, 'plugins'))) {
    if (pluginDir.isDirectory()) {
      skillRoots.push(path.join(CONFIG_DIR, 'plugins', pluginDir.name, 'skills'));
    }
  }

  const names: string[] = [];
  let totalChars = 0;

  for (const root of skillRoots) {
    for (const entry of safeReadDir(root)) {
      if (!entry.isDirectory()) continue;
      const skillFile = path.join(root, entry.name, 'SKILL.md');
      if (!fs.existsSync(skillFile)) continue;
      names.push(entry.name);
      const content = safeReadText(skillFile);
      const fmMatch = content.match(/^---\s*\n([\s\S]*?)\n---/);
      totalChars += fmMatch ? fmMatch[1].length + 40 : 180;
    }
  }

  return {
    count: names.length,
    tokens: estimateTokensFromChars(totalChars),
    names,
  };
}

function collectMcpStats(): {
  servers: McpServerSummary[];
  totalTools: number;
  activeTokens: number;
  deferredTokens: number;
  instructionsTokens: number;
} {
  const servers: McpServerSummary[] = [];
  let totalTools = 0;
  let deferredChars = 0;
  let instructionsChars = 0;

  for (const entry of safeReadDir(MCP_CACHE_DIR)) {
    if (!entry.isDirectory()) continue;
    const serverDir = path.join(MCP_CACHE_DIR, entry.name);
    const files = safeReadDir(serverDir);
    const tools: string[] = [];
    let serverDeferredChars = 0;
    let serverInstrChars = 0;

    for (const f of files) {
      if (!f.isFile()) continue;
      const fullPath = path.join(serverDir, f.name);
      if (f.name === 'instructions.md') {
        serverInstrChars += safeReadText(fullPath).length;
      } else if (f.name.endsWith('.json')) {
        tools.push(f.name.replace(/\.json$/, ''));
        serverDeferredChars += safeReadText(fullPath).length;
      }
    }

    totalTools += tools.length;
    deferredChars += serverDeferredChars;
    instructionsChars += serverInstrChars;

    servers.push({
      name: entry.name,
      toolCount: tools.length,
      deferredTokens: estimateTokensFromChars(serverDeferredChars),
      instructionsTokens: estimateTokensFromChars(serverInstrChars),
      tools,
    });
  }

  servers.sort((a, b) => b.toolCount - a.toolCount);

  const activeStubChars = totalTools * 110;

  return {
    servers,
    totalTools,
    activeTokens: estimateTokensFromChars(activeStubChars),
    deferredTokens: estimateTokensFromChars(deferredChars),
    instructionsTokens: estimateTokensFromChars(instructionsChars),
  };
}

function collectMemoryFiles(): MemoryFileSummary[] {
  const candidates = [
    { name: 'AGENTS.md (global)', path: path.join(CONFIG_DIR, 'AGENTS.md') },
    { name: 'GEMINI.md (global)', path: path.join(GEMINI_DIR, 'GEMINI.md') },
  ];

  for (const pluginDir of safeReadDir(path.join(CONFIG_DIR, 'plugins'))) {
    if (!pluginDir.isDirectory()) continue;
    const rulesFile = path.join(
      CONFIG_DIR,
      'plugins',
      pluginDir.name,
      'rules',
      'AGENTS.md'
    );
    if (fs.existsSync(rulesFile)) {
      candidates.push({
        name: `${pluginDir.name}/AGENTS.md`,
        path: rulesFile,
      });
    }
  }

  const results: MemoryFileSummary[] = [];
  for (const c of candidates) {
    if (!fs.existsSync(c.path)) continue;
    try {
      const stat = fs.statSync(c.path);
      const text = safeReadText(c.path);
      results.push({
        name: c.name,
        path: c.path,
        bytes: stat.size,
        tokens: estimateTokensFromChars(text.length),
      });
    } catch {
      // ignore
    }
  }
  return results;
}

function collectConnectors(): ConnectorSummary[] {
  const connectors: ConnectorSummary[] = [];
  const seen = new Set<string>();

  const mcpConfigPath = path.join(CONFIG_DIR, 'mcp_config.json');
  if (fs.existsSync(mcpConfigPath)) {
    try {
      const parsed = JSON.parse(safeReadText(mcpConfigPath));
      const servers = parsed?.mcpServers ?? {};
      for (const name of Object.keys(servers)) {
        seen.add(name.toLowerCase());
        connectors.push({
          id: name,
          name: name.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
          letter: name.charAt(0).toUpperCase(),
          status: 'connected',
          detail: 'MCP Server',
        });
      }
    } catch {
      // ignore
    }
  }

  for (const entry of safeReadDir(path.join(CONFIG_DIR, 'plugins'))) {
    if (!entry.isDirectory()) continue;
    const pluginJsonPath = path.join(CONFIG_DIR, 'plugins', entry.name, 'plugin.json');
    if (!fs.existsSync(pluginJsonPath)) continue;
    try {
      const manifest = JSON.parse(safeReadText(pluginJsonPath));
      const name = manifest.displayName || manifest.name || entry.name;
      if (seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      connectors.push({
        id: entry.name,
        name: name.charAt(0).toUpperCase() + name.slice(1),
        letter: name.charAt(0).toUpperCase(),
        status: manifest.disabled ? 'connect' : 'connected',
        detail: 'Plugin',
      });
    } catch {
      // ignore
    }
  }

  for (const entry of safeReadDir(MCP_CACHE_DIR)) {
    if (!entry.isDirectory()) continue;
    const raw = entry.name;
    const clean = raw.replace(/_cloudflare$/, '').replace(/-mcp$/, '');
    if (seen.has(clean.toLowerCase()) || seen.has(raw.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    connectors.push({
      id: raw,
      name: clean.charAt(0).toUpperCase() + clean.slice(1),
      letter: clean.charAt(0).toUpperCase(),
      status: 'connect',
      detail: 'MCP Connector',
    });
  }

  return connectors;
}

function discoverLiveLsEndpoint(): { address: string; csrfToken: string } | null {
  if (process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) {
    return {
      address: process.env.ANTIGRAVITY_LS_ADDRESS,
      csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN,
    };
  }

  const daemonDir = path.join(ANTIGRAVITY_DIR, 'daemon');
  const candidates: Array<{ httpPort: number; csrfToken: string; mtimeMs: number }> = [];

  for (const entry of safeReadDir(daemonDir)) {
    if (!entry.isFile() || !entry.name.startsWith('hub_') || !entry.name.endsWith('.json')) {
      continue;
    }
    const fullPath = path.join(daemonDir, entry.name);
    try {
      const info = JSON.parse(safeReadText(fullPath)) as {
        pid?: number;
        httpPort?: number;
        csrfToken?: string;
      };
      if (!info.pid || !info.httpPort || !info.csrfToken) continue;
      // Check if process is alive
      try {
        process.kill(info.pid, 0);
      } catch {
        continue;
      }
      candidates.push({
        httpPort: info.httpPort,
        csrfToken: info.csrfToken,
        mtimeMs: getFileMtimeMs(fullPath),
      });
    } catch {
      // ignore malformed hub file
    }
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (candidates.length > 0) {
    return {
      address: `127.0.0.1:${candidates[0].httpPort}`,
      csrfToken: candidates[0].csrfToken,
    };
  }
  return null;
}

async function fetchGeminiQuota(): Promise<GeminiQuotaSummary> {
  const endpoint = discoverLiveLsEndpoint();
  if (!endpoint) {
    return { tierName: '', models: [], error: 'Antigravity Language Server not found' };
  }

  const headers = {
    'Content-Type': 'application/json',
    'x-codeium-csrf-token': endpoint.csrfToken,
  };

  try {
    const [summaryRes, statusRes] = await Promise.all([
      fetch(
        `http://${endpoint.address}/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`,
        { method: 'POST', headers, body: '{}', signal: AbortSignal.timeout(2500) }
      ),
      fetch(
        `http://${endpoint.address}/exa.language_server_pb.LanguageServerService/GetUserStatus`,
        { method: 'POST', headers, body: '{}', signal: AbortSignal.timeout(2500) }
      ).catch(() => null),
    ]);

    if (!summaryRes.ok) {
      return { tierName: '', models: [], error: `LS HTTP ${summaryRes.status}` };
    }

    const summaryData = (await summaryRes.json()) as {
      response?: {
        groups?: Array<{
          displayName?: string;
          buckets?: Array<{
            bucketId?: string;
            window?: string;
            remainingFraction?: number;
            resetTime?: string;
          }>;
        }>;
      };
    };

    let tierName = '';
    if (statusRes && statusRes.ok) {
      try {
        const statusData = (await statusRes.json()) as {
          userStatus?: { userTier?: { name?: string } };
        };
        tierName = statusData.userStatus?.userTier?.name || '';
      } catch {
        // ignore tier parse error
      }
    }

    const geminiGroup = summaryData.response?.groups?.find((g) =>
      /gemini/i.test(g.displayName || '')
    );

    if (!geminiGroup?.buckets?.length) {
      return { tierName, models: [] };
    }

    const bucket5h = geminiGroup.buckets.find(
      (b) => b.window === '5h' || b.bucketId === 'gemini-5h'
    );
    const bucketWeekly = geminiGroup.buckets.find(
      (b) => b.window === 'weekly' || b.bucketId === 'gemini-weekly'
    );

    return {
      tierName,
      models: [
        {
          family: geminiGroup.displayName || 'Gemini Models',
          remainingPercent5h:
            typeof bucket5h?.remainingFraction === 'number'
              ? Math.round(bucket5h.remainingFraction * 100)
              : null,
          resetTime5h: bucket5h?.resetTime || null,
          remainingPercentWeekly:
            typeof bucketWeekly?.remainingFraction === 'number'
              ? Math.round(bucketWeekly.remainingFraction * 100)
              : null,
          resetTimeWeekly: bucketWeekly?.resetTime || null,
        },
      ],
    };
  } catch (err) {
    return {
      tierName: '',
      models: [],
      error: err instanceof Error ? err.message : 'Unable to reach Antigravity LS',
    };
  }
}

function parseTranscriptTokens(conversationId: string): {
  model: string;
  latestInputTokens: number;
  latestOutputTokens: number;
  estimatedTranscriptTokens: number;
} {
  const transcriptPath = path.join(
    BRAIN_DIR,
    conversationId,
    '.system_generated',
    'logs',
    'transcript.jsonl'
  );
  let model = 'gemini-4-hydrogen-medium';
  let latestInputTokens = 0;
  let latestOutputTokens = 0;
  let totalContentChars = 0;

  if (!fs.existsSync(transcriptPath)) {
    return { model, latestInputTokens, latestOutputTokens, estimatedTranscriptTokens: 0 };
  }

  const lines = safeReadText(transcriptPath).split('\n').filter(Boolean);
  for (const line of lines) {
    try {
      const step = JSON.parse(line);
      if (step.model) model = String(step.model);
      if (typeof step.input_tokens === 'number' && step.input_tokens > 0) {
        latestInputTokens = step.input_tokens;
      }
      if (typeof step.output_tokens === 'number' && step.output_tokens > 0) {
        latestOutputTokens = step.output_tokens;
      }
      if (typeof step.content === 'string') {
        totalContentChars += step.content.length;
      }
    } catch {
      // ignore
    }
  }

  return {
    model,
    latestInputTokens,
    latestOutputTokens,
    estimatedTranscriptTokens: estimateTokensFromChars(totalContentChars),
  };
}

export async function collectContextSnapshot(
  requestedConvId?: string
): Promise<ContextSnapshot> {
  const conversations = getRecentConversations();
  const isAutoDetected = !requestedConvId;
  const conversationId = requestedConvId || conversations[0]?.id || '';
  const activeConv = conversations.find((c) => c.id === conversationId);

  const skills = collectSkillsStats();
  const mcp = collectMcpStats();
  const memoryFiles = collectMemoryFiles();
  const connectors = collectConnectors();
  const geminiQuota = await fetchGeminiQuota();

  const transcript = conversationId
    ? parseTranscriptTokens(conversationId)
    : {
        model: 'gemini-4-hydrogen-medium',
        latestInputTokens: 0,
        latestOutputTokens: 0,
        estimatedTranscriptTokens: 0,
      };

  const contextLimit = 1_000_000;
  const memoryTokens = memoryFiles.reduce((acc, f) => acc + f.tokens, 0);

  const measurableOverhead =
    skills.tokens + mcp.activeTokens + memoryTokens + mcp.instructionsTokens;

  const totalModelTokens =
    transcript.latestInputTokens > 0
      ? transcript.latestInputTokens + transcript.latestOutputTokens
      : measurableOverhead + transcript.estimatedTranscriptTokens;

  const messageTokens = Math.max(
    transcript.estimatedTranscriptTokens,
    totalModelTokens - measurableOverhead
  );

  const usedTokens = messageTokens + measurableOverhead;
  const freeSpaceTokens = Math.max(0, contextLimit - usedTokens);

  const pct = (tokens: number) =>
    Number(((tokens / contextLimit) * 100).toFixed(1));

  const breakdown: ContextBreakdownItem[] = [
    {
      id: 'messages',
      label: 'Messages',
      tokens: messageTokens,
      percent: pct(messageTokens),
      color: '#2563eb',
    },
    {
      id: 'skills',
      label: 'Skills',
      tokens: skills.tokens,
      percent: pct(skills.tokens),
      color: '#f97316',
      dotted: true,
      tooltip: `${skills.count} skills loaded (${skills.names.slice(0, 6).join(', ')}${skills.names.length > 6 ? '…' : ''})`,
    },
    {
      id: 'mcp_tools',
      label: 'MCP tools',
      tokens: mcp.activeTokens,
      percent: pct(mcp.activeTokens),
      color: '#eab308',
      dotted: true,
      tooltip: `${mcp.totalTools} lazy-loaded MCP tool stubs across ${mcp.servers.length} servers`,
    },
    {
      id: 'memory_files',
      label: 'Memory files',
      tokens: memoryTokens,
      percent: pct(memoryTokens),
      color: '#737373',
      dotted: true,
      tooltip: `${memoryFiles.length} memory/rule files (${memoryFiles.map((m) => m.name).join(', ') || 'none'})`,
    },
    {
      id: 'mcp_instructions',
      label: 'MCP server instructions',
      tokens: mcp.instructionsTokens,
      percent: pct(mcp.instructionsTokens),
      color: '#737373',
      dotted: true,
      tooltip: 'Server-level instructions.md loaded into context',
    },
  ];

  const secondaryBreakdown: ContextBreakdownItem[] = [
    {
      id: 'free_space',
      label: 'Free space',
      tokens: freeSpaceTokens,
      percent: pct(freeSpaceTokens),
      color: '#f4f4f5',
    },
    {
      id: 'mcp_tools_deferred',
      label: 'MCP tools (deferred)',
      tokens: mcp.deferredTokens,
      percent: null,
      color: '#d4d4d8',
    },
  ];

  return {
    conversationId,
    conversationTitle: activeConv?.label || conversationId.slice(0, 8) || 'Active',
    isAutoDetected,
    model: transcript.model,
    contextLimit,
    usedTokens,
    usedPercent: Math.min(100, Math.round((usedTokens / contextLimit) * 100)),
    freeSpaceTokens,
    breakdown,
    secondaryBreakdown,
    mcpServers: mcp.servers,
    totalMcpTools: mcp.totalTools,
    memoryFiles,
    connectors,
    geminiQuota,
    conversations,
    updatedAt: new Date().toISOString(),
  };
}
