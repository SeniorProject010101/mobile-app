// Shared settings for talking to the robot car through rosbridge.
//
// The car runs ROS 2 on a Raspberry Pi. rosbridge_server on the Pi turns
// WebSocket JSON messages from the app into ROS topics. See README.md ("ROS interface").
//
// Starting robot address (see robotAddress.ts):
//   - web: the same computer the page came from, port ROBOT_PORT
//   - phone (Expo Go): Pi address from connect.sh, or set EXPO_PUBLIC_ROBOT_URL=mock for Expo host
//   - to use a fixed address instead (e.g. the real robot), start Expo with
//     EXPO_PUBLIC_ROBOT_URL=ws://<pi-ip>:9090
// It can always be changed in the app's address box.

// rosbridge_server's default WebSocket port.
export const ROBOT_PORT = 9090;

// The app publishes one message type on one topic. The car's driver node
// subscribes to it and moves the steering servo and drive motor.
// Same topic and type as the keyboard teleop script (src/api/app.py).
export const DRIVE_TOPIC = '/cmd_vel';
export const DRIVE_MSG_TYPE = 'geometry_msgs/msg/TwistStamped';

// twist.angular.z (rad/s) sent when the wheels are at full lock (MAX_STEERING_ANGLE).
// Smaller angles scale down from this. Matches app.py's --turn default.
export const TURN_RATE_AT_FULL_LOCK = 0.3;

// Rear-wheel speed while ▲ / ▼ is held, in metres per second.
export const DRIVE_SPEED_MPS = 0.5;

// Front wheels turn at most this many degrees left or right of center.
export const MAX_STEERING_ANGLE = 45;

// The Pi clamps the servo offset to MAX_TURN before applying the saved center.
export const MAX_SERVO_OFFSET = 35;

// rosapi service (started with rosbridge) that lists who subscribes to a topic.
// The app uses it to check that the car's driver node is running.
export const SUBSCRIBERS_SERVICE = '/rosapi/subscribers';

// How long to wait for a rosbridge service reply before giving up.
export const REQUEST_TIMEOUT_MS = 1500;

// After the connection drops, try again this often.
export const RECONNECT_MS = 2000;

// Give up on a connection attempt that gets no answer after this long, and try again.
export const CONNECT_TIMEOUT_MS = 3000;

// While forward or backward is held, the drive message is re-sent this often.
// The car's driver node should stop the motor if it hears nothing for
// ROBOT_WATCHDOG_MS, so the car halts if the phone disconnects mid-drive.
export const DRIVE_HEARTBEAT_MS = 100; // 10 Hz, same rate as app.py
export const ROBOT_WATCHDOG_MS = 500;

// While a left/right arrow is held, the wheels turn STEERING_STEP_DEG every
// STEERING_TICK_MS (3° per 50 ms = 60°/s, so straight to full lock in 0.75 s).
// A quick tap turns them one step.
export const STEERING_STEP_DEG = 3;
export const STEERING_TICK_MS = 50;

// Minimum gap between steering updates sent to the robot.
export const STEERING_SEND_INTERVAL_MS = 100;

// How often the app checks that the robot is reachable and its driver is running.
export const STATUS_POLL_MS = 2000;

// ---- Camera ----
// The car's camera node publishes compressed frames (JPEG) as
// sensor_msgs/msg/CompressedImage. The app subscribes to them through rosbridge
// on a second WebSocket, so video never gets in the way of the drive commands.
// camera_ros (Pi camera) publishes /camera/image_raw/compressed; v4l2_camera (USB
// webcam) publishes /image_raw/compressed. To use another topic, start Expo with
// EXPO_PUBLIC_CAMERA_TOPIC=/image_raw/compressed (read in useCameraFeed.ts).
export const CAMERA_TOPIC = '/camera/image_raw/compressed';
export const CAMERA_MSG_TYPE = 'sensor_msgs/msg/CompressedImage';

// rosbridge sends at most one frame per CAMERA_THROTTLE_MS (about 15 frames a
// second) and drops older frames rather than queueing them, so the picture is
// always the newest one even on slow Wi-Fi.
export const CAMERA_THROTTLE_MS = 66;
export const CAMERA_QUEUE_LENGTH = 1;

// No new frame for this long: the picture is shown as "signal lost".
export const CAMERA_STALE_MS = 2000;

// rosapi service that lists who publishes a topic. Tells "no camera node" apart
// from "camera is starting up".
export const PUBLISHERS_SERVICE = '/rosapi/publishers';

// Shape of the video box until the first frame says otherwise (width / height).
export const CAMERA_DEFAULT_ASPECT = 4 / 3;
