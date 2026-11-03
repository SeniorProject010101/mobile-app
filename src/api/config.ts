// Shared settings for talking to the robot car.
// Change DEFAULT_ROBOT_URL to the robot's address once it is on the network
// (it can also be changed from inside the app).

export const DEFAULT_ROBOT_URL = 'http://localhost:8000';

// Front wheels turn at most this many degrees left or right of center.
export const MAX_STEERING_ANGLE = 45;

// HTTP endpoints the robot must expose. See README.md ("Robot API").
export const ENDPOINTS = {
  status: '/status', // GET
  steering: '/steering', // POST { angle }
  drive: '/drive', // POST { command: "forward" | "stop" }
} as const;

// How long to wait for the robot before giving up on a request.
export const REQUEST_TIMEOUT_MS = 1500;

// While the forward button is held, "forward" is re-sent this often.
// The robot should stop on its own if it hears nothing for ROBOT_WATCHDOG_MS,
// so the car halts if the phone disconnects mid-drive.
export const DRIVE_HEARTBEAT_MS = 200;
export const ROBOT_WATCHDOG_MS = 500;

// Minimum gap between steering updates while the slider is being dragged.
export const STEERING_SEND_INTERVAL_MS = 100;

// How often the app checks whether the robot is reachable.
export const STATUS_POLL_MS = 2000;
