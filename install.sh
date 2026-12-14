#!/usr/bin/env bash
set -euo pipefail

BLD=$'\e[1m'; GRN=$'\e[32m'; CYN=$'\e[36m'; YLW=$'\e[33m'; RED=$'\e[31m'; RST=$'\e[0m'; DIM=$'\e[2m'

echo
echo "${BLD}${CYN}  ╔══════════════════════════════════╗${RST}"
echo "${BLD}${CYN}  ║    Lock Dock  ·  installer        ║${RST}"
echo "${BLD}${CYN}  ╚══════════════════════════════════╝${RST}"
echo

[[ "$(uname)" == "Darwin" ]] || { echo "${RED}  ✖ macOS only.${RST}"; exit 1; }
command -v node &>/dev/null || { echo "${RED}  ✖ Node.js not found. Install from https://nodejs.org${RST}"; exit 1; }

NODE_VER=$(node -e "process.stdout.write(process.versions.node)")
MAJOR=${NODE_VER%%.*}
(( MAJOR >= 18 )) || { echo "${RED}  ✖ Node.js 18+ required (found v${NODE_VER}).${RST}"; exit 1; }
echo "  ${DIM}Node.js v${NODE_VER} ✔${RST}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_DIR="$HOME/.lock-dock"
BIN_PATH="/usr/local/bin/lock-dock"
MCP_BIN_PATH="/usr/local/bin/lock-dock-mcp"

echo "  Installing to ${CYN}${INSTALL_DIR}${RST}…"
rm -rf "$INSTALL_DIR"
mkdir -p "$INSTALL_DIR/bin" "$INSTALL_DIR/dist/lib" "$INSTALL_DIR/native"

if [[ ! -f "$SCRIPT_DIR/dist/index.js" || ! -d "$SCRIPT_DIR/dist/lib" ]]; then
  echo "  Building dist/…"
  (cd "$SCRIPT_DIR" && npm install && npm run build)
fi

cp    "$SCRIPT_DIR/dist/index.js"    "$INSTALL_DIR/dist/index.js"
cp -r "$SCRIPT_DIR/dist/lib/"*       "$INSTALL_DIR/dist/lib/"
if [[ -f "$SCRIPT_DIR/dist/dock-helper" ]]; then
  cp  "$SCRIPT_DIR/dist/dock-helper" "$INSTALL_DIR/dist/dock-helper"
  chmod +x "$INSTALL_DIR/dist/dock-helper"
elif command -v swiftc &>/dev/null && [[ -f "$SCRIPT_DIR/native/dock-helper.swift" ]]; then
  swiftc -O -module-cache-path /tmp/swift-module-cache "$SCRIPT_DIR/native/dock-helper.swift" -o "$INSTALL_DIR/dist/dock-helper" || true
fi
[[ -f "$SCRIPT_DIR/native/dock-helper.swift" ]] && cp "$SCRIPT_DIR/native/dock-helper.swift" "$INSTALL_DIR/native/"
cp    "$SCRIPT_DIR/index.js"             "$INSTALL_DIR/"
cp    "$SCRIPT_DIR/package.json"         "$INSTALL_DIR/"
cp    "$SCRIPT_DIR/bin/lock-dock.js"     "$INSTALL_DIR/bin/"
cp    "$SCRIPT_DIR/bin/lock-dock-mcp.js" "$INSTALL_DIR/bin/"
chmod +x "$INSTALL_DIR/bin/lock-dock.js" "$INSTALL_DIR/bin/lock-dock-mcp.js"

if [[ -d "$SCRIPT_DIR/node_modules" ]]; then
  cp -r "$SCRIPT_DIR/node_modules" "$INSTALL_DIR/"
else
  [[ -f "$SCRIPT_DIR/package-lock.json" ]] && cp "$SCRIPT_DIR/package-lock.json" "$INSTALL_DIR/"
  echo "  Installing dependencies…"
  (cd "$INSTALL_DIR" && npm install --omit=dev --silent 2>/dev/null || npm install --omit=dev 2>&1 | tail -3)
fi
echo "  ${GRN}Files installed ✔${RST}"

echo "  Linking commands…"
LAUNCHER="#!/usr/bin/env bash
exec node \"${INSTALL_DIR}/dist/index.js\" \"\$@\""
MCP_LAUNCHER="#!/usr/bin/env bash
exec node \"${INSTALL_DIR}/bin/lock-dock-mcp.js\" \"\$@\""
BIN_DIR="$(dirname "$BIN_PATH")"

if mkdir -p "$BIN_DIR" 2>/dev/null && printf '%s\n' "$LAUNCHER" > "$BIN_PATH" 2>/dev/null && printf '%s\n' "$MCP_LAUNCHER" > "$MCP_BIN_PATH" 2>/dev/null; then
  chmod +x "$BIN_PATH" "$MCP_BIN_PATH"
  echo "  ${GRN}✔ lock-dock → ${BIN_PATH}${RST}"
  echo "  ${GRN}✔ lock-dock-mcp → ${MCP_BIN_PATH}${RST}"
else
  echo "  ${YLW}⚠  Needs sudo to write to ${BIN_DIR}…${RST}"
  sudo mkdir -p "$BIN_DIR"
  echo "$LAUNCHER" | sudo tee "$BIN_PATH" > /dev/null
  echo "$MCP_LAUNCHER" | sudo tee "$MCP_BIN_PATH" > /dev/null
  sudo chmod +x "$BIN_PATH" "$MCP_BIN_PATH"
  echo "  ${GRN}✔ lock-dock → ${BIN_PATH}${RST}"
  echo "  ${GRN}✔ lock-dock-mcp → ${MCP_BIN_PATH}${RST}"
fi

echo
echo "${BLD}  ✔ Done! Run:  ${CYN}lock-dock${RST}"
echo
