#!/usr/bin/env node
import { runCli } from './lib/cli.js';
if (process.platform !== 'darwin') {
  console.error('\x1b[31m✖ lock-dock only runs on macOS.\x1b[0m');
  process.exit(1);
}
async function main() {
  const args = process.argv.slice(2);
  if (args.length > 0) {
    const exitCode = await runCli(args);
    if (typeof exitCode === 'number') {
      process.exit(exitCode);
    }
    return;
  }
  const {
    startTui
  } = await import('./lib/tui.js');
  startTui();
}
main().catch(err => {
  console.error(err?.message || String(err));
  process.exit(1);
});
