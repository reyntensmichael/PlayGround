#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
cd "$PROJECT_DIR"
PORT="${PORT:-3000}"
[[ "$PORT" =~ ^[0-9]+$ ]] && (( PORT > 0 && PORT < 65536 )) || { echo "Invalid PORT: $PORT" >&2; exit 1; }
export PORT

# Keep all source and build output in the project; worker directories hold metadata only.
if [[ -f package.json ]]; then
  if [[ -f package-lock.json ]]; then
    /usr/bin/time -p npm ci --no-audit --no-fund
  else
    /usr/bin/time -p npm install --no-audit --no-fund
  fi
  if /usr/bin/time -p node -e "const p=require('./package.json');process.exit(p.scripts?.build?0:1)"; then
    /usr/bin/time -p npm run build
  fi
fi

STATIC_DIR="${STATIC_DIR:-$PROJECT_DIR/dist}"
if [[ -f "$PROJECT_DIR/index.html" && ! -f "$STATIC_DIR/index.html" ]]; then
  STATIC_DIR="$PROJECT_DIR"
fi
STATIC_DIR="$(cd -- "$STATIC_DIR" 2>/dev/null && pwd -P)" || {
  echo "Static build directory does not exist: ${STATIC_DIR:-$PROJECT_DIR/dist}" >&2
  exit 1
}
case "$STATIC_DIR/" in
  "$PROJECT_DIR/"|"$PROJECT_DIR"/*/) ;;
  *) echo "Static build directory must be inside $PROJECT_DIR: $STATIC_DIR" >&2; exit 1 ;;
esac
[[ -f "$STATIC_DIR/index.html" ]] || {
  echo "No built index.html found in $STATIC_DIR. Add the application source/build output before starting the preview." >&2
  exit 1
}

METADATA_DIR="${OPENCODE_WEB_DIR:-${RUNNER_TEMP:-/tmp}/omgithub-web}"
/usr/bin/time -p mkdir -p "$METADATA_DIR"
PROJECT_JSON="$PROJECT_DIR"
STATIC_JSON="$STATIC_DIR"
METADATA_JSON="$METADATA_DIR/deployment-output.json"
/usr/bin/time -p node -e 'const fs=require("node:fs");fs.writeFileSync(process.argv[1],JSON.stringify({project:process.argv[2],directory:process.argv[3]}))' \
  "$METADATA_JSON" "$PROJECT_JSON" "$STATIC_JSON"
echo "Serving $STATIC_DIR on 0.0.0.0:$PORT"

# The server runs in the foreground so the controller can own its lifecycle.
/usr/bin/time -p node --input-type=module - "$STATIC_DIR" <<'NODE'
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
const root = resolve(process.argv[2]);
const port = Number(process.env.PORT || 3000);
const mime = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png',
  '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.glb':'model/gltf-binary',
  '.wasm':'application/wasm', '.ico':'image/x-icon', '.woff2':'font/woff2'
};
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let file = resolve(root, `.${pathname}`);
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end('Forbidden'); return; }
    let info;
    try { info = await stat(file); } catch {}
    if (info?.isDirectory()) file = resolve(file, 'index.html');
    let body;
    try { body = await readFile(file); }
    catch {
      if (req.method === 'GET' && !extname(pathname)) {
        file = resolve(root, 'index.html');
        body = await readFile(file);
      } else { res.writeHead(404).end('Not found'); return; }
    }
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream', 'Cache-Control':'no-store' });
    if (req.method === 'HEAD') res.end(); else res.end(body);
  } catch (error) {
    console.error(error);
    res.writeHead(500).end('Internal server error');
  }
});
server.listen(port, '0.0.0.0');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
NODE
