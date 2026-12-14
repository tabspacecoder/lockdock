import { execSync, execFileSync, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveRootDir() {
  // Works from both <root>/lib/dock.js and <root>/dist/lib/dock.js
  const parent = path.dirname(__dirname);
  if (path.basename(parent) === 'dist') {
    return path.dirname(parent);
  }
  return parent;
}

const ROOT_DIR = resolveRootDir();
const HELPER_BIN = path.join(ROOT_DIR, 'dist', 'dock-helper');
const HELPER_SRC = path.join(ROOT_DIR, 'native', 'dock-helper.swift');
let helperBuildAttempted = false;

export const ACCESSIBILITY_STEPS = [
  'Open System Settings → Privacy & Security → Accessibility',
  'Enable your Terminal app or MCP host application',
  'Re-run lock-dock after granting Accessibility permission',
];

export class DockError extends Error {
  constructor(message, code = 'DOCK_ERROR', details = null) {
    super(message);
    this.name = 'DockError';
    this.code = code;
    this.details = details;
  }
}

export function getHelperPath() {
  if (fs.existsSync(HELPER_BIN)) return HELPER_BIN;
  if (!helperBuildAttempted && fs.existsSync(HELPER_SRC)) {
    helperBuildAttempted = true;
    try {
      fs.mkdirSync(path.dirname(HELPER_BIN), { recursive: true });
      execFileSync('swiftc', [
        '-O',
        '-module-cache-path', '/tmp/swift-module-cache',
        HELPER_SRC,
        '-o', HELPER_BIN,
      ], { encoding: 'utf8', timeout: 30000, stdio: 'pipe' });
      if (fs.existsSync(HELPER_BIN)) return HELPER_BIN;
    } catch {}
  }
  return null;
}

export function runHelper(args) {
  const helper = getHelperPath();
  if (!helper) return null;
  return execFileSync(helper, args, { encoding: 'utf8', timeout: 15000 }).trim();
}

function runJXA(code) {
  return execFileSync('osascript', ['-l', 'JavaScript', '-e', code], {
    encoding: 'utf8',
    timeout: 15000,
  }).trim();
}

export function getDisplaysJXA() {
  const code = `
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
var screens = $.NSScreen.screens;
var out = [];
for (var i = 0; i < screens.count; i++) {
  var s = screens.objectAtIndex(i);
  var num = s.deviceDescription.objectForKey('NSScreenNumber');
  if (!num) continue;
  var id = num.intValue;
  var f = s.frame;
  var b = $.CGDisplayBounds(id);
  var isMain = (id === $.CGMainDisplayID());
  var name = s.localizedName ? s.localizedName.js : ('Display ' + (i + 1));
  var isRetina = s.backingScaleFactor >= 2;
  out.push([id, name.replace(/\\|/g, ' '), Math.round(f.size.width) + 'x' + Math.round(f.size.height),
            isMain ? '1' : '0',
            Math.round(b.origin.x), Math.round(b.origin.y),
            Math.round(b.size.width), Math.round(b.size.height),
            isRetina ? '1' : '0'].join('|'));
}
out.join('\\n');
`;
  try {
    const raw = runJXA(code);
    return raw.split('\n').filter(Boolean).map((line, idx) => {
      const p = line.split('|');
      const intOrNull = v => {
        const n = parseInt(v, 10);
        return Number.isFinite(n) ? n : null;
      };
      return {
        id:         intOrNull(p[0]),
        uuid:       null,
        name:       p[1] || `Display ${idx + 1}`,
        resolution: p[2] || '?',
        isPrimary:  p[3] === '1',
        cgX:        intOrNull(p[4]),
        cgY:        intOrNull(p[5]),
        cgW:        intOrNull(p[6]),
        cgH:        intOrNull(p[7]),
        retina:     p[8] === '1',
      };
    });
  } catch {
    try {
      const raw = execSync('system_profiler SPDisplaysDataType -json 2>/dev/null', {
        encoding: 'utf8', timeout: 8000,
      });
      const data = JSON.parse(raw);
      const displays = [];
      for (const gpu of data.SPDisplaysDataType ?? []) {
        for (const mon of gpu.spdisplays_ndrvs ?? []) {
          const res = mon.spdisplays_resolution ?? '?';
          displays.push({
            id: null,
            uuid: null,
            name:       mon._name ?? 'Unknown Display',
            resolution: res,
            isPrimary:  mon.spdisplays_main === 'spdisplays_yes',
            cgX: null, cgY: null, cgW: null, cgH: null,
            retina:     mon.spdisplays_retina === 'spdisplays_yes' || String(res).toLowerCase().includes('retina'),
          });
        }
      }
      return displays;
    } catch { return []; }
  }
}

export function getDockStatus() {
  try {
    const raw = runHelper(['status']);
    if (raw) {
      const data = JSON.parse(raw);
      return {
        hasHelper: true,
        hasAccessibility: Boolean(data.hasAccessibility),
        dockPosition: data.dockPosition || 'bottom',
        currentDockDisplayId: data.currentDockDisplayId ?? null,
        currentDockDisplayName: data.currentDockDisplayName ?? null,
        lockActive: Boolean(data.lockActive),
        lockState: data.lockState ?? null,
        displays: Array.isArray(data.displays) ? data.displays : [],
      };
    }
  } catch {}

  const displays = getDisplaysJXA();
  const primary = displays.find(d => d.isPrimary);
  return {
    hasHelper: false,
    hasAccessibility: false,
    dockPosition: 'bottom',
    currentDockDisplayId: primary?.id ?? null,
    currentDockDisplayName: primary?.name ?? null,
    lockActive: false,
    lockState: null,
    displays,
  };
}

export function getDisplays() {
  return getDockStatus().displays;
}

export function getCurrentPin() {
  const st = getDockStatus();
  if (st.lockActive && st.lockState?.displayName) {
    return st.lockState.displayName;
  }
  return null;
}

export function checkAccessibility({ prompt = false } = {}) {
  const helper = getHelperPath();
  if (!helper) return false;
  try {
    execFileSync(helper, prompt ? ['check-ax', '--prompt'] : ['check-ax'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return true;
  } catch {
    return false;
  }
}

function extractBaseUuid(uuid) {
  if (!uuid) return '';
  return uuid.replace(/-(SN|V).*$/, '');
}

export function resolveDisplay(target, displays = getDisplays()) {
  if (!displays || displays.length === 0) {
    throw new DockError('No displays detected.', 'NO_DISPLAYS');
  }

  if (target == null || String(target).trim() === '') {
    throw new DockError(
      'Display identifier is required (display ID, UUID, name, "primary", or "built-in").',
      'INVALID_DISPLAY'
    );
  }

  const query = String(target).trim();
  const lower = query.toLowerCase();

  if (lower === 'primary' || lower === 'main') {
    return displays.find(d => d.isPrimary) ?? displays[0];
  }

  if (lower === 'built-in' || lower === 'builtin' || lower === 'internal') {
    const builtIn = displays.find(d => {
      const n = (d.name || '').toLowerCase();
      return n.includes('built-in') || n.includes('retina') || n.includes('macbook');
    });
    if (builtIn) return builtIn;
    throw new DockError('No built-in display found.', 'DISPLAY_NOT_FOUND', { query, displays });
  }

  if (/^\d+$/.test(query)) {
    const id = parseInt(query, 10);
    const byId = displays.find(d => d.id === id);
    if (byId) return byId;
  }

  const byUuid = displays.find(d => d.uuid && d.uuid.toLowerCase() === lower);
  if (byUuid) return byUuid;

  const baseQuery = extractBaseUuid(lower);
  if (baseQuery) {
    const byBase = displays.find(d => d.uuid && extractBaseUuid(d.uuid).toLowerCase() === baseQuery);
    if (byBase) return byBase;
  }

  const exactName = displays.filter(d => (d.name || '').toLowerCase() === lower);
  if (exactName.length === 1) return exactName[0];

  const partial = displays.filter(d => (d.name || '').toLowerCase().includes(lower));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) {
    throw new DockError(
      `Multiple displays match "${query}": ${partial.map(d => `${d.name} (id=${d.id})`).join(', ')}`,
      'AMBIGUOUS_DISPLAY',
      { query, matches: partial }
    );
  }

  throw new DockError(
    `Display "${query}" not found. Available: ${displays.map(d => `${d.name} (id=${d.id})`).join(', ')}`,
    'DISPLAY_NOT_FOUND',
    { query, displays }
  );
}

function moveDockJXA(display) {
  if (
    !display ||
    !Number.isFinite(display.cgX) ||
    !Number.isFinite(display.cgY) ||
    !Number.isFinite(display.cgW) ||
    !Number.isFinite(display.cgH)
  ) {
    throw new DockError('Could not get display coordinates via JXA (osascript).', 'NO_COORDINATES');
  }

  const cx   = display.cgX + Math.floor(display.cgW / 2);
  const inY  = display.cgY + display.cgH - 2;
  const outY = display.cgY + display.cgH + 20;

  // Use JXA + ObjC to warp the cursor — CGEventCreateMouseEvent is not
  // bridged to JXA, so we rely on CGWarpMouseCursorPosition alone.
  const code = `
ObjC.import('AppKit');
ObjC.import('CoreGraphics');

function warp(x, y) {
  $.CGWarpMouseCursorPosition({x: x, y: y});
  $.CGAssociateMouseAndMouseCursorPosition(true);
  delay(0.08);
}

var saved = $.NSEvent.mouseLocation;
var mainH = $.CGDisplayBounds($.CGMainDisplayID()).size.height;
var savedX = saved.x;
var savedY = mainH - saved.y;

warp(${cx}, ${inY});
warp(${cx}, ${outY});
delay(0.4);
warp(${cx}, ${inY});
delay(0.3);
warp(savedX, savedY);
"done";
`;

  runJXA(code);
}

function resolveTargetDisplay(displayOrTarget) {
  if (displayOrTarget && typeof displayOrTarget === 'object' && 'name' in displayOrTarget) {
    return displayOrTarget;
  }
  return resolveDisplay(displayOrTarget);
}

export function moveDockDisplayOnce(displayOrTarget) {
  const display = resolveTargetDisplay(displayOrTarget);
  const helper = getHelperPath();
  if (helper) {
    const target = display.uuid || (display.id != null ? String(display.id) : display.name);
    runHelper(['move', target]);
    return { ok: true, mode: 'moved', display };
  }
  moveDockJXA(display);
  return { ok: true, mode: 'moved', display };
}

export function lockDockDisplay(displayOrTarget, { moveOnlyIfDenied = false, promptAccessibility = false } = {}) {
  const display = resolveTargetDisplay(displayOrTarget);
  const helper = getHelperPath();

  if (!helper) {
    if (moveOnlyIfDenied) {
      moveDockJXA(display);
      return {
        ok: true,
        mode: 'moved',
        fallbackUsed: true,
        display,
        message: `Native helper unavailable; moved Dock once to ${display.name} without edge locking.`,
      };
    }
    throw new DockError(
      'Native Swift helper (dist/dock-helper) is unavailable; cannot start edge lock.',
      'HELPER_UNAVAILABLE'
    );
  }

  const trusted = checkAccessibility({ prompt: false });
  if (!trusted) {
    if (promptAccessibility) {
      checkAccessibility({ prompt: true });
    }
    if (moveOnlyIfDenied) {
      moveDockDisplayOnce(display);
      return {
        ok: true,
        mode: 'moved',
        fallbackUsed: true,
        hasAccessibility: false,
        display,
        instructions: ACCESSIBILITY_STEPS,
        message: `Accessibility permission is not granted; moved Dock once to ${display.name} without background edge locking.`,
      };
    }
    throw new DockError(
      'Lock Dock needs Accessibility permission to lock the Dock to a display.',
      'ACCESSIBILITY_REQUIRED',
      { instructions: ACCESSIBILITY_STEPS, display }
    );
  }

  const target = display.uuid || (display.id != null ? String(display.id) : display.name);
  const child = spawn(helper, ['lock', target], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();

  const deadline = Date.now() + 1200;
  const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
  while (Date.now() < deadline) {
    const st = getDockStatus();
    if (st.lockActive) {
      return {
        ok: true,
        mode: 'locked',
        fallbackUsed: false,
        hasAccessibility: true,
        display,
        lockState: st.lockState,
        message: `Dock locked to ${st.lockState?.displayName || display.name}.`,
      };
    }
    Atomics.wait(sleepBuf, 0, 0, 50);
  }

  throw new DockError(
    'Could not start Dock lock (verify Accessibility permission).',
    'LOCK_FAILED',
    { instructions: ACCESSIBILITY_STEPS, display }
  );
}

export function unlockDock({ resetToPrimary = false } = {}) {
  const helper = getHelperPath();
  let unlocked = false;
  if (helper) {
    try {
      const out = runHelper(['unlock']);
      unlocked = out === 'unlocked';
    } catch {}
  }

  let targetName = null;
  if (resetToPrimary) {
    const displays = getDisplays();
    if (displays.length === 0) {
      throw new DockError('No displays detected.', 'NO_DISPLAYS');
    }
    const target = displays.find(d =>
      d.name?.toLowerCase().includes('built-in') ||
      d.name?.toLowerCase().includes('retina') ||
      d.name?.toLowerCase().includes('macbook')
    ) ?? displays.find(d => d.isPrimary) ?? displays[0];
    moveDockDisplayOnce(target);
    targetName = target.name;
  }

  return {
    ok: true,
    unlocked,
    resetToPrimary,
    targetName,
    status: getDockStatus(),
  };
}

export function resetDockPin() {
  const res = unlockDock({ resetToPrimary: true });
  return res.targetName;
}
