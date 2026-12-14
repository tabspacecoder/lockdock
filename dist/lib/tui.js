import React, { useState, useCallback } from 'react';
import { render, Box, Text, useApp, useInput } from 'ink';
import { getDockStatus, getDisplays, getCurrentPin, lockDockDisplay, moveDockDisplayOnce, resetDockPin } from './dock.js';

// ─── Theme ───────────────────────────────────────────────────
import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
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
        const res = lockDockDisplay(chosen, {
          promptAccessibility: true
        });
        setDone({
          ok: true,
          mode: res.mode,
          name: res.display?.name || chosen.name
        });
        onSuccess(res.mode === 'locked' ? res.display?.name || chosen.name : null);
      } catch (e) {
        const msg = e.message || String(e);
        const needsPermission = e.code === 'ACCESSIBILITY_REQUIRED' || msg.includes('not a trusted') || msg.includes('Accessibility') || msg.includes('permission');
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
export function startTui() {
  const instance = render(/*#__PURE__*/_jsx(App, {}));
  instance.waitUntilExit().then(() => process.exit(0));
}