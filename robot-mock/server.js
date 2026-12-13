// Stand-in for the robot car: a mock rosbridge server with a simulated car
// driver node behind it. Speaks the same rosbridge v2 protocol (JSON over a
// WebSocket) as rosbridge_server on the Raspberry Pi, and prints every command.
//
//   npm run mock-robot            (listens on port 9090, like rosbridge)
//   PORT=9100 npm run mock-robot
//
// What it supports (just what the app uses, and strict about it):
//   advertise / unadvertise    - only geometry_msgs/msg/TwistStamped on /cmd_vel
//   publish                    - on /cmd_vel, after advertising it
//   subscribe / unsubscribe    - only sensor_msgs/msg/CompressedImage on the camera topic
//   call_service               - /rosapi/subscribers and /rosapi/publishers (who listens
//                                to / publishes a topic)
// Anything else gets the same kind of {"op": "status", "level": "error"} reply rosbridge sends.
//
// The simulated driver node does what the real one on the Pi should:
// sets the steering angle and speed, and stops the motor if no message arrives
// within the watchdog window.
//
// The simulated camera node publishes frames (PNG) of a made-up scene seen from
// the car, which moves as the car drives (see camera.js). It honours rosbridge's
// throttle_rate, and only draws frames while someone is watching.

const http = require('http');
const { WebSocketServer } = require('ws');
const { advancePose, renderFrame } = require('./camera');

const DRIVE_TOPIC = '/cmd_vel';
const DRIVE_MSG_TYPE = 'geometry_msgs/msg/TwistStamped';
const DRIVER_NODE = '/car_driver';
const MAX_STEERING_ANGLE = 45; // degrees
const TURN_RATE_AT_FULL_LOCK = 0.3; // twist.angular.z (rad/s) at full lock, like app.py
const DEFAULT_WATCHDOG_MS = 500; // stop the motor if no drive message arrives within this window
// Same as the app's default (src/api/config.ts). PNG frames from the mock; the real camera sends JPEG.
const CAMERA_TOPIC = process.env.CAMERA_TOPIC || '/camera/image_raw/compressed';
const CAMERA_MSG_TYPE = 'sensor_msgs/msg/CompressedImage';
const CAMERA_NODE = '/camera';
const DEFAULT_CAMERA = { fps: 15, width: 640, height: 480 };

function defaultLog(msg) {
  console.log(`[${new Date().toISOString().slice(11, 23)}] ${msg}`);
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * TwistStamped yaw rate (rad/s, positive = left) -> wheel angle in degrees, negative = left.
 * When reversing the yaw rate is flipped, so flip it back to get the wheel direction.
 */
function steeringDegrees(yawRate, speed) {
  const wheelRate = speed < 0 ? -yawRate : yawRate;
  const deg = Math.round((-wheelRate / TURN_RATE_AT_FULL_LOCK) * MAX_STEERING_ANGLE) || 0;
  return Math.max(-MAX_STEERING_ANGLE, Math.min(MAX_STEERING_ANGLE, deg));
}

const drivingFor = (speed) => (speed > 0 ? 'forward' : speed < 0 ? 'backward' : 'stop');

/** Wheel angle (degrees, negative = left) and speed -> the car's yaw rate (rad/s, positive = left). */
function yawRateFor(steeringAngle, speed) {
  const wheelRate = (-steeringAngle / MAX_STEERING_ANGLE) * TURN_RATE_AT_FULL_LOCK;
  return speed < 0 ? -wheelRate : wheelRate;
}

/**
 * Builds a mock rosbridge server (not yet listening). Returns a Node http.Server
 * with a `robot` property for tests:
 *   robot.state          - { steeringAngle (deg, negative = left), speed (m/s), driving }
 *   robot.pose           - where the simulated car is: { x, y (m), heading (rad, positive = left) }.
 *                          Moves while the camera is being watched.
 *   robot.driverRunning  - set false to simulate the car's driver node being down
 *   robot.cameraRunning  - set false to simulate the camera node being down (no frames,
 *                          and /rosapi/publishers lists nobody for the camera topic)
 *   robot.disconnectAll() - drop every client connection (like the Wi-Fi cutting out)
 *   robot.freezeClients() - current connections stay open but go silent: messages are
 *                           ignored and nothing is sent back (a dead link that never closes).
 *                           New connections work normally.
 * Options: watchdogMs (default 500), log (default prints to console),
 * camera ({ fps, width, height }; default 15 fps, 640 × 480).
 */
function createRobotServer({ watchdogMs = DEFAULT_WATCHDOG_MS, log = defaultLog, camera = {} } = {}) {
  const state = { steeringAngle: 0, speed: 0, driving: 'stop' };
  const robot = {
    state,
    pose: { x: 0, y: 0, heading: 0 },
    driverRunning: true,
    cameraRunning: true,
    disconnectAll: () => {},
    freezeClients: () => {},
  };
  const frozen = new WeakSet();
  let watchdog = null;

  // ---- simulated camera node ----
  const cam = { ...DEFAULT_CAMERA, ...camera };
  const viewers = new Map(); // socket -> { send, throttleMs, lastSent }
  let cameraTimer = null;
  let lastTick = 0;

  function cameraTick() {
    const now = Date.now();
    robot.pose = advancePose(robot.pose, state.speed, yawRateFor(state.steeringAngle, state.speed), (now - lastTick) / 1000);
    lastTick = now;
    if (!robot.cameraRunning) return;
    const due = [...viewers.values()].filter((v) => now - v.lastSent >= v.throttleMs);
    if (due.length === 0) return;
    const msg = {
      header: { stamp: { sec: Math.floor(now / 1000), nanosec: (now % 1000) * 1e6 }, frame_id: 'camera' },
      format: 'png',
      data: renderFrame(robot.pose, cam.width, cam.height).toString('base64'),
    };
    const json = JSON.stringify({ op: 'publish', topic: CAMERA_TOPIC, msg });
    for (const v of due) {
      v.lastSent = now;
      v.send(json);
    }
  }

  function updateCamera() {
    if (viewers.size > 0 && !cameraTimer) {
      lastTick = Date.now();
      cameraTimer = setInterval(cameraTick, Math.round(1000 / cam.fps));
    } else if (viewers.size === 0 && cameraTimer) {
      clearInterval(cameraTimer);
      cameraTimer = null;
    }
  }

  // ---- simulated car driver node ----
  function driverReceive(msg) {
    const speed = msg.twist?.linear?.x ?? 0;
    const steeringAngle = steeringDegrees(msg.twist?.angular?.z ?? 0, speed);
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
      if (frozen.has(socket)) return;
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
          if ('twist' in msg && !isObject(msg.twist)) return error('publish: twist must be a JSON object', m.id);
          for (const part of ['linear', 'angular']) {
            const vec = msg.twist?.[part];
            if (vec === undefined) continue;
            if (!isObject(vec)) return error(`publish: twist.${part} must be a JSON object`, m.id);
            for (const axis of ['x', 'y', 'z']) {
              if (axis in vec && !isNumber(vec[axis])) return error(`publish: twist.${part}.${axis} must be a number`, m.id);
            }
          }
          if (robot.driverRunning) driverReceive(msg);
          return;
        }

        case 'subscribe': {
          if (m.topic !== CAMERA_TOPIC) return error(`subscribe: the mock only publishes ${CAMERA_TOPIC}, not ${m.topic}`, m.id);
          if (m.type !== undefined && m.type !== CAMERA_MSG_TYPE) {
            return error(`subscribe: ${CAMERA_TOPIC} has type ${CAMERA_MSG_TYPE}, not ${m.type}`, m.id);
          }
          const throttleMs = isNumber(m.throttle_rate) && m.throttle_rate > 0 ? m.throttle_rate : 0;
          const send = (json) => !frozen.has(socket) && socket.readyState === socket.OPEN && socket.send(json);
          viewers.set(socket, { send, throttleMs, lastSent: 0 });
          log(`camera: client subscribed (${viewers.size} watching)`);
          return updateCamera();
        }

        case 'unsubscribe':
          if (viewers.delete(socket)) log(`camera: client unsubscribed (${viewers.size} watching)`);
          return updateCamera();

        case 'call_service': {
          if (m.service === '/rosapi/publishers') {
            const publishing = robot.cameraRunning && m.args?.topic === CAMERA_TOPIC;
            return reply({
              op: 'service_response',
              id: m.id,
              service: m.service,
              values: { publishers: publishing ? [CAMERA_NODE] : [] },
              result: true,
            });
          }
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

    socket.on('close', () => {
      viewers.delete(socket);
      updateCamera();
      log(`client disconnected (${who})`);
    });
  });

  robot.freezeClients = () => {
    for (const client of wss.clients) frozen.add(client);
    log('froze current connections (simulated dead link)');
  };
  robot.disconnectAll = () => {
    for (const client of wss.clients) client.terminate();
  };
  server.on('close', () => {
    clearTimeout(watchdog);
    viewers.clear();
    updateCamera();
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

module.exports = {
  createRobotServer,
  lanAddresses,
  MAX_STEERING_ANGLE,
  TURN_RATE_AT_FULL_LOCK,
  DRIVE_TOPIC,
  DRIVE_MSG_TYPE,
  CAMERA_TOPIC,
  CAMERA_MSG_TYPE,
};

if (require.main === module) {
  const PORT = process.env.PORT ? Number(process.env.PORT) : 9090; // PORT=0 picks any free port
  // 0.0.0.0 = accept connections from other devices (phones), not just this computer.
  const server = createRobotServer();
  server.listen(PORT, '0.0.0.0', () => {
    const { port } = server.address();
    defaultLog(`Mock rosbridge listening on port ${port}`);
    defaultLog(`  This computer:            ws://localhost:${port}`);
    for (const ip of lanAddresses()) defaultLog(`  Phones on the same Wi-Fi: ws://${ip}:${port}`);
    defaultLog(`Topic: ${DRIVE_TOPIC} [${DRIVE_MSG_TYPE}]. Services: /rosapi/subscribers, /rosapi/publishers`);
    defaultLog(`Camera: ${CAMERA_TOPIC} [${CAMERA_MSG_TYPE}], up to ${DEFAULT_CAMERA.fps} fps`);
  });
}
