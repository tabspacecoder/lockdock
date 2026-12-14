import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import * as defaultDockApi from './dock.js';

function jsonResult(payload, isError = false) {
  return {
    isError,
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
    structuredContent: payload,
  };
}

function errorPayloadFrom(err) {
  return {
    ok: false,
    code: err?.code || 'DOCK_ERROR',
    error: err?.message || String(err),
    ...(err?.details?.instructions ? { instructions: err.details.instructions } : {}),
    ...(err?.code === 'ACCESSIBILITY_REQUIRED'
      ? { hint: 'Retry with moveOnlyIfDenied: true to move the Dock once without background edge locking.' }
      : {}),
  };
}

export function createLockDockMcpServer(dockApi = defaultDockApi, { version = '1.0.0' } = {}) {
  const server = new McpServer({
    name: 'lock-dock',
    version,
  });

  server.registerTool(
    'list_displays',
    {
      title: 'List Displays',
      description: 'List all connected macOS monitors with IDs, stable UUIDs, resolutions, primary/Retina flags, and current Dock/lock status.',
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const status = dockApi.getDockStatus();
        return jsonResult({
          ok: true,
          displays: status.displays,
          dockPosition: status.dockPosition,
          currentDockDisplayId: status.currentDockDisplayId,
          currentDockDisplayName: status.currentDockDisplayName,
          lockActive: status.lockActive,
          lockState: status.lockState,
          hasAccessibility: status.hasAccessibility,
        });
      } catch (err) {
        return jsonResult(errorPayloadFrom(err), true);
      }
    }
  );

  server.registerTool(
    'get_dock_status',
    {
      title: 'Get Dock Status',
      description: 'Inspect current macOS Dock lock state, Dock edge orientation, active Dock display, Accessibility permission, and connected displays.',
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const status = dockApi.getDockStatus();
        return jsonResult({ ok: true, ...status });
      } catch (err) {
        return jsonResult(errorPayloadFrom(err), true);
      }
    }
  );

  server.registerTool(
    'lock_dock',
    {
      title: 'Lock Dock to Display',
      description: 'Move and lock the macOS Dock to a chosen display using a background CGEventTap edge lock. Requires macOS Accessibility permission.',
      inputSchema: {
        display: z
          .string()
          .min(1)
          .describe('Target display ID, UUID, exact or partial name, "primary", or "built-in".'),
        moveOnlyIfDenied: z
          .boolean()
          .optional()
          .default(false)
          .describe('If true and Accessibility permission is missing, move the Dock once without starting the background edge lock.'),
      },
      annotations: { idempotentHint: false },
    },
    async ({ display, moveOnlyIfDenied }) => {
      try {
        const target = dockApi.resolveDisplay(display);
        const result = dockApi.lockDockDisplay(target, {
          moveOnlyIfDenied: Boolean(moveOnlyIfDenied),
          promptAccessibility: false,
        });
        return jsonResult(result);
      } catch (err) {
        return jsonResult(errorPayloadFrom(err), true);
      }
    }
  );

  server.registerTool(
    'move_dock',
    {
      title: 'Move Dock Once',
      description: 'Move the macOS Dock once to a target display without starting the background edge lock.',
      inputSchema: {
        display: z
          .string()
          .min(1)
          .describe('Target display ID, UUID, exact or partial name, "primary", or "built-in".'),
      },
      annotations: { idempotentHint: false },
    },
    async ({ display }) => {
      try {
        const target = dockApi.resolveDisplay(display);
        const result = dockApi.moveDockDisplayOnce(target);
        return jsonResult({
          ...result,
          message: `Moved Dock to ${target.name}.`,
        });
      } catch (err) {
        return jsonResult(errorPayloadFrom(err), true);
      }
    }
  );

  server.registerTool(
    'unlock_dock',
    {
      title: 'Unlock Dock',
      description: 'Stop any active background Dock edge lock so the Dock follows the cursor again, optionally returning the Dock to the built-in or primary display.',
      inputSchema: {
        resetToPrimary: z
          .boolean()
          .optional()
          .default(false)
          .describe('If true, also move the Dock back to the built-in or primary display after unlocking.'),
      },
      annotations: { idempotentHint: true },
    },
    async ({ resetToPrimary }) => {
      try {
        const result = dockApi.unlockDock({ resetToPrimary: Boolean(resetToPrimary) });
        return jsonResult({
          ...result,
          message: result.unlocked
            ? 'Dock unlocked; Dock now follows cursor.'
            : 'No active lock was running.',
        });
      } catch (err) {
        return jsonResult(errorPayloadFrom(err), true);
      }
    }
  );

  return server;
}

export async function startMcpServer(dockApi = defaultDockApi, opts = {}) {
  const server = createLockDockMcpServer(dockApi, opts);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}
