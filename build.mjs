import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

async function build() {
  // 1. Bundle MCP server
  await esbuild.build({
    entryPoints: ['src/server.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outfile: 'dist/server.js',
    banner: {
      js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
    },
  });

  // 2. Bundle browser UI into memory
  const uiResult = await esbuild.build({
    entryPoints: ['src/app.ts'],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2020',
    minify: true,
    write: false,
  });

  const bundledJs = uiResult.outputFiles[0].text;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Context</title>
  <style>
    :root {
      color-scheme: light dark;
    }
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 0;
      background: var(--color-background-primary, #ffffff);
      color: var(--color-text-primary, #1f2328);
      font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
      font-size: 13px;
      line-height: 1.4;
      -webkit-font-smoothing: antialiased;
    }
    .loading {
      padding: 20px;
      color: var(--color-text-secondary, #6b7280);
      font-size: 13px;
    }
    .panel {
      padding: 14px 16px 20px;
      max-width: 440px;
      margin: 0 auto;
    }
    .header-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
      gap: 8px;
    }
    .section-title {
      margin: 0;
      font-size: 13.5px;
      font-weight: 600;
      color: var(--color-text-primary, #1f2328);
    }
    .header-actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .conv-select {
      max-width: 150px;
      font-size: 11px;
      padding: 2px 6px;
      border-radius: 5px;
      border: 1px solid var(--color-border-primary, #e5e7eb);
      background: var(--color-background-secondary, #f9fafb);
      color: var(--color-text-secondary, #4b5563);
      outline: none;
    }
    .icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      border: none;
      border-radius: 5px;
      background: transparent;
      color: var(--color-text-secondary, #6b7280);
      cursor: pointer;
    }
    .icon-btn:hover {
      background: var(--color-background-secondary, #f3f4f6);
      color: var(--color-text-primary, #1f2328);
    }
    .usage-summary {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      margin-bottom: 6px;
    }
    .usage-pct {
      font-size: 14.5px;
      font-weight: 500;
      color: var(--color-text-primary, #1f2328);
    }
    .usage-ratio {
      font-size: 13px;
      color: var(--color-text-secondary, #6b7280);
      font-variant-numeric: tabular-nums;
    }
    .progress-track {
      display: flex;
      width: 100%;
      height: 5px;
      border-radius: 9999px;
      background: var(--color-background-tertiary, #f3f4f6);
      overflow: hidden;
      margin-bottom: 14px;
      gap: 1px;
    }
    .bar-seg {
      height: 100%;
      min-width: 2px;
    }
    .stats-group {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .stats-group.secondary {
      margin-top: 16px;
    }
    .stat-row {
      display: grid;
      grid-template-columns: 10px 1fr auto 44px;
      align-items: center;
      gap: 10px;
      font-size: 13px;
    }
    .swatch {
      width: 10px;
      height: 10px;
      border-radius: 2.5px;
      display: inline-block;
    }
    .row-label {
      color: var(--color-text-secondary, #52525b);
      justify-self: start;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 100%;
    }
    .row-label.dotted {
      border-bottom: 1px dotted var(--color-text-tertiary, #9ca3af);
      cursor: help;
    }
    .stat-val {
      color: var(--color-text-secondary, #52525b);
      font-variant-numeric: tabular-nums;
      text-align: right;
    }
    .stat-pct {
      color: var(--color-text-primary, #1f2328);
      font-variant-numeric: tabular-nums;
      text-align: right;
    }
    .accordions {
      margin-top: 12px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .accordion-btn {
      display: grid;
      grid-template-columns: 12px 1fr auto;
      align-items: center;
      gap: 8px;
      width: 100%;
      padding: 5px 0;
      border: none;
      background: transparent;
      color: var(--color-text-secondary, #52525b);
      font-size: 13px;
      font-family: inherit;
      cursor: pointer;
      text-align: left;
    }
    .accordion-btn:hover {
      color: var(--color-text-primary, #1f2328);
    }
    .chevron {
      display: inline-block;
      font-size: 14px;
      line-height: 1;
      transition: transform 0.15s ease;
      color: var(--color-text-tertiary, #71717a);
      text-align: center;
    }
    .chevron.open {
      transform: rotate(90deg);
    }
    .accordion-count {
      color: var(--color-text-tertiary, #71717a);
      font-variant-numeric: tabular-nums;
    }
    .accordion-body {
      padding: 4px 0 8px 20px;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .sub-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12px;
      color: var(--color-text-secondary, #52525b);
      gap: 8px;
    }
    .sub-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .sub-meta {
      color: var(--color-text-tertiary, #71717a);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .sub-empty {
      font-size: 12px;
      color: var(--color-text-tertiary, #9ca3af);
      padding: 2px 0;
    }
    .divider {
      border: none;
      border-top: 1px solid var(--color-border-primary, #e5e7eb);
      margin: 16px 0;
    }
    .section .section-title {
      margin-bottom: 10px;
    }
    .connectors-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .connector-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 2px 0;
    }
    .connector-left {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .connector-badge {
      width: 20px;
      height: 20px;
      border-radius: 9999px;
      background: var(--color-background-tertiary, #f3f4f6);
      border: 1px solid var(--color-border-primary, #e5e7eb);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      font-weight: 600;
      color: var(--color-text-secondary, #52525b);
    }
    .connector-name {
      font-size: 13px;
      color: var(--color-text-primary, #1f2328);
    }
    .connector-status {
      font-size: 12.5px;
      font-weight: 500;
    }
    .connector-status.connect {
      color: #a16207;
    }
    .connector-status.connected {
      color: var(--color-text-success, #15803d);
    }
    .show-more-btn {
      margin-top: 6px;
      padding: 2px 0;
      border: none;
      background: transparent;
      color: var(--color-text-tertiary, #9ca3af);
      font-family: inherit;
      font-size: 12.5px;
      cursor: pointer;
    }
    .show-more-btn:hover {
      color: var(--color-text-primary, #1f2328);
    }
    .quota-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 10px;
      gap: 8px;
    }
    .quota-title-group {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .tier-badge {
      font-size: 11px;
      font-weight: 500;
      padding: 2px 9px;
      border-radius: 9999px;
      background: rgba(56, 189, 248, 0.14);
      border: 1px solid rgba(56, 189, 248, 0.35);
      color: #0284c7;
    }
    .quota-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .quota-group-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--color-text-primary, #1f2328);
      margin-bottom: 2px;
    }
    .quota-win-block {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .quota-win-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12.5px;
    }
    .quota-win-label {
      color: var(--color-text-primary, #1f2328);
      font-weight: 500;
    }
    .quota-win-time {
      color: var(--color-text-secondary, #6b7280);
      font-weight: 400;
    }
    .quota-win-pct {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--color-text-primary, #1f2328);
      font-variant-numeric: tabular-nums;
      font-weight: 600;
    }
    .quota-dot {
      width: 7px;
      height: 7px;
      border-radius: 9999px;
      display: inline-block;
    }
    .quota-track {
      width: 100%;
      height: 5px;
      border-radius: 9999px;
      background: var(--color-background-tertiary, #e5e7eb);
      overflow: hidden;
    }
    .quota-fill {
      height: 100%;
      border-radius: 9999px;
      transition: width 0.25s ease;
    }
  </style>
</head>
<body>
  <div id="app"><div class="loading">Loading context…</div></div>
  <script>${bundledJs}</script>
</body>
</html>`;

  fs.mkdirSync('dist', { recursive: true });
  fs.writeFileSync(path.join('dist', 'app.html'), html, 'utf8');
  console.log('Built dist/server.js and dist/app.html');
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
