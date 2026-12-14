import * as defaultDockApi from './dock.js';

export const HELP_TEXT = `lock-dock — Lock the macOS Dock to a chosen monitor

Usage:
  lock-dock                         Launch interactive TUI
  lock-dock list [--json]           List connected displays
  lock-dock status [--json]         Show Dock, lock, and Accessibility status
  lock-dock lock <display> [opts]   Lock Dock to a display (ID, UUID, name, "primary", "built-in")
  lock-dock move <display> [--json] Move Dock once without background edge lock
  lock-dock unlock [--reset] [--json]
                                    Stop active edge lock (and optionally move to built-in/primary)
  lock-dock mcp                     Start MCP stdio server for AI agents
  lock-dock --help | -h             Show this help
  lock-dock --version | -v          Show version

Options:
  --json                            Output machine-readable JSON
  --move-only-if-denied             On lock: move once if Accessibility permission is not granted
  --reset                           On unlock: move Dock back to built-in/primary display
`;

function parseFlags(args) {
  const flags = new Set();
  const positional = [];
  for (const arg of args) {
    if (arg.startsWith('-')) flags.add(arg);
    else positional.push(arg);
  }
  return { flags, positional };
}

function formatDisplaysText(status) {
  if (status.displays.length === 0) return 'No displays found.';
  return status.displays
    .map((d, i) => {
      const tags = [];
      if (d.isPrimary) tags.push('primary');
      if (d.retina) tags.push('Retina');
      if (status.lockActive && status.lockState?.displayId === d.id) tags.push('locked');
      else if (status.currentDockDisplayId === d.id) tags.push('dock');
      const suffix = tags.length ? ` [${tags.join(', ')}]` : '';
      return `[${i + 1}] id=${d.id ?? '?'} ${d.name} (${d.resolution})${suffix}`;
    })
    .join('\n');
}

function formatStatusText(status) {
  const lines = [
    `Lock:          ${status.lockActive && status.lockState ? `locked to ${status.lockState.displayName} (pid ${status.lockState.pid})` : 'unlocked (follows cursor)'}`,
    `Current Dock:  ${status.currentDockDisplayName ?? 'unknown (requires Accessibility)'}`,
    `Dock edge:     ${status.dockPosition}`,
    `Accessibility: ${status.hasAccessibility ? 'granted' : 'not granted'}`,
    `Displays:      ${status.displays.length}`,
  ];
  return lines.join('\n');
}

export async function runCli(
  argv,
  {
    dockApi = defaultDockApi,
    startMcp = async () => {
      const { startMcpServer } = await import('./mcp.js');
      return startMcpServer(dockApi);
    },
    version = '1.0.0',
    stdout = s => process.stdout.write(s + '\n'),
    stderr = s => process.stderr.write(s + '\n'),
  } = {}
) {
  const [rawCmd, ...rest] = argv;
  const cmd = rawCmd || '';
  const { flags, positional } = parseFlags(rest);
  const asJson = flags.has('--json');

  if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    stdout(HELP_TEXT.trimEnd());
    return 0;
  }

  if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
    if (asJson) stdout(JSON.stringify({ name: 'lock-dock', version }));
    else stdout(version);
    return 0;
  }

  if (cmd === 'mcp' || cmd === '--mcp') {
    await startMcp();
    return null; // keep stdio server running
  }

  try {
    if (cmd === 'list') {
      const status = dockApi.getDockStatus();
      if (asJson) {
        stdout(JSON.stringify({
          ok: true,
          displays: status.displays,
          dockPosition: status.dockPosition,
          currentDockDisplayId: status.currentDockDisplayId,
          currentDockDisplayName: status.currentDockDisplayName,
          lockActive: status.lockActive,
          lockState: status.lockState,
        }));
      } else {
        stdout(formatDisplaysText(status));
      }
      return 0;
    }

    if (cmd === 'status') {
      const status = dockApi.getDockStatus();
      if (asJson) stdout(JSON.stringify({ ok: true, ...status }));
      else stdout(formatStatusText(status));
      return 0;
    }

    if (cmd === 'lock') {
      const target = positional.join(' ').trim();
      if (!target) {
        throw new dockApi.DockError(
          'Usage: lock-dock lock <display> [--move-only-if-denied] [--json]',
          'INVALID_ARGS'
        );
      }
      const moveOnlyIfDenied = flags.has('--move-only-if-denied');
      const result = dockApi.lockDockDisplay(target, {
        moveOnlyIfDenied,
        promptAccessibility: false,
      });
      if (asJson) stdout(JSON.stringify(result));
      else stdout(result.message);
      return 0;
    }

    if (cmd === 'move') {
      const target = positional.join(' ').trim();
      if (!target) {
        throw new dockApi.DockError('Usage: lock-dock move <display> [--json]', 'INVALID_ARGS');
      }
      const result = dockApi.moveDockDisplayOnce(target);
      const msg = `Moved Dock to ${result.display.name}.`;
      if (asJson) stdout(JSON.stringify({ ...result, message: msg }));
      else stdout(msg);
      return 0;
    }

    if (cmd === 'unlock') {
      const resetToPrimary = flags.has('--reset');
      const result = dockApi.unlockDock({ resetToPrimary });
      const msg = result.unlocked
        ? (resetToPrimary ? `Unlocked Dock and moved to ${result.targetName}.` : 'Dock unlocked.')
        : (resetToPrimary ? `No active lock; moved Dock to ${result.targetName}.` : 'No active lock was running.');
      if (asJson) stdout(JSON.stringify({ ...result, message: msg }));
      else stdout(msg);
      return 0;
    }

    throw new dockApi.DockError(
      `Unknown command: ${cmd}. Run "lock-dock --help" for usage.`,
      'UNKNOWN_COMMAND'
    );
  } catch (err) {
    const code = err?.code || 'DOCK_ERROR';
    const exitCode = code === 'ACCESSIBILITY_REQUIRED' ? 2 : 1;
    if (asJson) {
      stderr(JSON.stringify({
        ok: false,
        code,
        error: err?.message || String(err),
        ...(err?.details?.instructions ? { instructions: err.details.instructions } : {}),
      }));
    } else {
      stderr(`Error: ${err?.message || String(err)}`);
      if (err?.details?.instructions) {
        for (const step of err.details.instructions) {
          stderr(`  - ${step}`);
        }
      }
    }
    return exitCode;
  }
}
