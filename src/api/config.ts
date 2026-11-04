// Shared settings for talking to the robot car.
//
// Starting robot address (see robotAddress.ts):
//   - web: the same computer the page came from, port ROBOT_PORT
//   - phone (Expo Go): the computer running Expo, port ROBOT_PORT
//   - to use a fixed address instead (e.g. the real robot), start Expo with
//     EXPO_PUBLIC_ROBOT_URL=http://<robot-ip>:8000
// It can always be changed in the app's address box.

export const ROBOT_PORT = 8000;

// Front wheels turn at most this many degrees left or right of center.
export const MAX_STEERING_ANGLE = 45;

// HTTP endpoints the robot must expose. See README.md ("Robot API").
export const ENDPOINTS = {
  status: '/status', // GET
  steering: '/steering', // POST { angle }
  drive: '/drive', // POST { command: "forward" | "backward" | "stop" }
} as const;

// How long to wait for the robot before giving up on a request.
export const REQUEST_TIMEOUT_MS = 1500;

// While forward or backward is held, that command is re-sent this often.
// The robot should stop on its own if it hears nothing for ROBOT_WATCHDOG_MS,
// so the car halts if the phone disconnects mid-drive.
export const DRIVE_HEARTBEAT_MS = 200;
export const ROBOT_WATCHDOG_MS = 500;

// While a left/right arrow is held, the wheels turn STEERING_STEP_DEG every
// STEERING_TICK_MS (3° per 50 ms = 60°/s, so straight to full lock in 0.75 s).
// A quick tap turns them one step.
export const STEERING_STEP_DEG = 3;
export const STEERING_TICK_MS = 50;

// Minimum gap between steering updates sent to the robot.
export const STEERING_SEND_INTERVAL_MS = 100;

// How often the app checks whether the robot is reachable.
export const STATUS_POLL_MS = 2000;
