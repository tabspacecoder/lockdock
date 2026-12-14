import React, { useState, useCallback } from 'react';
import { render, Box, Text, useApp, useInput } from 'ink';
import {
  getDockStatus,
  getDisplays,
  getCurrentPin,
  lockDockDisplay,
  moveDockDisplayOnce,
  resetDockPin,
} from './dock.js';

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
        const res = lockDockDisplay(chosen, { promptAccessibility: true });
        setDone({ ok: true, mode: res.mode, name: res.display?.name || chosen.name });
        onSuccess(res.mode === 'locked' ? (res.display?.name || chosen.name) : null);
      } catch (e) {
        const msg = e.message || String(e);
        const needsPermission = e.code === 'ACCESSIBILITY_REQUIRED' || msg.includes('not a trusted') || msg.includes('Accessibility') || msg.includes('permission');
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
            <Text color={active ? C.accent : C.white} bold={active}>[{i + 1}] {d.name}</Text>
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

export function startTui() {
  const instance = render(<App />);
  instance.waitUntilExit().then(() => process.exit(0));
}
