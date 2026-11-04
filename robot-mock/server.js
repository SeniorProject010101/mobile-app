// Stand-in for the robot car: a mock rosbridge server with a simulated car
// driver node behind it. Speaks the same rosbridge v2 protocol (JSON over a
// WebSocket) as rosbridge_server on the Raspberry Pi, and prints every command.
//
//   npm run mock-robot            (listens on port 9090, like rosbridge)
//   PORT=9100 npm run mock-robot
//
// What it supports (just what the app uses, and strict about it):
//   advertise / unadvertise    - only ackermann_msgs/msg/AckermannDrive on /drive_cmd
//   publish                    - on /drive_cmd, after advertising it
//   call_service               - /rosapi/subscribers (who listens to a topic)
// Anything else gets the same kind of {"op": "status", "level": "error"} reply rosbridge sends.
//
// The simulated driver node does what the real one on the Pi should:
// sets the steering angle and speed, and stops the motor if no message arrives
// within the watchdog window.

const http = require('http');
const { WebSocketServer } = require('ws');

const DRIVE_TOPIC = '/drive_cmd';
const DRIVE_MSG_TYPE = 'ackermann_msgs/msg/AckermannDrive';
const DRIVER_NODE = '/car_driver';
const MAX_STEERING_ANGLE = 45; // degrees
const DEFAULT_WATCHDOG_MS = 500; // stop the motor if no drive message arrives within this window

function defaultLog(msg) {
  console.log(`[${new Date().toISOString().slice(11, 23)}] ${msg}`);
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

/** ROS AckermannDrive (radians, positive = left) -> degrees, negative = left. */
function steeringDegrees(radians) {
  const deg = Math.round((-radians * 180) / Math.PI) || 0;
  return Math.max(-MAX_STEERING_ANGLE, Math.min(MAX_STEERING_ANGLE, deg));
}

const drivingFor = (speed) => (speed > 0 ? 'forward' : speed < 0 ? 'backward' : 'stop');

/**
 * Builds a mock rosbridge server (not yet listening). Returns a Node http.Server
 * with a `robot` property for tests:
 *   robot.state          - { steeringAngle (deg, negative = left), speed (m/s), driving }
 *   robot.driverRunning  - set false to simulate the car's driver node being down
 *   robot.disconnectAll() - drop every client connection (like the Wi-Fi cutting out)
 * Options: watchdogMs (default 500), log (default prints to console).
 */
function createRobotServer({ watchdogMs = DEFAULT_WATCHDOG_MS, log = defaultLog } = {}) {
  const state = { steeringAngle: 0, speed: 0, driving: 'stop' };
  const robot = { state, driverRunning: true, disconnectAll: () => {} };
  let watchdog = null;

  // ---- simulated car driver node ----
  function driverReceive(msg) {
    const steeringAngle = steeringDegrees(msg.steering_angle ?? 0);
    const speed = msg.speed ?? 0;
    const driving = drivingFor(speed);
    if (steeringAngle !== state.steeringAngle) log(`steering -> ${steeringAngle}°`);
    if (driving !== state.driving) log(`drive -> ${driving}${speed ? ` (${speed} m/s)` : ''}`);
    Object.assign(state, { steeringAngle, speed, driving });

    clearTimeout(watchdog);
    if (speed !== 0) {
      watchdog = setTimeout(() => {
        Object.assign(state, { speed: 0, driving: 'stop' });
        log('drive -> stop (watchdog: no message)');
      }, watchdogMs);
    }
  }

  // ---- rosbridge ----
  const server = http.createServer((_req, res) => {
    res.writeHead(426, { 'Content-Type': 'text/plain' });
    res.end('This is a mock rosbridge server. Connect with a WebSocket (ws://).\n');
  });
  const wss = new WebSocketServer({ server });

  wss.on('connection', (socket, req) => {
    const advertised = new Set();
    const who = req.socket.remoteAddress;
    log(`client connected (${who})`);

    const reply = (message) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(message));
    const error = (msg, id) => {
      log(`error: ${msg}`);
      reply({ op: 'status', level: 'error', msg, ...(id !== undefined && { id }) });
    };

    socket.on('message', (raw) => {
      let m;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return error('Unable to load JSON: message is not valid JSON');
      }
      if (!isObject(m) || typeof m.op !== 'string') return error('Received a message without an op');

      switch (m.op) {
        case 'advertise':
          if (m.topic !== DRIVE_TOPIC) return error(`advertise: the mock only knows ${DRIVE_TOPIC}, not ${m.topic}`, m.id);
          if (m.type !== DRIVE_MSG_TYPE) {
            return error(`advertise: ${DRIVE_TOPIC} has type ${DRIVE_MSG_TYPE}, not ${m.type}`, m.id);
          }
          advertised.add(m.topic);
          return log(`advertised ${m.topic} [${m.type}]`);

        case 'unadvertise':
          advertised.delete(m.topic);
          return;

        case 'publish': {
          if (!advertised.has(m.topic)) return error(`publish: advertise ${m.topic} before publishing to it`, m.id);
          const msg = m.msg;
          if (!isObject(msg)) return error('publish: msg must be a JSON object', m.id);
          for (const field of ['steering_angle', 'speed']) {
            if (field in msg && !isNumber(msg[field])) return error(`publish: ${field} must be a number`, m.id);
          }
          if (robot.driverRunning) driverReceive(msg);
          return;
        }

        case 'call_service': {
          if (m.service === '/rosapi/subscribers') {
            const listening = robot.driverRunning && m.args?.topic === DRIVE_TOPIC;
            return reply({
              op: 'service_response',
              id: m.id,
              service: m.service,
              values: { subscribers: listening ? [DRIVER_NODE] : [] },
              result: true,
            });
          }
          error(`call_service: service ${m.service} does not exist`, m.id);
          return reply({ op: 'service_response', id: m.id, service: m.service, values: `Service ${m.service} does not exist`, result: false });
        }

        default:
          return error(`Unsupported op ${m.op}`, m.id);
      }
    });

    socket.on('close', () => log(`client disconnected (${who})`));
  });

  robot.disconnectAll = () => {
    for (const client of wss.clients) client.terminate();
  };
  server.on('close', () => {
    clearTimeout(watchdog);
    robot.disconnectAll();
    wss.close();
  });
  server.robot = robot;
  return server;
}

/** This computer's addresses on the local network (what a phone on the same Wi-Fi uses). */
function lanAddresses() {
  return Object.values(require('os').networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
}

module.exports = { createRobotServer, lanAddresses, MAX_STEERING_ANGLE, DRIVE_TOPIC, DRIVE_MSG_TYPE };

if (require.main === module) {
  const PORT = process.env.PORT ? Number(process.env.PORT) : 9090; // PORT=0 picks any free port
  // 0.0.0.0 = accept connections from other devices (phones), not just this computer.
  const server = createRobotServer();
  server.listen(PORT, '0.0.0.0', () => {
    const { port } = server.address();
    defaultLog(`Mock rosbridge listening on port ${port}`);
    defaultLog(`  This computer:            ws://localhost:${port}`);
    for (const ip of lanAddresses()) defaultLog(`  Phones on the same Wi-Fi: ws://${ip}:${port}`);
    defaultLog(`Topic: ${DRIVE_TOPIC} [${DRIVE_MSG_TYPE}]. Service: /rosapi/subscribers`);
  });
}
