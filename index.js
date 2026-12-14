#!/usr/bin/env node
import React, { useState, useCallback } from 'react';
import { render, Box, Text, useApp, useInput } from 'ink';
import { execSync, execFileSync, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// ─── macOS guard ─────────────────────────────────────────────
if (process.platform !== 'darwin') {
  console.error('\x1b[31m✖ lock-dock only runs on macOS.\x1b[0m');
  process.exit(1);
}

// ─── Display detection, Dock relocation & event-tap lock ────
//
// Primary engine: native Swift helper (`dist/dock-helper`) using
// CoreGraphics CGEventTap, synthetic mouseMoved relocation, and
// AXUIElement Dock introspection.
// Fallback: JXA via `osascript -l JavaScript` (CGWarpMouseCursorPosition).

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.basename(__dirname) === 'dist' ? path.dirname(__dirname) : __dirname;
const HELPER_BIN = path.join(ROOT_DIR, 'dist', 'dock-helper');
const HELPER_SRC = path.join(ROOT_DIR, 'native', 'dock-helper.swift');
let helperBuildAttempted = false;

function getHelperPath() {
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

function runHelper(args) {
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

function getDisplaysJXA() {
  // Get screen info via JXA ObjC bridge - no compilation needed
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
    // Fallback: system_profiler
    try {
      const raw = execSync('system_profiler SPDisplaysDataType -json 2>/dev/null', {
        encoding: 'utf8', timeout: 8000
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

function getDockStatus() {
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

function getDisplays() {
  return getDockStatus().displays;
}

function getCurrentPin() {
  const st = getDockStatus();
  if (st.lockActive && st.lockState?.displayName) {
    return st.lockState.displayName;
  }
  return null;
}

function moveDockJXA(display) {
  if (
    !display ||
    !Number.isFinite(display.cgX) ||
    !Number.isFinite(display.cgY) ||
    !Number.isFinite(display.cgW) ||
    !Number.isFinite(display.cgH)
  ) {
    throw new Error('Could not get display coordinates via JXA (osascript).');
  }

  // Centre-bottom of target screen in CG coordinates (top-left origin, Y down)
  const cx   = display.cgX + Math.floor(display.cgW / 2);
  const inY  = display.cgY + display.cgH - 2;   // 2px inside bottom edge
  const outY = display.cgY + display.cgH + 20;  // 20px past bottom edge

  // Use JXA + ObjC to warp the cursor — CGEventCreateMouseEvent is not
  // bridged to JXA, so we rely on CGWarpMouseCursorPosition alone.
  // macOS detects the cursor push past the bottom edge and moves the Dock.
  const code = `
ObjC.import('AppKit');
ObjC.import('CoreGraphics');

function warp(x, y) {
  $.CGWarpMouseCursorPosition({x: x, y: y});
  $.CGAssociateMouseAndMouseCursorPosition(true);
  delay(0.08);
}

// Save cursor position (NSEvent uses bottom-left origin)
var saved = $.NSEvent.mouseLocation;
var mainH = $.CGDisplayBounds($.CGMainDisplayID()).size.height;
var savedX = saved.x;
var savedY = mainH - saved.y;

// Move to inside bottom edge of target screen
warp(${cx}, ${inY});
// Nudge past the edge — triggers Dock move
warp(${cx}, ${outY});
delay(0.4);
// Settle
warp(${cx}, ${inY});
delay(0.3);
// Restore cursor
warp(savedX, savedY);
"done";
`;

  runJXA(code);
}

function moveDockDisplayOnce(display) {
  if (!display) throw new Error('No display selected.');
  const helper = getHelperPath();
  if (helper) {
    const target = display.uuid || (display.id != null ? String(display.id) : display.name);
    runHelper(['move', target]);
    return;
  }
  moveDockJXA(display);
}

function lockDockDisplay(display) {
  if (!display) throw new Error('No display selected.');
  const helper = getHelperPath();
  if (!helper) {
    moveDockJXA(display);
    return { mode: 'moved', name: display.name };
  }

  try {
    execFileSync(helper, ['check-ax'], { encoding: 'utf8', stdio: 'pipe' });
  } catch {
    try {
      execFileSync(helper, ['check-ax', '--prompt'], { encoding: 'utf8', stdio: 'pipe' });
    } catch {}
    throw new Error('Lock Dock needs Accessibility permission to lock the Dock to a display.');
  }

  const target = display.uuid || (display.id != null ? String(display.id) : display.name);
  const child = spawn(helper, ['lock', target], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();

  // Wait briefly for the daemon to install its event tap and write state
  const deadline = Date.now() + 1200;
  while (Date.now() < deadline) {
    const st = getDockStatus();
    if (st.lockActive) {
      return { mode: 'locked', name: st.lockState?.displayName || display.name };
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  throw new Error('Could not start Dock lock (verify Accessibility permission).');
}

function resetDockPin() {
  const helper = getHelperPath();
  if (helper) {
    try { runHelper(['unlock']); } catch {}
  }

  const displays = getDisplays();
  if (displays.length === 0) {
    throw new Error('No displays detected.');
  }
  const target = displays.find(d =>
    d.name?.toLowerCase().includes('built-in') ||
    d.name?.toLowerCase().includes('retina') ||
    d.name?.toLowerCase().includes('macbook')
  ) ?? displays.find(d => d.isPrimary) ?? displays[0];
  moveDockDisplayOnce(target);
  return target.name;
}



// ─── Theme ───────────────────────────────────────────────────
const C = {
  accent:  '#FF6B35',
  dim:     '#555566',
  muted:   '#888899',
  white:   '#F0EEF8',
  green:   '#50FA7B',
  blue:    '#8BE9FD',
  yellow:  '#FFD580',
};

// ─── Shared Components ────────────────────────────────────────
const Divider = () => <Text color={C.dim}>{'─'.repeat(48)}</Text>;

const Header = () => (
  <Box flexDirection="column" marginBottom={1}>
    <Text bold color={C.accent}>{"  ╔═══════════════════════════════════════════════════════════════════════╗"}</Text>
    <Text bold color={C.accent}>{"  ║ "}<Text color={C.white}>{"██╗      ██████╗  ██████╗██╗  ██╗   ██████╗  ██████╗  ██████╗██╗  ██╗"}</Text>{" ║"}</Text>
    <Text bold color={C.accent}>{"  ║ "}<Text color={C.white}>{"██║     ██╔═══██╗██╔════╝██║ ██╔╝   ██╔══██╗██╔═══██╗██╔════╝██║ ██╔╝"}</Text>{" ║"}</Text>
    <Text bold color={C.accent}>{"  ║ "}<Text color={C.white}>{"██║     ██║   ██║██║     █████╔╝    ██║  ██║██║   ██║██║     █████╔╝ "}</Text>{" ║"}</Text>
    <Text bold color={C.accent}>{"  ║ "}<Text color={C.white}>{"██║     ██║   ██║██║     ██╔═██╗    ██║  ██║██║   ██║██║     ██╔═██╗ "}</Text>{" ║"}</Text>
    <Text bold color={C.accent}>{"  ║ "}<Text color={C.white}>{"███████╗╚██████╔╝╚██████╗██║  ██╗   ██████╔╝╚██████╔╝╚██████╗██║  ██╗"}</Text>{" ║"}</Text>
    <Text bold color={C.accent}>{"  ║ "}<Text color={C.white}>{"╚══════╝ ╚═════╝  ╚═════╝╚═╝  ╚═╝   ╚═════╝  ╚═════╝  ╚═════╝╚═╝  ╚═╝"}</Text>{" ║"}</Text>
    <Text bold color={C.accent}>{"  ║ "}<Text color={C.muted}>{"Lock Dock • Pin your Dock to any monitor"}</Text>{"                              ║"}</Text>
    <Text bold color={C.accent}>{"  ╚═══════════════════════════════════════════════════════════════════════╝"}</Text>
  </Box>
);

const PinStatus = ({ pin }) => (
  <Box marginTop={1}>
    <Text color={C.dim}>  Dock lock: </Text>
    {pin
      ? <Text color={C.green} bold>{pin}</Text>
      : <Text color={C.muted} italic>unlocked (follows cursor)</Text>
    }
  </Box>
);

const Keys = ({ keys }) => (
  <Box marginTop={1}>
    {keys.map((k, i) => (
      <Text key={i} color={C.dim}>  {k}</Text>
    ))}
  </Box>
);

// ─── HOME SCREEN ─────────────────────────────────────────────
const MENU = [
  { id: 'list',  icon: '◈', label: 'List displays',  desc: 'Show connected monitors' },
  { id: 'set',   icon: '⊕', label: 'Lock Dock',      desc: 'Pin Dock to a display'   },
  { id: 'reset', icon: '↺', label: 'Reset / Unpin',  desc: 'Dock follows cursor'      },
  { id: 'status',icon: '◎', label: 'Status',         desc: 'Current lock setting'     },
  { id: 'quit',  icon: '×', label: 'Quit',           desc: ''                         },
];

function HomeScreen({ onSelect, pin }) {
  const [cursor, setCursor] = useState(0);
  const { exit } = useApp();

  useInput((input, key) => {
    if (key.upArrow)   setCursor(c => Math.max(0, c - 1));
    if (key.downArrow) setCursor(c => Math.min(MENU.length - 1, c + 1));
    if (key.return || input === ' ') {
      const item = MENU[cursor];
      if (item.id === 'quit') exit();
      else onSelect(item.id);
    }
    if (input === 'q') exit();
  });

  return (
    <Box flexDirection="column" paddingLeft={2}>
      <Header />
      <Divider />
      <Box flexDirection="column" marginTop={1} marginBottom={1}>
        {MENU.map((item, i) => {
          const active = cursor === i;
          return (
            <Box key={item.id} paddingLeft={1}>
              <Text color={active ? C.accent : C.dim} bold>{active ? '▶ ' : '  '}</Text>
              <Text color={active ? C.accent : C.white} bold={active}>
                {item.icon} {item.label}
              </Text>
              {item.desc
                ? <Text color={C.dim}>{'  '}{item.desc}</Text>
                : null}
            </Box>
          );
        })}
      </Box>
      <Divider />
      <PinStatus pin={pin} />
      <Keys keys={['↑↓ navigate', 'enter select', 'q quit']} />
    </Box>
  );
}

// ─── LIST SCREEN ─────────────────────────────────────────────
function ListScreen({ onBack }) {
  const [status] = useState(() => getDockStatus());
  const { displays, lockActive, lockState, currentDockDisplayId } = status;
  const { exit } = useApp();

  useInput((input, key) => {
    if (key.escape || key.return) onBack();
    if (input === 'q') exit();
  });

  return (
    <Box flexDirection="column" paddingLeft={2}>
      <Box marginBottom={1}><Text bold color={C.accent}>  ◈ Connected Displays</Text></Box>
      <Divider />
      {displays.length === 0
        ? <Box marginTop={1}><Text color={C.yellow}>  No displays found.</Text></Box>
        : displays.map((d, i) => {
            const isLocked = lockActive && lockState?.displayId === d.id;
            const hasDock = currentDockDisplayId != null && currentDockDisplayId === d.id;
            return (
              <Box key={i} flexDirection="column" marginTop={1} paddingLeft={1}>
                <Box>
                  <Text color={C.blue} bold>  [{i + 1}] </Text>
                  <Text color={C.white} bold>{d.name}</Text>
                  {d.isPrimary && <Text color={C.green} bold>  ★ primary</Text>}
                  {d.retina    && <Text color={C.muted}>  Retina</Text>}
                  {isLocked    && <Text color={C.accent} bold>  ● locked</Text>}
                  {!isLocked && hasDock && <Text color={C.blue}>  ● dock</Text>}
                </Box>
                <Text color={C.muted}>{'       '}{d.resolution}</Text>
              </Box>
            );
          })
      }
      <Box marginTop={1}><Divider /></Box>
      <Keys keys={['↵ / esc  back', 'q quit']} />
    </Box>
  );
}

// ─── SET SCREEN ──────────────────────────────────────────────
function SetScreen({ onBack, onSuccess }) {
  const [displays]  = useState(() => getDisplays());
  const [cursor, setCursor] = useState(0);
  const [done,   setDone]   = useState(null);
  const [pendingDisplay, setPendingDisplay] = useState(null);
  const { exit } = useApp();

  useInput((input, key) => {
    if (input === 'q') { exit(); return; }
    if (done) {
      if (done.needsPermission && (input === 'm' || input === 'M') && pendingDisplay) {
        try {
          moveDockDisplayOnce(pendingDisplay);
          setDone({ ok: true, mode: 'moved', name: pendingDisplay.name });
        } catch (e) {
          setDone({ ok: false, needsPermission: false, message: e.message });
        }
        return;
      }
      if (key.return || key.escape) onBack();
      return;
    }
    if (key.escape) { onBack(); return; }
    if (displays.length === 0) return;
    if (key.upArrow)   setCursor(c => Math.max(0, c - 1));
    if (key.downArrow) setCursor(c => Math.min(displays.length - 1, c + 1));
    if (key.return || input === ' ') {
      const chosen = displays[cursor];
      if (!chosen) return;
      setPendingDisplay(chosen);
      try {
        const res = lockDockDisplay(chosen);
        setDone({ ok: true, mode: res.mode, name: res.name });
        onSuccess(res.mode === 'locked' ? res.name : null);
      } catch (e) {
        const msg = e.message || String(e);
        const needsPermission = msg.includes('not a trusted') || msg.includes('Accessibility') || msg.includes('permission');
        setDone({ ok: false, needsPermission, message: msg });
      }
    }
  });

  if (done) {
    return (
      <Box flexDirection="column" paddingLeft={2}>
        {!done.ok ? (
          <>
            <Box marginBottom={1}><Text bold color={C.yellow}>  ⚠ Could not lock Dock</Text></Box>
            <Box paddingLeft={2} flexDirection="column">
              {done.needsPermission ? (
                <>
                  <Text color={C.white}>Lock Dock needs Accessibility permission.</Text>
                  <Box marginTop={1}>
                    <Text color={C.muted}>Go to: System Settings → Privacy & Security</Text>
                  </Box>
                  <Box marginTop={1}>
                    <Text color={C.muted}>→ Accessibility → enable your Terminal app</Text>
                  </Box>
                  <Box marginTop={1}>
                    <Text color={C.blue}>Press [m] to move Dock once without locking.</Text>
                  </Box>
                </>
              ) : (
                <Text color={C.muted}>{done.message}</Text>
              )}
            </Box>
          </>
        ) : (
          <>
            <Box marginBottom={1}>
              <Text bold color={C.green}>
                {done.mode === 'locked' ? '  ✔ Dock locked!' : '  ✔ Dock moved!'}
              </Text>
            </Box>
            <Box paddingLeft={2}>
              <Text color={C.white}>{done.mode === 'locked' ? 'Anchored to ' : 'Now on '}</Text>
              <Text color={C.accent} bold>{done.name}</Text>
            </Box>
            <Box marginTop={1} paddingLeft={2}>
              <Text color={C.muted}>
                {done.mode === 'locked'
                  ? 'Background edge-lock is active. Use Reset / Unpin to unlock.'
                  : 'The Dock moved to this display.'}
              </Text>
            </Box>
          </>
        )}
        <Box marginTop={1}><Divider /></Box>
        <Keys keys={done.needsPermission ? ['m move once', '↵ / esc  back'] : ['↵ / esc  back']} />
      </Box>
    );
  }

  if (displays.length === 0) return (
    <Box flexDirection="column" paddingLeft={2}>
      <Text color={C.yellow}>  No displays detected.</Text>
      <Keys keys={['esc  back']} />
    </Box>
  );

  return (
    <Box flexDirection="column" paddingLeft={2}>
      <Box marginBottom={1}><Text bold color={C.accent}>  ⊕ Choose a display to lock Dock to</Text></Box>
      <Divider />
      {displays.map((d, i) => {
        const active = cursor === i;
        return (
          <Box key={i} marginTop={1} paddingLeft={1}>
            <Text color={active ? C.accent : C.dim} bold>{active ? '▶ ' : '  '}</Text>
            <Text color={active ? C.accent : C.white} bold={active}>[{i+1}] {d.name}</Text>
            {d.isPrimary && <Text color={C.green}>  ★</Text>}
            <Text color={C.muted}>  {d.resolution}</Text>
          </Box>
        );
      })}
      <Box marginTop={1}><Divider /></Box>
      <Keys keys={['↑↓ navigate', 'enter select', 'esc back']} />
    </Box>
  );
}

// ─── RESET SCREEN ────────────────────────────────────────────
function ResetScreen({ onBack, onReset }) {
  const [result, setResult] = useState(null);
  const { exit } = useApp();

  useInput((input, key) => {
    if (input === 'q') { exit(); return; }
    if (result) { if (key.return || key.escape) onBack(); return; }
    if (input === 'y' || input === 'Y') {
      try {
        const targetName = resetDockPin();
        onReset();
        setResult({ ok: true, targetName });
      } catch (e) {
        setResult({ ok: false, error: e.message });
      }
    }
    if (input === 'n' || input === 'N' || key.escape) onBack();
  });

  if (result) return (
    <Box flexDirection="column" paddingLeft={2}>
      {result.ok ? (
        <Text bold color={C.green}>  ✔ Unlocked. Dock follows cursor (moved to {result.targetName}).</Text>
      ) : (
        <Box flexDirection="column">
          <Text bold color={C.yellow}>  ⚠ Could not reset Dock</Text>
          <Text color={C.muted}>  {result.error}</Text>
        </Box>
      )}
      <Box marginTop={1}><Divider /></Box>
      <Keys keys={['↵ / esc  back']} />
    </Box>
  );

  return (
    <Box flexDirection="column" paddingLeft={2}>
      <Box marginBottom={1}><Text bold color={C.yellow}>  ↺ Unlock Dock and move to built-in display?</Text></Box>
      <Divider />
      <Box marginTop={1} paddingLeft={2}>
        <Text color={C.muted}>Stops any active edge-lock and moves Dock back to primary/built-in screen.</Text>
      </Box>
      <Box marginTop={2} paddingLeft={2}>
        <Text color={C.white}>Confirm?  </Text>
        <Text color={C.green} bold>[y]</Text>
        <Text color={C.white}> yes    </Text>
        <Text color={C.dim}>[n] / esc</Text>
        <Text color={C.muted}> cancel</Text>
      </Box>
    </Box>
  );
}

// ─── STATUS SCREEN ───────────────────────────────────────────
function StatusScreen({ onBack, pin }) {
  const [status] = useState(() => getDockStatus());
  const { exit } = useApp();
  useInput((input, key) => {
    if (key.escape || key.return) onBack();
    if (input === 'q') exit();
  });

  const lockLabel = status.lockActive && status.lockState
    ? `${status.lockState.displayName} (pid ${status.lockState.pid})`
    : pin;

  return (
    <Box flexDirection="column" paddingLeft={2}>
      <Box marginBottom={1}><Text bold color={C.accent}>  ◎ Lock Dock Status</Text></Box>
      <Divider />
      <Box marginTop={1} paddingLeft={2}>
        <Text color={C.muted}>Lock status:     </Text>
        {lockLabel
          ? <Text color={C.green} bold>locked to {lockLabel}</Text>
          : <Text color={C.muted} italic>not pinned (follows cursor)</Text>
        }
      </Box>
      <Box marginTop={1} paddingLeft={2}>
        <Text color={C.muted}>Current Dock:    </Text>
        {status.currentDockDisplayName
          ? <Text color={C.white}>{status.currentDockDisplayName}</Text>
          : <Text color={C.dim}>unknown (grant Accessibility to detect)</Text>
        }
      </Box>
      <Box marginTop={1} paddingLeft={2}>
        <Text color={C.muted}>Dock position:   </Text>
        <Text color={C.white}>{status.dockPosition}</Text>
      </Box>
      <Box marginTop={1} paddingLeft={2}>
        <Text color={C.muted}>Accessibility:   </Text>
        {status.hasAccessibility
          ? <Text color={C.green}>granted</Text>
          : <Text color={C.yellow}>not granted (needed for locking)</Text>
        }
      </Box>
      <Box marginTop={1}><Divider /></Box>
      <Keys keys={['↵ / esc  back', 'q quit']} />
    </Box>
  );
}

// ─── ROOT APP ────────────────────────────────────────────────
function App() {
  const [screen, setScreen] = useState('home');
  const [pin, setPin]       = useState(() => getCurrentPin());
  const goHome = useCallback(() => setScreen('home'), []);

  if (screen === 'list')   return <ListScreen   onBack={goHome} />;
  if (screen === 'set')    return <SetScreen    onBack={goHome} onSuccess={n => { setPin(n); }} />;
  if (screen === 'reset')  return <ResetScreen  onBack={goHome} onReset={() => setPin(null)} />;
  if (screen === 'status') return <StatusScreen onBack={goHome} pin={pin} />;
  return <HomeScreen onSelect={setScreen} pin={pin} />;
}

const instance = render(<App />);
instance.waitUntilExit().then(() => process.exit(0));