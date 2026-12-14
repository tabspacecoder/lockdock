#!/usr/bin/env node
import React, { useState, useCallback } from 'react';
import { render, Box, Text, useApp, useInput } from 'ink';
import { execSync, execFileSync, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// ─── macOS guard ─────────────────────────────────────────────
import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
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
      fs.mkdirSync(path.dirname(HELPER_BIN), {
        recursive: true
      });
      execFileSync('swiftc', ['-O', '-module-cache-path', '/tmp/swift-module-cache', HELPER_SRC, '-o', HELPER_BIN], {
        encoding: 'utf8',
        timeout: 30000,
        stdio: 'pipe'
      });
      if (fs.existsSync(HELPER_BIN)) return HELPER_BIN;
    } catch {}
  }
  return null;
}
function runHelper(args) {
  const helper = getHelperPath();
  if (!helper) return null;
  return execFileSync(helper, args, {
    encoding: 'utf8',
    timeout: 15000
  }).trim();
}
function runJXA(code) {
  return execFileSync('osascript', ['-l', 'JavaScript', '-e', code], {
    encoding: 'utf8',
    timeout: 15000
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
        id: intOrNull(p[0]),
        uuid: null,
        name: p[1] || `Display ${idx + 1}`,
        resolution: p[2] || '?',
        isPrimary: p[3] === '1',
        cgX: intOrNull(p[4]),
        cgY: intOrNull(p[5]),
        cgW: intOrNull(p[6]),
        cgH: intOrNull(p[7]),
        retina: p[8] === '1'
      };
    });
  } catch {
    // Fallback: system_profiler
    try {
      const raw = execSync('system_profiler SPDisplaysDataType -json 2>/dev/null', {
        encoding: 'utf8',
        timeout: 8000
      });
      const data = JSON.parse(raw);
      const displays = [];
      for (const gpu of data.SPDisplaysDataType ?? []) {
        for (const mon of gpu.spdisplays_ndrvs ?? []) {
          const res = mon.spdisplays_resolution ?? '?';
          displays.push({
            id: null,
            uuid: null,
            name: mon._name ?? 'Unknown Display',
            resolution: res,
            isPrimary: mon.spdisplays_main === 'spdisplays_yes',
            cgX: null,
            cgY: null,
            cgW: null,
            cgH: null,
            retina: mon.spdisplays_retina === 'spdisplays_yes' || String(res).toLowerCase().includes('retina')
          });
        }
      }
      return displays;
    } catch {
      return [];
    }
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
        displays: Array.isArray(data.displays) ? data.displays : []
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
    displays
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
  if (!display || !Number.isFinite(display.cgX) || !Number.isFinite(display.cgY) || !Number.isFinite(display.cgW) || !Number.isFinite(display.cgH)) {
    throw new Error('Could not get display coordinates via JXA (osascript).');
  }

  // Centre-bottom of target screen in CG coordinates (top-left origin, Y down)
  const cx = display.cgX + Math.floor(display.cgW / 2);
  const inY = display.cgY + display.cgH - 2; // 2px inside bottom edge
  const outY = display.cgY + display.cgH + 20; // 20px past bottom edge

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
    return {
      mode: 'moved',
      name: display.name
    };
  }
  try {
    execFileSync(helper, ['check-ax'], {
      encoding: 'utf8',
      stdio: 'pipe'
    });
  } catch {
    try {
      execFileSync(helper, ['check-ax', '--prompt'], {
        encoding: 'utf8',
        stdio: 'pipe'
      });
    } catch {}
    throw new Error('Lock Dock needs Accessibility permission to lock the Dock to a display.');
  }
  const target = display.uuid || (display.id != null ? String(display.id) : display.name);
  const child = spawn(helper, ['lock', target], {
    detached: true,
    stdio: 'ignore'
  });
  child.unref();

  // Wait briefly for the daemon to install its event tap and write state
  const deadline = Date.now() + 1200;
  while (Date.now() < deadline) {
    const st = getDockStatus();
    if (st.lockActive) {
      return {
        mode: 'locked',
        name: st.lockState?.displayName || display.name
      };
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  throw new Error('Could not start Dock lock (verify Accessibility permission).');
}
function resetDockPin() {
  const helper = getHelperPath();
  if (helper) {
    try {
      runHelper(['unlock']);
    } catch {}
  }
  const displays = getDisplays();
  if (displays.length === 0) {
    throw new Error('No displays detected.');
  }
  const target = displays.find(d => d.name?.toLowerCase().includes('built-in') || d.name?.toLowerCase().includes('retina') || d.name?.toLowerCase().includes('macbook')) ?? displays.find(d => d.isPrimary) ?? displays[0];
  moveDockDisplayOnce(target);
  return target.name;
}

// ─── Theme ───────────────────────────────────────────────────
const C = {
  accent: '#FF6B35',
  dim: '#555566',
  muted: '#888899',
  white: '#F0EEF8',
  green: '#50FA7B',
  blue: '#8BE9FD',
  yellow: '#FFD580'
};

// ─── Shared Components ────────────────────────────────────────
const Divider = () => /*#__PURE__*/_jsx(Text, {
  color: C.dim,
  children: '─'.repeat(48)
});
const Header = () => /*#__PURE__*/_jsxs(Box, {
  flexDirection: "column",
  marginBottom: 1,
  children: [/*#__PURE__*/_jsx(Text, {
    bold: true,
    color: C.accent,
    children: "  ╔═══════════════════════════════════════════════════════════════════════╗"
  }), /*#__PURE__*/_jsxs(Text, {
    bold: true,
    color: C.accent,
    children: ["  ║ ", /*#__PURE__*/_jsx(Text, {
      color: C.white,
      children: "██╗      ██████╗  ██████╗██╗  ██╗   ██████╗  ██████╗  ██████╗██╗  ██╗"
    }), " ║"]
  }), /*#__PURE__*/_jsxs(Text, {
    bold: true,
    color: C.accent,
    children: ["  ║ ", /*#__PURE__*/_jsx(Text, {
      color: C.white,
      children: "██║     ██╔═══██╗██╔════╝██║ ██╔╝   ██╔══██╗██╔═══██╗██╔════╝██║ ██╔╝"
    }), " ║"]
  }), /*#__PURE__*/_jsxs(Text, {
    bold: true,
    color: C.accent,
    children: ["  ║ ", /*#__PURE__*/_jsx(Text, {
      color: C.white,
      children: "██║     ██║   ██║██║     █████╔╝    ██║  ██║██║   ██║██║     █████╔╝ "
    }), " ║"]
  }), /*#__PURE__*/_jsxs(Text, {
    bold: true,
    color: C.accent,
    children: ["  ║ ", /*#__PURE__*/_jsx(Text, {
      color: C.white,
      children: "██║     ██║   ██║██║     ██╔═██╗    ██║  ██║██║   ██║██║     ██╔═██╗ "
    }), " ║"]
  }), /*#__PURE__*/_jsxs(Text, {
    bold: true,
    color: C.accent,
    children: ["  ║ ", /*#__PURE__*/_jsx(Text, {
      color: C.white,
      children: "███████╗╚██████╔╝╚██████╗██║  ██╗   ██████╔╝╚██████╔╝╚██████╗██║  ██╗"
    }), " ║"]
  }), /*#__PURE__*/_jsxs(Text, {
    bold: true,
    color: C.accent,
    children: ["  ║ ", /*#__PURE__*/_jsx(Text, {
      color: C.white,
      children: "╚══════╝ ╚═════╝  ╚═════╝╚═╝  ╚═╝   ╚═════╝  ╚═════╝  ╚═════╝╚═╝  ╚═╝"
    }), " ║"]
  }), /*#__PURE__*/_jsxs(Text, {
    bold: true,
    color: C.accent,
    children: ["  ║ ", /*#__PURE__*/_jsx(Text, {
      color: C.muted,
      children: "Lock Dock • Pin your Dock to any monitor"
    }), "                              ║"]
  }), /*#__PURE__*/_jsx(Text, {
    bold: true,
    color: C.accent,
    children: "  ╚═══════════════════════════════════════════════════════════════════════╝"
  })]
});
const PinStatus = ({
  pin
}) => /*#__PURE__*/_jsxs(Box, {
  marginTop: 1,
  children: [/*#__PURE__*/_jsx(Text, {
    color: C.dim,
    children: "  Dock lock: "
  }), pin ? /*#__PURE__*/_jsx(Text, {
    color: C.green,
    bold: true,
    children: pin
  }) : /*#__PURE__*/_jsx(Text, {
    color: C.muted,
    italic: true,
    children: "unlocked (follows cursor)"
  })]
});
const Keys = ({
  keys
}) => /*#__PURE__*/_jsx(Box, {
  marginTop: 1,
  children: keys.map((k, i) => /*#__PURE__*/_jsxs(Text, {
    color: C.dim,
    children: ["  ", k]
  }, i))
});

// ─── HOME SCREEN ─────────────────────────────────────────────
const MENU = [{
  id: 'list',
  icon: '◈',
  label: 'List displays',
  desc: 'Show connected monitors'
}, {
  id: 'set',
  icon: '⊕',
  label: 'Lock Dock',
  desc: 'Pin Dock to a display'
}, {
  id: 'reset',
  icon: '↺',
  label: 'Reset / Unpin',
  desc: 'Dock follows cursor'
}, {
  id: 'status',
  icon: '◎',
  label: 'Status',
  desc: 'Current lock setting'
}, {
  id: 'quit',
  icon: '×',
  label: 'Quit',
  desc: ''
}];
function HomeScreen({
  onSelect,
  pin
}) {
  const [cursor, setCursor] = useState(0);
  const {
    exit
  } = useApp();
  useInput((input, key) => {
    if (key.upArrow) setCursor(c => Math.max(0, c - 1));
    if (key.downArrow) setCursor(c => Math.min(MENU.length - 1, c + 1));
    if (key.return || input === ' ') {
      const item = MENU[cursor];
      if (item.id === 'quit') exit();else onSelect(item.id);
    }
    if (input === 'q') exit();
  });
  return /*#__PURE__*/_jsxs(Box, {
    flexDirection: "column",
    paddingLeft: 2,
    children: [/*#__PURE__*/_jsx(Header, {}), /*#__PURE__*/_jsx(Divider, {}), /*#__PURE__*/_jsx(Box, {
      flexDirection: "column",
      marginTop: 1,
      marginBottom: 1,
      children: MENU.map((item, i) => {
        const active = cursor === i;
        return /*#__PURE__*/_jsxs(Box, {
          paddingLeft: 1,
          children: [/*#__PURE__*/_jsx(Text, {
            color: active ? C.accent : C.dim,
            bold: true,
            children: active ? '▶ ' : '  '
          }), /*#__PURE__*/_jsxs(Text, {
            color: active ? C.accent : C.white,
            bold: active,
            children: [item.icon, " ", item.label]
          }), item.desc ? /*#__PURE__*/_jsxs(Text, {
            color: C.dim,
            children: ['  ', item.desc]
          }) : null]
        }, item.id);
      })
    }), /*#__PURE__*/_jsx(Divider, {}), /*#__PURE__*/_jsx(PinStatus, {
      pin: pin
    }), /*#__PURE__*/_jsx(Keys, {
      keys: ['↑↓ navigate', 'enter select', 'q quit']
    })]
  });
}

// ─── LIST SCREEN ─────────────────────────────────────────────
function ListScreen({
  onBack
}) {
  const [status] = useState(() => getDockStatus());
  const {
    displays,
    lockActive,
    lockState,
    currentDockDisplayId
  } = status;
  const {
    exit
  } = useApp();
  useInput((input, key) => {
    if (key.escape || key.return) onBack();
    if (input === 'q') exit();
  });
  return /*#__PURE__*/_jsxs(Box, {
    flexDirection: "column",
    paddingLeft: 2,
    children: [/*#__PURE__*/_jsx(Box, {
      marginBottom: 1,
      children: /*#__PURE__*/_jsx(Text, {
        bold: true,
        color: C.accent,
        children: "  \u25C8 Connected Displays"
      })
    }), /*#__PURE__*/_jsx(Divider, {}), displays.length === 0 ? /*#__PURE__*/_jsx(Box, {
      marginTop: 1,
      children: /*#__PURE__*/_jsx(Text, {
        color: C.yellow,
        children: "  No displays found."
      })
    }) : displays.map((d, i) => {
      const isLocked = lockActive && lockState?.displayId === d.id;
      const hasDock = currentDockDisplayId != null && currentDockDisplayId === d.id;
      return /*#__PURE__*/_jsxs(Box, {
        flexDirection: "column",
        marginTop: 1,
        paddingLeft: 1,
        children: [/*#__PURE__*/_jsxs(Box, {
          children: [/*#__PURE__*/_jsxs(Text, {
            color: C.blue,
            bold: true,
            children: ["  [", i + 1, "] "]
          }), /*#__PURE__*/_jsx(Text, {
            color: C.white,
            bold: true,
            children: d.name
          }), d.isPrimary && /*#__PURE__*/_jsx(Text, {
            color: C.green,
            bold: true,
            children: "  \u2605 primary"
          }), d.retina && /*#__PURE__*/_jsx(Text, {
            color: C.muted,
            children: "  Retina"
          }), isLocked && /*#__PURE__*/_jsx(Text, {
            color: C.accent,
            bold: true,
            children: "  \u25CF locked"
          }), !isLocked && hasDock && /*#__PURE__*/_jsx(Text, {
            color: C.blue,
            children: "  \u25CF dock"
          })]
        }), /*#__PURE__*/_jsxs(Text, {
          color: C.muted,
          children: ['       ', d.resolution]
        })]
      }, i);
    }), /*#__PURE__*/_jsx(Box, {
      marginTop: 1,
      children: /*#__PURE__*/_jsx(Divider, {})
    }), /*#__PURE__*/_jsx(Keys, {
      keys: ['↵ / esc  back', 'q quit']
    })]
  });
}

// ─── SET SCREEN ──────────────────────────────────────────────
function SetScreen({
  onBack,
  onSuccess
}) {
  const [displays] = useState(() => getDisplays());
  const [cursor, setCursor] = useState(0);
  const [done, setDone] = useState(null);
  const [pendingDisplay, setPendingDisplay] = useState(null);
  const {
    exit
  } = useApp();
  useInput((input, key) => {
    if (input === 'q') {
      exit();
      return;
    }
    if (done) {
      if (done.needsPermission && (input === 'm' || input === 'M') && pendingDisplay) {
        try {
          moveDockDisplayOnce(pendingDisplay);
          setDone({
            ok: true,
            mode: 'moved',
            name: pendingDisplay.name
          });
        } catch (e) {
          setDone({
            ok: false,
            needsPermission: false,
            message: e.message
          });
        }
        return;
      }
      if (key.return || key.escape) onBack();
      return;
    }
    if (key.escape) {
      onBack();
      return;
    }
    if (displays.length === 0) return;
    if (key.upArrow) setCursor(c => Math.max(0, c - 1));
    if (key.downArrow) setCursor(c => Math.min(displays.length - 1, c + 1));
    if (key.return || input === ' ') {
      const chosen = displays[cursor];
      if (!chosen) return;
      setPendingDisplay(chosen);
      try {
        const res = lockDockDisplay(chosen);
        setDone({
          ok: true,
          mode: res.mode,
          name: res.name
        });
        onSuccess(res.mode === 'locked' ? res.name : null);
      } catch (e) {
        const msg = e.message || String(e);
        const needsPermission = msg.includes('not a trusted') || msg.includes('Accessibility') || msg.includes('permission');
        setDone({
          ok: false,
          needsPermission,
          message: msg
        });
      }
    }
  });
  if (done) {
    return /*#__PURE__*/_jsxs(Box, {
      flexDirection: "column",
      paddingLeft: 2,
      children: [!done.ok ? /*#__PURE__*/_jsxs(_Fragment, {
        children: [/*#__PURE__*/_jsx(Box, {
          marginBottom: 1,
          children: /*#__PURE__*/_jsx(Text, {
            bold: true,
            color: C.yellow,
            children: "  \u26A0 Could not lock Dock"
          })
        }), /*#__PURE__*/_jsx(Box, {
          paddingLeft: 2,
          flexDirection: "column",
          children: done.needsPermission ? /*#__PURE__*/_jsxs(_Fragment, {
            children: [/*#__PURE__*/_jsx(Text, {
              color: C.white,
              children: "Lock Dock needs Accessibility permission."
            }), /*#__PURE__*/_jsx(Box, {
              marginTop: 1,
              children: /*#__PURE__*/_jsx(Text, {
                color: C.muted,
                children: "Go to: System Settings \u2192 Privacy & Security"
              })
            }), /*#__PURE__*/_jsx(Box, {
              marginTop: 1,
              children: /*#__PURE__*/_jsx(Text, {
                color: C.muted,
                children: "\u2192 Accessibility \u2192 enable your Terminal app"
              })
            }), /*#__PURE__*/_jsx(Box, {
              marginTop: 1,
              children: /*#__PURE__*/_jsx(Text, {
                color: C.blue,
                children: "Press [m] to move Dock once without locking."
              })
            })]
          }) : /*#__PURE__*/_jsx(Text, {
            color: C.muted,
            children: done.message
          })
        })]
      }) : /*#__PURE__*/_jsxs(_Fragment, {
        children: [/*#__PURE__*/_jsx(Box, {
          marginBottom: 1,
          children: /*#__PURE__*/_jsx(Text, {
            bold: true,
            color: C.green,
            children: done.mode === 'locked' ? '  ✔ Dock locked!' : '  ✔ Dock moved!'
          })
        }), /*#__PURE__*/_jsxs(Box, {
          paddingLeft: 2,
          children: [/*#__PURE__*/_jsx(Text, {
            color: C.white,
            children: done.mode === 'locked' ? 'Anchored to ' : 'Now on '
          }), /*#__PURE__*/_jsx(Text, {
            color: C.accent,
            bold: true,
            children: done.name
          })]
        }), /*#__PURE__*/_jsx(Box, {
          marginTop: 1,
          paddingLeft: 2,
          children: /*#__PURE__*/_jsx(Text, {
            color: C.muted,
            children: done.mode === 'locked' ? 'Background edge-lock is active. Use Reset / Unpin to unlock.' : 'The Dock moved to this display.'
          })
        })]
      }), /*#__PURE__*/_jsx(Box, {
        marginTop: 1,
        children: /*#__PURE__*/_jsx(Divider, {})
      }), /*#__PURE__*/_jsx(Keys, {
        keys: done.needsPermission ? ['m move once', '↵ / esc  back'] : ['↵ / esc  back']
      })]
    });
  }
  if (displays.length === 0) return /*#__PURE__*/_jsxs(Box, {
    flexDirection: "column",
    paddingLeft: 2,
    children: [/*#__PURE__*/_jsx(Text, {
      color: C.yellow,
      children: "  No displays detected."
    }), /*#__PURE__*/_jsx(Keys, {
      keys: ['esc  back']
    })]
  });
  return /*#__PURE__*/_jsxs(Box, {
    flexDirection: "column",
    paddingLeft: 2,
    children: [/*#__PURE__*/_jsx(Box, {
      marginBottom: 1,
      children: /*#__PURE__*/_jsx(Text, {
        bold: true,
        color: C.accent,
        children: "  \u2295 Choose a display to lock Dock to"
      })
    }), /*#__PURE__*/_jsx(Divider, {}), displays.map((d, i) => {
      const active = cursor === i;
      return /*#__PURE__*/_jsxs(Box, {
        marginTop: 1,
        paddingLeft: 1,
        children: [/*#__PURE__*/_jsx(Text, {
          color: active ? C.accent : C.dim,
          bold: true,
          children: active ? '▶ ' : '  '
        }), /*#__PURE__*/_jsxs(Text, {
          color: active ? C.accent : C.white,
          bold: active,
          children: ["[", i + 1, "] ", d.name]
        }), d.isPrimary && /*#__PURE__*/_jsx(Text, {
          color: C.green,
          children: "  \u2605"
        }), /*#__PURE__*/_jsxs(Text, {
          color: C.muted,
          children: ["  ", d.resolution]
        })]
      }, i);
    }), /*#__PURE__*/_jsx(Box, {
      marginTop: 1,
      children: /*#__PURE__*/_jsx(Divider, {})
    }), /*#__PURE__*/_jsx(Keys, {
      keys: ['↑↓ navigate', 'enter select', 'esc back']
    })]
  });
}

// ─── RESET SCREEN ────────────────────────────────────────────
function ResetScreen({
  onBack,
  onReset
}) {
  const [result, setResult] = useState(null);
  const {
    exit
  } = useApp();
  useInput((input, key) => {
    if (input === 'q') {
      exit();
      return;
    }
    if (result) {
      if (key.return || key.escape) onBack();
      return;
    }
    if (input === 'y' || input === 'Y') {
      try {
        const targetName = resetDockPin();
        onReset();
        setResult({
          ok: true,
          targetName
        });
      } catch (e) {
        setResult({
          ok: false,
          error: e.message
        });
      }
    }
    if (input === 'n' || input === 'N' || key.escape) onBack();
  });
  if (result) return /*#__PURE__*/_jsxs(Box, {
    flexDirection: "column",
    paddingLeft: 2,
    children: [result.ok ? /*#__PURE__*/_jsxs(Text, {
      bold: true,
      color: C.green,
      children: ["  \u2714 Unlocked. Dock follows cursor (moved to ", result.targetName, ")."]
    }) : /*#__PURE__*/_jsxs(Box, {
      flexDirection: "column",
      children: [/*#__PURE__*/_jsx(Text, {
        bold: true,
        color: C.yellow,
        children: "  \u26A0 Could not reset Dock"
      }), /*#__PURE__*/_jsxs(Text, {
        color: C.muted,
        children: ["  ", result.error]
      })]
    }), /*#__PURE__*/_jsx(Box, {
      marginTop: 1,
      children: /*#__PURE__*/_jsx(Divider, {})
    }), /*#__PURE__*/_jsx(Keys, {
      keys: ['↵ / esc  back']
    })]
  });
  return /*#__PURE__*/_jsxs(Box, {
    flexDirection: "column",
    paddingLeft: 2,
    children: [/*#__PURE__*/_jsx(Box, {
      marginBottom: 1,
      children: /*#__PURE__*/_jsx(Text, {
        bold: true,
        color: C.yellow,
        children: "  \u21BA Unlock Dock and move to built-in display?"
      })
    }), /*#__PURE__*/_jsx(Divider, {}), /*#__PURE__*/_jsx(Box, {
      marginTop: 1,
      paddingLeft: 2,
      children: /*#__PURE__*/_jsx(Text, {
        color: C.muted,
        children: "Stops any active edge-lock and moves Dock back to primary/built-in screen."
      })
    }), /*#__PURE__*/_jsxs(Box, {
      marginTop: 2,
      paddingLeft: 2,
      children: [/*#__PURE__*/_jsx(Text, {
        color: C.white,
        children: "Confirm?  "
      }), /*#__PURE__*/_jsx(Text, {
        color: C.green,
        bold: true,
        children: "[y]"
      }), /*#__PURE__*/_jsx(Text, {
        color: C.white,
        children: " yes    "
      }), /*#__PURE__*/_jsx(Text, {
        color: C.dim,
        children: "[n] / esc"
      }), /*#__PURE__*/_jsx(Text, {
        color: C.muted,
        children: " cancel"
      })]
    })]
  });
}

// ─── STATUS SCREEN ───────────────────────────────────────────
function StatusScreen({
  onBack,
  pin
}) {
  const [status] = useState(() => getDockStatus());
  const {
    exit
  } = useApp();
  useInput((input, key) => {
    if (key.escape || key.return) onBack();
    if (input === 'q') exit();
  });
  const lockLabel = status.lockActive && status.lockState ? `${status.lockState.displayName} (pid ${status.lockState.pid})` : pin;
  return /*#__PURE__*/_jsxs(Box, {
    flexDirection: "column",
    paddingLeft: 2,
    children: [/*#__PURE__*/_jsx(Box, {
      marginBottom: 1,
      children: /*#__PURE__*/_jsx(Text, {
        bold: true,
        color: C.accent,
        children: "  \u25CE Lock Dock Status"
      })
    }), /*#__PURE__*/_jsx(Divider, {}), /*#__PURE__*/_jsxs(Box, {
      marginTop: 1,
      paddingLeft: 2,
      children: [/*#__PURE__*/_jsx(Text, {
        color: C.muted,
        children: "Lock status:     "
      }), lockLabel ? /*#__PURE__*/_jsxs(Text, {
        color: C.green,
        bold: true,
        children: ["locked to ", lockLabel]
      }) : /*#__PURE__*/_jsx(Text, {
        color: C.muted,
        italic: true,
        children: "not pinned (follows cursor)"
      })]
    }), /*#__PURE__*/_jsxs(Box, {
      marginTop: 1,
      paddingLeft: 2,
      children: [/*#__PURE__*/_jsx(Text, {
        color: C.muted,
        children: "Current Dock:    "
      }), status.currentDockDisplayName ? /*#__PURE__*/_jsx(Text, {
        color: C.white,
        children: status.currentDockDisplayName
      }) : /*#__PURE__*/_jsx(Text, {
        color: C.dim,
        children: "unknown (grant Accessibility to detect)"
      })]
    }), /*#__PURE__*/_jsxs(Box, {
      marginTop: 1,
      paddingLeft: 2,
      children: [/*#__PURE__*/_jsx(Text, {
        color: C.muted,
        children: "Dock position:   "
      }), /*#__PURE__*/_jsx(Text, {
        color: C.white,
        children: status.dockPosition
      })]
    }), /*#__PURE__*/_jsxs(Box, {
      marginTop: 1,
      paddingLeft: 2,
      children: [/*#__PURE__*/_jsx(Text, {
        color: C.muted,
        children: "Accessibility:   "
      }), status.hasAccessibility ? /*#__PURE__*/_jsx(Text, {
        color: C.green,
        children: "granted"
      }) : /*#__PURE__*/_jsx(Text, {
        color: C.yellow,
        children: "not granted (needed for locking)"
      })]
    }), /*#__PURE__*/_jsx(Box, {
      marginTop: 1,
      children: /*#__PURE__*/_jsx(Divider, {})
    }), /*#__PURE__*/_jsx(Keys, {
      keys: ['↵ / esc  back', 'q quit']
    })]
  });
}

// ─── ROOT APP ────────────────────────────────────────────────
function App() {
  const [screen, setScreen] = useState('home');
  const [pin, setPin] = useState(() => getCurrentPin());
  const goHome = useCallback(() => setScreen('home'), []);
  if (screen === 'list') return /*#__PURE__*/_jsx(ListScreen, {
    onBack: goHome
  });
  if (screen === 'set') return /*#__PURE__*/_jsx(SetScreen, {
    onBack: goHome,
    onSuccess: n => {
      setPin(n);
    }
  });
  if (screen === 'reset') return /*#__PURE__*/_jsx(ResetScreen, {
    onBack: goHome,
    onReset: () => setPin(null)
  });
  if (screen === 'status') return /*#__PURE__*/_jsx(StatusScreen, {
    onBack: goHome,
    pin: pin
  });
  return /*#__PURE__*/_jsx(HomeScreen, {
    onSelect: setScreen,
    pin: pin
  });
}
const instance = render(/*#__PURE__*/_jsx(App, {}));
instance.waitUntilExit().then(() => process.exit(0));
