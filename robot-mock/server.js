// Stand-in for the robot car. Implements the same HTTP API the real robot
// should expose (see README.md, "Robot API") and prints every command it gets.
//
//   npm run mock-robot            (listens on port 8000)
//   PORT=9000 npm run mock-robot
//
// No dependencies: uses only Node's built-in http module.
// Tests import createRobotServer() instead of running this file directly.

const http = require('http');

const MAX_STEERING_ANGLE = 45;
const DEFAULT_WATCHDOG_MS = 500; // stop if no "forward"/"backward" arrives within this window
const DRIVE_COMMANDS = ['forward', 'backward', 'stop'];

function defaultLog(msg) {
  console.log(`[${new Date().toISOString().slice(11, 23)}] ${msg}`);
}

function send(res, code, body) {
  res.writeHead(code, {
    'Content-Type': 'application/json',
    // Allow the web build of the app (a different origin) to call us.
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve(null);
      }
    });
  });
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Builds a mock robot HTTP server (not yet listening).
 * Options: watchdogMs (default 500), log (default prints to console).
 */
function createRobotServer({ watchdogMs = DEFAULT_WATCHDOG_MS, log = defaultLog } = {}) {
  const state = { steeringAngle: 0, driving: 'stop' };
  let watchdog = null;
  // Highest sequence number seen per endpoint. Older commands are ignored.
  const lastSeq = { steering: -Infinity, drive: -Infinity };

  // Returns true if this command is older than one already applied.
  function isStale(endpoint, body) {
    if (typeof body.seq !== 'number') return false; // seq is optional (e.g. manual curl tests)
    if (body.seq <= lastSeq[endpoint]) {
      log(`ignored stale ${endpoint} command (seq ${body.seq})`);
      return true;
    }
    lastSeq[endpoint] = body.seq;
    return false;
  }

  function setDriving(command, reason) {
    if (state.driving !== command) log(`drive -> ${command}${reason ? ` (${reason})` : ''}`);
    state.driving = command;
  }

  const status = () => ({ ok: true, ...state });

  const server = http.createServer(async (req, res) => {
    const path = (req.url || '/').split('?')[0];

    if (req.method === 'OPTIONS') return send(res, 204);

    if (req.method === 'GET' && path === '/status') return send(res, 200, status());

    if (req.method === 'POST' && path === '/steering') {
      const body = await readJson(req);
      if (!isObject(body)) return send(res, 400, { ok: false, error: 'body must be a JSON object' });
      const angle = body.angle;
      if (typeof angle !== 'number' || !Number.isFinite(angle)) {
        return send(res, 400, { ok: false, error: 'angle must be a number' });
      }
      if (isStale('steering', body)) return send(res, 200, status());
      state.steeringAngle = Math.max(-MAX_STEERING_ANGLE, Math.min(MAX_STEERING_ANGLE, Math.round(angle)));
      log(`steering -> ${state.steeringAngle}°`);
      return send(res, 200, status());
    }

    if (req.method === 'POST' && path === '/drive') {
      const body = await readJson(req);
      if (!isObject(body)) return send(res, 400, { ok: false, error: 'body must be a JSON object' });
      const command = body.command;
      if (!DRIVE_COMMANDS.includes(command)) {
        return send(res, 400, { ok: false, error: 'command must be "forward", "backward" or "stop"' });
      }
      if (isStale('drive', body)) return send(res, 200, status());
      clearTimeout(watchdog);
      setDriving(command);
      if (command !== 'stop') {
        watchdog = setTimeout(() => setDriving('stop', 'watchdog: no heartbeat'), watchdogMs);
      }
      return send(res, 200, status());
    }

    send(res, 404, { ok: false, error: `no route for ${req.method} ${path}` });
  });

  server.on('close', () => clearTimeout(watchdog));
  return server;
}

module.exports = { createRobotServer, MAX_STEERING_ANGLE };

/** This computer's addresses on the local network (what a phone on the same Wi-Fi uses). */
function lanAddresses() {
  return Object.values(require('os').networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
}

module.exports.lanAddresses = lanAddresses;

if (require.main === module) {
  const PORT = process.env.PORT ? Number(process.env.PORT) : 8000; // PORT=0 picks any free port
  // 0.0.0.0 = accept connections from other devices (phones), not just this computer.
  const server = createRobotServer();
  server.listen(PORT, '0.0.0.0', () => {
    const { port } = server.address();
    defaultLog(`Mock robot listening on port ${port}`);
    defaultLog(`  This computer:            http://localhost:${port}`);
    for (const ip of lanAddresses()) defaultLog(`  Phones on the same Wi-Fi: http://${ip}:${port}`);
    defaultLog('Endpoints: GET /status, POST /steering {angle}, POST /drive {command}');
  });
}
