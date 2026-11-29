import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { collectContextSnapshot } from './collector.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_URI = 'ui://context-monitor/app.html';
const DEFAULT_HTML_PATH = path.resolve(__dirname, '..', 'dist', 'app.html');

function readAppHtml(): string {
  const overridePath = process.env.CONTEXT_MONITOR_HTML;
  const target = overridePath && fs.existsSync(overridePath) ? overridePath : DEFAULT_HTML_PATH;
  try {
    return fs.readFileSync(target, 'utf8');
  } catch {
    return '<!doctype html><html><body><p>Context Monitor UI bundle not found.</p></body></html>';
  }
}

const server = new McpServer(
  {
    name: 'context-monitor',
    version: '1.0.0',
  },
  {
    capabilities: {
      resources: {},
      tools: {},
    },
  }
);

server.registerResource(
  'context-monitor-ui',
  APP_URI,
  {
    title: 'Context Monitor UI',
    description: 'Interactive Antigravity Context & Token Monitor',
    mimeType: 'text/html;profile=mcp-app',
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => ({
    contents: [
      {
        uri: APP_URI,
        mimeType: 'text/html;profile=mcp-app',
        text: readAppHtml(),
      },
    ],
  })
);

server.registerTool(
  'open_context_monitor',
  {
    title: 'Context',
    description:
      'Open the Context Monitor panel showing live token usage, breakdown by category (Messages, Skills, System prompt, MCP tools, Memory files), Connectors, and Outputs.',
    inputSchema: {
      conversationId: z
        .string()
        .optional()
        .describe('Optional conversation ID to inspect (defaults to active/latest).'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Context' },
          { type: 'global', title: 'Context' },
        ],
      },
    },
  },
  async ({ conversationId }) => {
    const snapshot = await collectContextSnapshot(conversationId);
    const pct = snapshot.usedPercent;
    const usedK = (snapshot.usedTokens / 1000).toFixed(1);
    return {
      content: [
        {
          type: 'text',
          text: `Context usage: ${pct}% used (${usedK}K / 1M tokens) for conversation ${snapshot.conversationId || 'current'}.`,
        },
      ],
      structuredContent: snapshot as unknown as Record<string, unknown>,
    };
  }
);

server.registerTool(
  'get_context_snapshot',
  {
    title: 'Get Context Snapshot',
    description: 'Fetch the latest context snapshot for the UI.',
    inputSchema: {
      conversationId: z.string().optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async ({ conversationId }) => {
    const snapshot = await collectContextSnapshot(conversationId);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(snapshot),
        },
      ],
      structuredContent: snapshot as unknown as Record<string, unknown>,
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('context-monitor MCP server error:', err);
  process.exit(1);
});
