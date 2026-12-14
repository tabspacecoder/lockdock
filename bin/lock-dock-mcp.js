#!/usr/bin/env node
import { startMcpServer } from '../dist/lib/mcp.js';

if (process.platform !== 'darwin') {
  console.error('lock-dock-mcp only runs on macOS.');
  process.exit(1);
}

startMcpServer().catch(err => {
  console.error(err?.message || String(err));
  process.exit(1);
});
