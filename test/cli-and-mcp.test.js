import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { resolveDisplay, DockError, ACCESSIBILITY_STEPS } from '../dist/lib/dock.js';
import { runCli } from '../dist/lib/cli.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_ENTRY = path.join(ROOT, 'dist', 'index.js');
const MCP_BIN = path.join(ROOT, 'bin', 'lock-dock-mcp.js');

const SAMPLE_DISPLAYS = [
  {
    id: 1,
    uuid: 'AAAA-1111-SN100',
    name: 'Built-in Retina Display',
    resolution: '1800x1169',
    isPrimary: true,
    retina: true,
    cgX: 0,
    cgY: 0,
    cgW: 1800,
    cgH: 1169,
  },
  {
    id: 2,
    uuid: 'BBBB-2222-SN200',
    name: 'LG UltraWide',
    resolution: '3440x1440',
    isPrimary: false,
    retina: false,
    cgX: 1800,
    cgY: 0,
    cgW: 3440,
    cgH: 1440,
  },
  {
    id: 3,
    uuid: 'CCCC-3333-V10M20',
    name: 'LG Studio',
    resolution: '2560x1440',
    isPrimary: false,
    retina: true,
    cgX: -2560,
    cgY: 0,
    cgW: 2560,
    cgH: 1440,
  },
];

// ─── Unit Tests: resolveDisplay ───────────────────────────────

test('resolveDisplay matches by id, uuid, base uuid, name, primary, and built-in', () => {
  assert.equal(resolveDisplay('1', SAMPLE_DISPLAYS).id, 1);
  assert.equal(resolveDisplay('2', SAMPLE_DISPLAYS).id, 2);
  assert.equal(resolveDisplay('BBBB-2222-SN200', SAMPLE_DISPLAYS).id, 2);
  assert.equal(resolveDisplay('BBBB-2222', SAMPLE_DISPLAYS).id, 2);
  assert.equal(resolveDisplay('lg ultrawide', SAMPLE_DISPLAYS).id, 2);
  assert.equal(resolveDisplay('UltraWide', SAMPLE_DISPLAYS).id, 2);
  assert.equal(resolveDisplay('primary', SAMPLE_DISPLAYS).id, 1);
  assert.equal(resolveDisplay('built-in', SAMPLE_DISPLAYS).id, 1);
});

test('resolveDisplay throws on ambiguous or missing displays', () => {
  assert.throws(
    () => resolveDisplay('LG', SAMPLE_DISPLAYS),
    err => err instanceof DockError && err.code === 'AMBIGUOUS_DISPLAY'
  );
  assert.throws(
    () => resolveDisplay('NonExistent', SAMPLE_DISPLAYS),
    err => err instanceof DockError && err.code === 'DISPLAY_NOT_FOUND'
  );
  assert.throws(
    () => resolveDisplay('1', []),
    err => err instanceof DockError && err.code === 'NO_DISPLAYS'
  );
});

// ─── Unit Tests: runCli with mock dockApi ─────────────────────

test('runCli handles lock Accessibility error (exit 2) and moveOnlyIfDenied fallback (exit 0)', async () => {
  const stdoutLines = [];
  const stderrLines = [];

  const mockApi = {
    DockError,
    getDockStatus: () => ({
      hasHelper: true,
      hasAccessibility: false,
      dockPosition: 'bottom',
      currentDockDisplayId: 1,
      currentDockDisplayName: 'Built-in Retina Display',
      lockActive: false,
      lockState: null,
      displays: SAMPLE_DISPLAYS,
    }),
    lockDockDisplay: (target, { moveOnlyIfDenied }) => {
      if (!moveOnlyIfDenied) {
        throw new DockError('Accessibility required', 'ACCESSIBILITY_REQUIRED', {
          instructions: ACCESSIBILITY_STEPS,
        });
      }
      return {
        ok: true,
        mode: 'moved',
        fallbackUsed: true,
        display: SAMPLE_DISPLAYS[1],
        message: 'Moved once',
      };
    },
    moveDockDisplayOnce: () => ({ ok: true, mode: 'moved', display: SAMPLE_DISPLAYS[1] }),
    unlockDock: ({ resetToPrimary }) => ({
      ok: true,
      unlocked: true,
      resetToPrimary,
      targetName: resetToPrimary ? 'Built-in Retina Display' : null,
      status: { lockActive: false },
    }),
  };

  const deniedCode = await runCli(['lock', 'LG UltraWide', '--json'], {
    dockApi: mockApi,
    stdout: s => stdoutLines.push(s),
    stderr: s => stderrLines.push(s),
  });
  assert.equal(deniedCode, 2);
  const deniedJson = JSON.parse(stderrLines.at(-1));
  assert.equal(deniedJson.ok, false);
  assert.equal(deniedJson.code, 'ACCESSIBILITY_REQUIRED');
  assert.ok(Array.isArray(deniedJson.instructions));

  const fallbackCode = await runCli(['lock', 'LG UltraWide', '--move-only-if-denied', '--json'], {
    dockApi: mockApi,
    stdout: s => stdoutLines.push(s),
    stderr: s => stderrLines.push(s),
  });
  assert.equal(fallbackCode, 0);
  const fallbackJson = JSON.parse(stdoutLines.at(-1));
  assert.equal(fallbackJson.ok, true);
  assert.equal(fallbackJson.mode, 'moved');
  assert.equal(fallbackJson.fallbackUsed, true);

  const unlockCode = await runCli(['unlock', '--reset', '--json'], {
    dockApi: mockApi,
    stdout: s => stdoutLines.push(s),
    stderr: s => stderrLines.push(s),
  });
  assert.equal(unlockCode, 0);
  const unlockJson = JSON.parse(stdoutLines.at(-1));
  assert.equal(unlockJson.unlocked, true);
  assert.equal(unlockJson.resetToPrimary, true);
});

// ─── Integration Tests: CLI Subcommands ───────────────────────

test('CLI subcommands work in non-TTY mode with --json', async () => {
  const help = await execFileAsync(process.execPath, [DIST_ENTRY, '--help']);
  assert.match(help.stdout, /lock-dock mcp/);

  const ver = await execFileAsync(process.execPath, [DIST_ENTRY, '--version']);
  assert.match(ver.stdout.trim(), /^\d+\.\d+\.\d+$/);

  const list = await execFileAsync(process.execPath, [DIST_ENTRY, 'list', '--json']);
  const listJson = JSON.parse(list.stdout);
  assert.equal(listJson.ok, true);
  assert.ok(Array.isArray(listJson.displays) && listJson.displays.length >= 1);

  const status = await execFileAsync(process.execPath, [DIST_ENTRY, 'status', '--json']);
  const statusJson = JSON.parse(status.stdout);
  assert.equal(statusJson.ok, true);
  assert.equal(typeof statusJson.hasAccessibility, 'boolean');
  assert.ok(['bottom', 'left', 'right'].includes(statusJson.dockPosition));

  const move = await execFileAsync(process.execPath, [DIST_ENTRY, 'move', 'primary', '--json']);
  const moveJson = JSON.parse(move.stdout);
  assert.equal(moveJson.ok, true);
  assert.equal(moveJson.mode, 'moved');

  const lockFallback = await execFileAsync(process.execPath, [
    DIST_ENTRY,
    'lock',
    'primary',
    '--move-only-if-denied',
    '--json',
  ]);
  const lockFallbackJson = JSON.parse(lockFallback.stdout);
  assert.equal(lockFallbackJson.ok, true);
  assert.ok(['locked', 'moved'].includes(lockFallbackJson.mode));

  const unlock = await execFileAsync(process.execPath, [DIST_ENTRY, 'unlock', '--json']);
  const unlockJson = JSON.parse(unlock.stdout);
  assert.equal(unlockJson.ok, true);

  await assert.rejects(
    () => execFileAsync(process.execPath, [DIST_ENTRY, 'lock', 'nonexistent-monitor', '--json']),
    err => err.code === 1 && JSON.parse(err.stderr).code === 'DISPLAY_NOT_FOUND'
  );
});

// ─── Integration Tests: MCP Stdio Server ──────────────────────

async function testMcpEntrypoint(commandArgs) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: commandArgs,
    cwd: ROOT,
  });
  const client = new Client({ name: 'lock-dock-test-client', version: '1.0.0' });

  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    const names = tools.map(t => t.name).sort();
    assert.deepEqual(names, [
      'get_dock_status',
      'list_displays',
      'lock_dock',
      'move_dock',
      'unlock_dock',
    ]);

    const listRes = await client.callTool({ name: 'list_displays', arguments: {} });
    assert.notEqual(listRes.isError, true);
    const listData = JSON.parse(listRes.content[0].text);
    assert.equal(listData.ok, true);
    assert.ok(listData.displays.length >= 1);

    const statusRes = await client.callTool({ name: 'get_dock_status', arguments: {} });
    assert.notEqual(statusRes.isError, true);
    const statusData = JSON.parse(statusRes.content[0].text);
    assert.equal(statusData.ok, true);

    const moveRes = await client.callTool({ name: 'move_dock', arguments: { display: 'primary' } });
    assert.notEqual(moveRes.isError, true);
    const moveData = JSON.parse(moveRes.content[0].text);
    assert.equal(moveData.ok, true);
    assert.equal(moveData.mode, 'moved');

    // Without moveOnlyIfDenied: succeeds if Accessibility granted, or returns structured error if denied
    const lockRes = await client.callTool({ name: 'lock_dock', arguments: { display: 'primary' } });
    const lockData = JSON.parse(lockRes.content[0].text);
    if (statusData.hasAccessibility) {
      assert.notEqual(lockRes.isError, true);
      assert.equal(lockData.ok, true);
      assert.equal(lockData.mode, 'locked');
    } else {
      assert.equal(lockRes.isError, true);
      assert.equal(lockData.code, 'ACCESSIBILITY_REQUIRED');
      assert.ok(Array.isArray(lockData.instructions));
    }

    // With moveOnlyIfDenied: true -> always succeeds
    const lockFallbackRes = await client.callTool({
      name: 'lock_dock',
      arguments: { display: 'primary', moveOnlyIfDenied: true },
    });
    assert.notEqual(lockFallbackRes.isError, true);
    const lockFallbackData = JSON.parse(lockFallbackRes.content[0].text);
    assert.equal(lockFallbackData.ok, true);

    const badDisplayRes = await client.callTool({
      name: 'lock_dock',
      arguments: { display: 'nonexistent-display' },
    });
    assert.equal(badDisplayRes.isError, true);

    const unlockRes = await client.callTool({
      name: 'unlock_dock',
      arguments: { resetToPrimary: false },
    });
    assert.notEqual(unlockRes.isError, true);
    const unlockData = JSON.parse(unlockRes.content[0].text);
    assert.equal(unlockData.ok, true);
  } finally {
    await client.close();
  }
}

test('MCP stdio server works via `node dist/index.js mcp`', async () => {
  await testMcpEntrypoint([DIST_ENTRY, 'mcp']);
});

test('MCP stdio server works via `node bin/lock-dock-mcp.js`', async () => {
  await testMcpEntrypoint([MCP_BIN]);
});
