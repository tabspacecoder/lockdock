# Lock Dock

```
  ╔═══════════════════════════════════════════════════════════════════════╗
  ║ ██╗      ██████╗  ██████╗██╗  ██╗   ██████╗  ██████╗  ██████╗██╗  ██╗ ║
  ║ ██║     ██╔═══██╗██╔════╝██║ ██╔╝   ██╔══██╗██╔═══██╗██╔════╝██║ ██╔╝ ║
  ║ ██║     ██║   ██║██║     █████╔╝    ██║  ██║██║   ██║██║     █████╔╝  ║
  ║ ██║     ██║   ██║██║     ██╔═██╗    ██║  ██║██║   ██║██║     ██╔═██╗  ║
  ║ ███████╗╚██████╔╝╚██████╗██║  ██╗   ██████╔╝╚██████╔╝╚██████╗██║  ██╗ ║
  ║ ╚══════╝ ╚═════╝  ╚═════╝╚═╝  ╚═╝   ╚═════╝  ╚═════╝  ╚═════╝╚═╝  ╚═╝ ║
  ║ Lock Dock • Pin your Dock to any monitor                              ║
  ╚═══════════════════════════════════════════════════════════════════════╝
```

**An interactive terminal UI, CLI, and MCP server to move and lock your macOS Dock to a specific monitor.**

Built with [Ink](https://github.com/vadimdemedes/ink) and a native CoreGraphics Swift helper.

---

## Install

One command installs Lock Dock globally (`lock-dock` and `lock-dock-mcp`):

```bash
curl -fsSL https://raw.githubusercontent.com/tabspacecoder/lockdock/main/install-from-github.sh | bash
```

Then run the interactive TUI:

```bash
lock-dock
```

> **Requirements:** macOS 10.15 Catalina or later · Node.js 18+ · Swift compiler (`swiftc`, included with Xcode / Command Line Tools) for background edge locking · Accessibility permission (`System Settings → Privacy & Security → Accessibility`)

---

## Usage

### Interactive TUI

```
  ╔═══════════════════════════════════════════════════════════════════════╗
  ║ ██╗      ██████╗  ██████╗██╗  ██╗   ██████╗  ██████╗  ██████╗██╗  ██╗ ║
  ║ ██║     ██╔═══██╗██╔════╝██║ ██╔╝   ██╔══██╗██╔═══██╗██╔════╝██║ ██╔╝ ║
  ║ ██║     ██║   ██║██║     █████╔╝    ██║  ██║██║   ██║██║     █████╔╝  ║
  ║ ██║     ██║   ██║██║     ██╔═██╗    ██║  ██║██║   ██║██║     ██╔═██╗  ║
  ║ ███████╗╚██████╔╝╚██████╗██║  ██╗   ██████╔╝╚██████╔╝╚██████╗██║  ██╗ ║
  ║ ╚══════╝ ╚═════╝  ╚═════╝╚═╝  ╚═╝   ╚═════╝  ╚═════╝  ╚═════╝╚═╝  ╚═╝ ║
  ║ Lock Dock • Pin your Dock to any monitor                              ║
  ╚═══════════════════════════════════════════════════════════════════════╝

  ▶ ◈ List displays     Show connected monitors
    ⊕ Lock Dock          Pin Dock to a display
    ↺ Reset / Unpin      Dock follows cursor
    ◎ Status             Current lock setting
    × Quit

  Dock lock: LG UltraWide
  ────────────────────────────────────
  ↑↓ navigate   enter select   q quit
```

### Screens

| Screen | What it does |
|---|---|
| **List displays** | Shows connected monitors with resolution, primary/Retina tags, and active lock/Dock indicators |
| **Lock Dock** | Arrow-key picker to move and lock the Dock to a monitor (offers `[m]` one-time move if Accessibility is not granted) |
| **Reset / Unpin** | Stops the background edge lock and moves the Dock back to the built-in/primary display |
| **Status** | Shows lock state, current Dock display, Dock edge position (`bottom`/`left`/`right`), and Accessibility status |

### Keyboard shortcuts

| Key | Action |
|---|---|
| `↑` / `↓` | Navigate menu |
| `Enter` / `Space` | Select |
| `Esc` | Go back |
| `q` | Quit anywhere |

---

## CLI (for scripts & agents)

Run subcommands non-interactively (pass `--json` for machine-readable output):

```bash
lock-dock list --json
lock-dock status --json
lock-dock lock "LG UltraWide" --json
lock-dock lock primary --move-only-if-denied --json
lock-dock move primary --json
lock-dock unlock --reset --json
```

Displays can be targeted by numeric display ID, hardware UUID, exact or partial name, `"primary"`, or `"built-in"`.

| Command | Description |
|---|---|
| `lock-dock` | Launch interactive TUI |
| `lock-dock list [--json]` | List connected displays |
| `lock-dock status [--json]` | Show lock state, Dock display, Dock edge, and Accessibility status |
| `lock-dock lock <display> [--move-only-if-denied] [--json]` | Move and lock Dock to a display (exits `2` if Accessibility permission is missing unless `--move-only-if-denied` is set) |
| `lock-dock move <display> [--json]` | Move Dock once without starting the background edge lock |
| `lock-dock unlock [--reset] [--json]` | Stop the background edge lock (with `--reset`, also move Dock back to built-in/primary) |
| `lock-dock mcp` | Start the MCP stdio server |

---

## MCP Server (for AI agents)

Lock Dock includes an official `@modelcontextprotocol/sdk` stdio server (`lock-dock mcp` or `lock-dock-mcp`).

### Tools

| Tool | Description |
|---|---|
| `list_displays` | List connected monitors with IDs, stable UUIDs, resolutions, primary/Retina flags, and Dock/lock indicators |
| `get_dock_status` | Inspect active lock state, Dock edge orientation, current Dock display, Accessibility permission, and displays |
| `lock_dock` | Lock the Dock to `display`; returns structured `ACCESSIBILITY_REQUIRED` guidance if permission is missing, or moves once if `moveOnlyIfDenied: true` |
| `move_dock` | Move the Dock once to `display` without background locking |
| `unlock_dock` | Stop the active edge lock, with optional `resetToPrimary: true` |

### Client configuration

```json
{
  "mcpServers": {
    "lock-dock": {
      "command": "lock-dock-mcp"
    }
  }
}
```

Or using `lock-dock` directly:

```json
{
  "mcpServers": {
    "lock-dock": {
      "command": "lock-dock",
      "args": ["mcp"]
    }
  }
}
```

---

## How it works

macOS does not provide a persistent defaults key for locking the Dock to a monitor—it moves the Dock whenever the pointer pushes against the active Dock edge (`bottom`, `left`, or `right`).

1. **Display identification**: Uses `CGGetActiveDisplayList`, `CGDisplayCreateUUIDFromDisplayID`, and `IOKit` EDID serial metadata to build stable display fingerprints across port swaps and sleep/wake cycles.
2. **Dock relocation**: Sweeps the cursor from an approach point into the active Dock edge using `CGWarpMouseCursorPosition` and synthetic `mouseMoved` `CGEvent`s (suppressing interfering hardware pointer events during relocation), then restores the cursor.
3. **Background edge lock**: Runs a detached `CGEventTap` daemon (`native/dock-helper.swift`) that blocks `mouseMoved` events inside the 10px edge trigger zone on non-anchor displays (while permitting 1px hot-corner activation) and re-anchors on display changes, wake, and screen unlock.
4. **Fallback**: If `swiftc` is unavailable, display discovery and one-time Dock relocation fall back to JXA (`osascript -l JavaScript`).

---

## Manual install (from source)

If you prefer to clone and install manually:

```bash
git clone https://github.com/tabspacecoder/lockdock.git
cd lockdock
bash install.sh
```

For local development & tests:

```bash
npm install
npm run build
npm test
```

---

## Uninstall

```bash
rm -rf ~/.lock-dock
sudo rm -f /usr/local/bin/lock-dock /usr/local/bin/lock-dock-mcp
```

---

## License

MIT © [tabspacecoder](https://github.com/tabspacecoder)
