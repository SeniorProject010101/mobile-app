# Robot Car Controller — React Native (TypeScript)

A React Native app, built with [Expo](https://expo.dev) and TypeScript, for driving a
rear-wheel-drive robot car. It has:

- a **live camera feed** showing what the car sees, with a LIVE / frame-rate badge and a
  button to turn video off (see "Camera" below)
- a **D-pad** with four arrows you hold down:
  - **▲ / ▼** drive forward / backward while held, and stop on release
  - **◀ / ▶** turn the front wheels left / right at a steady rate while held (60°/s, up to 45°)
  - **Center** (middle of the pad), held, turns the wheels back toward straight at the same
    steady rate and stops at 0°. It never snaps them straight in one jump, so the steering
    always moves the same smooth way
- **multi-touch:** hold ▲ with one finger and steer with ◀ / ▶ using another
- a **steering gauge** (a slider you can't drag) showing where the wheels point
- a robot address box and connection light
- a **rosbridge** connection to the car (ROS 2 on a Raspberry Pi), plus a mock rosbridge
  server (with a simulated camera) for testing without hardware

**Layout:** on a phone held upright, the video sits on top with the steering gauge, wheel
diagram and D-pad below it. Turn the phone sideways (or use a wide browser window) and the
video fills the left side with the controls on the right. On narrow phones the D-pad shrinks
a little so the wheel diagram still fits beside it.

## Prerequisites

- **Python 3.8+** (used only to create the virtual environment)
- Optional, for running on a phone: the **Expo Go** app ([iOS](https://apps.apple.com/app/expo-go/id982107779) / [Android](https://play.google.com/store/apps/details?id=host.exp.exponent))

You do **not** need Node.js installed globally. `requirements.txt` installs
[`nodeenv`](https://pypi.org/project/nodeenv/), which puts Node.js and npm inside the virtual environment.

## Setup (one time)

macOS / Linux:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
nodeenv -p --node=lts        # installs Node.js + npm into .venv
deactivate && source .venv/bin/activate   # reload so `node`/`npm` are on PATH
npm install                  # installs React Native, Expo, TypeScript (from package.json)
```

Windows (PowerShell):

```powershell
py -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
nodeenv -p --node=lts
deactivate; .venv\Scripts\Activate.ps1
npm install
```

## Run

With the virtual environment activated:

```bash
npm run web        # opens the app in a browser window
npm start          # shows a QR code: scan it with Expo Go on your phone
npm run ios        # iOS Simulator (macOS + Xcode required)
npm run android    # Android emulator (Android Studio required)
```

### Testing without the robot

In a second terminal (venv activated), start the mock robot:

```bash
npm run mock-robot     # mock rosbridge on port 9090; prints each command
```

The app's connection light turns green and the video panel shows the mock's simulated
camera: a road through a checkered field, seen from the car. Hold the arrows and the view
moves and turns as the car would. The mock's terminal output prints each command.
The mock is a stand-in for rosbridge, the car's driver node *and* the camera node on the Pi.

**Robot address:** a rosbridge WebSocket address, `ws://<host>:9090`. The app picks a
starting address automatically:

- Web app: `ws://localhost:9090` (the same computer).
- Phone in Expo Go: your computer's network address, e.g. `ws://192.168.1.20:9090`.
  `localhost` would not work on the phone, because there it means the phone itself.
  The mock robot prints this address when it starts ("Phones on the same Wi-Fi").
- Real robot: type the Pi's address into the box, or start Expo with
  `EXPO_PUBLIC_ROBOT_URL=ws://<pi-ip>:9090 npm start`. Typing just the IP
  (`192.168.1.50`) also works; the app adds `ws://` and `:9090`.

If the phone still can't connect: make sure it's on the same Wi-Fi as the computer, don't use
`--tunnel` mode, and allow `node` through the macOS firewall if asked.

## Tests

```bash
npm test             # feature tests for the app and the mock robot (~8 s)
npm run test:build   # type check + Expo health check + web/iOS/Android bundles
```

See `test/README.md` for what each test file covers.

## ROS interface (rosbridge)

The car runs ROS 2 on a Raspberry Pi (Ubuntu). The app talks to it through
[rosbridge](https://github.com/RobotWebTools/rosbridge_suite): JSON messages over one
WebSocket, which rosbridge turns into ROS topics. `robot-mock/server.js` is a working reference.

```
Phone app ──WebSocket ws://<pi-ip>:9090──► rosbridge_server ──/cmd_vel──► car driver node ──► servo + motor
```

**On the Pi** (ROS 2 Jazzy on Ubuntu 24.04; use `humble` on 22.04):

```bash
sudo apt install ros-jazzy-rosbridge-suite
ros2 launch rosbridge_server rosbridge_websocket_launch.xml   # port 9090, also starts rosapi
```

plus a **car driver node** (not part of this repo) that subscribes to `/cmd_vel` and moves
the steering servo and drive motor. This is the same topic and message the keyboard teleop
script `src/api/app.py` uses.

**What the app sends:**

| What | Message |
| --- | --- |
| On connect | `{"op": "advertise", "topic": "/cmd_vel", "type": "geometry_msgs/msg/TwistStamped"}` |
| Every command | `{"op": "publish", "topic": "/cmd_vel", "msg": {"header": {...}, "twist": {"linear": {"x": <m/s>, ...}, "angular": {"z": <rad/s>, ...}}}}` |
| Every 2 s | `{"op": "call_service", "service": "/rosapi/subscribers", "args": {"topic": "/cmd_vel"}}` |

- **`twist.linear.x`** is the speed: `1.0` m/s forward, `-1.0` backward, `0` stopped
  (`DRIVE_SPEED_MPS` in `config.ts`).
- **`twist.angular.z`** is a yaw rate in rad/s and follows the ROS convention: **positive = left**.
  The app shows the wheel angle in degrees with negative = left and scales it so full lock (±45°)
  sends ±0.3 rad/s (`TURN_RATE_AT_FULL_LOCK`). When reversing, the sign flips again so the
  wheels still point the way the driver chose (same rule as `app.py`).
- Every message carries **both** the steering and the speed. All other fields are 0.
- The **connection light** uses rosapi's `/rosapi/subscribers` service: green if the car driver
  node subscribes to `/cmd_vel`, amber if rosbridge is up but nothing is listening, red if
  rosbridge can't be reached (or doesn't answer within 1.5 s).
- Errors that rosbridge reports (for example an unknown message type) are shown on screen.
- The app reconnects by itself every 2 s after the connection drops, and advertises again.
- **Dead connections:** if Wi-Fi drops, a WebSocket can stay "open" while nothing gets
  through. When a driver check gets no answer within 1.5 s, the app throws that connection
  away and opens a fresh one, so commands never pile up behind a dead link. A connection
  attempt that gets no answer at all is given up after 3 s and retried.

### Camera

The video comes through rosbridge too, on a **second WebSocket** to the same address, so a
burst of video can never delay the drive commands or the driver checks.

```
Pi camera ──► camera node ──/camera/image_raw/compressed──► rosbridge_server ──WebSocket──► app
```

**On the Pi**, run a camera node that publishes `sensor_msgs/msg/CompressedImage` (JPEG). With
the Raspberry Pi camera module:

```bash
sudo apt install ros-jazzy-camera-ros ros-jazzy-image-transport-plugins
ros2 run camera_ros camera_node --ros-args -p width:=640 -p height:=480
# publishes /camera/image_raw/compressed
```

or with a USB webcam: `sudo apt install ros-jazzy-v4l2-camera ros-jazzy-image-transport-plugins`,
then `ros2 run v4l2_camera v4l2_camera_node`, which publishes `/image_raw/compressed`. For a
topic other than `/camera/image_raw/compressed`, start Expo with
`EXPO_PUBLIC_CAMERA_TOPIC=/image_raw/compressed npm start`. Keep the picture small
(640 × 480 or less): every frame crosses the Wi-Fi.

| What | Message |
| --- | --- |
| On connect | `{"op": "subscribe", "topic": "/camera/image_raw/compressed", "type": "sensor_msgs/msg/CompressedImage", "throttle_rate": 66, "queue_length": 1}` |
| Every 2 s | `{"op": "call_service", "service": "/rosapi/publishers", "args": {"topic": "/camera/image_raw/compressed"}}` |
| rosbridge sends | `{"op": "publish", "topic": "...", "msg": {"format": "jpeg", "data": "<base64 JPEG>", "header": {...}}}` |

- **`throttle_rate: 66`** and **`queue_length: 1`**: rosbridge sends at most ~15 frames a second
  and drops old frames instead of queueing them, so the picture never falls behind on slow Wi-Fi.
- The app shows each frame as a `data:image/jpeg;base64,…` picture, so no video libraries are
  needed (works in Expo Go and the browser). New frames load behind the visible one and swap in
  once decoded, so there's no flicker; frames that arrive while one is still decoding are skipped.
- **Badge:** `LIVE · N fps` while frames arrive; `WAITING` when connected but no frames yet;
  `NO CAMERA` when `/rosapi/publishers` says nobody publishes the topic; `SIGNAL LOST` (over
  the last picture) when frames stop for 2 s; `CONNECTING` when rosbridge can't be reached.
- **Hide video** closes the camera connection (saves Wi-Fi and battery); the controls stay
  connected. Video also stops while the app is in the background.
- Like the drive link, a camera link that stops answering is thrown away and reconnected.

**Rules the car driver node should follow:**

- **Watchdog:** while ▲ or ▼ is held, the app re-sends the message every 100 ms. If no
  message arrives for 500 ms, set the speed to 0 (keep the steering where it is). That way the
  car stops if the phone disconnects or the app crashes mid-drive.
- **Steering** messages arrive at most every 100 ms while ◀ / ▶ / Center is held, and the last
  position is always sent. Each one moves the wheels at most 6° from the previous one.
- The app sends a `speed: 0` message when ▲ / ▼ is released, when it switches direction, when it
  goes into the background, and when it disconnects or changes robot address.
- **No sequence numbers are needed:** one WebSocket keeps messages in order.

**Controls in the app:**

- The car drives while ▲ or ▼ is held, and stops when it's released (or if both are held).
- **Multi-touch:** React Native only lets one control respond to touches at a time, so the
  D-pad is a single touch area that tracks every finger and works out which arrow each one is on.
  That's how one finger can drive while another steers.

**Network:** the phone and the Pi must be on the same network. Running the Pi as its own Wi-Fi
hotspot is the most reliable option for demos (campus Wi-Fi often blocks devices from reaching
each other). rosbridge has no login by default, so anyone on that network can drive the car.

Topics, message types, speed, timings, angle limit, camera settings and the port live in
`src/api/config.ts`.

## Why both `requirements.txt` and `package.json`?

React Native is a JavaScript framework, so its libraries (`react`, `react-native`, `expo`,
`typescript`, …) are listed in `package.json` and installed by npm. pip cannot install them.
`requirements.txt` holds the Python tooling (`nodeenv`) that provides Node.js/npm inside the
virtual environment, so the whole toolchain stays contained in `.venv/`.

## Project layout

| File | Purpose |
| --- | --- |
| `App.tsx` | Controller screen: address box, camera, steering gauge, wheel diagram, D-pad; portrait and wide layouts |
| `src/components/CameraView.tsx` | Live camera panel: flicker-free frame display, status badge, video on/off |
| `src/hooks/useCameraFeed.ts` | Camera connection lifecycle, newest frame, frame rate, status (live / waiting / signal lost…) |
| `src/api/camera.ts` | Camera link: subscribes to `CompressedImage` frames on its own connection, turns them into pictures, checks for a camera node |
| `src/components/DPad.tsx` | Multi-touch D-pad: drive and steer arrows plus Center (works on web and phone, no extra libraries) |
| `src/components/SteeringSlider.tsx` | Display-only steering gauge |
| `src/components/WheelIndicator.tsx` | Top-down car sketch showing the wheel angle and drive direction |
| `src/hooks/useRobotController.ts` | Held arrows → steering and drive commands, steering rate limit, drive heartbeat, connection check |
| `src/api/robotApi.ts` | Robot link: app units → `TwistStamped` messages on `/cmd_vel`, car driver check, stop on disconnect |
| `src/api/rosbridge.ts` | Small rosbridge client (WebSocket JSON): advertise, publish, subscribe, service calls, auto-reconnect |
| `src/api/config.ts` | Port, topic, message type, speed, angle limit, timings |
| `src/api/robotAddress.ts` | Picks the starting robot address for web vs. phone; tidies typed addresses |
| `src/api/defaultRobotUrl.ts` | Reads the device info that `robotAddress.ts` needs |
| `robot-mock/server.js` | Mock rosbridge + car driver node + camera node for testing (`npm run mock-robot`) |
| `robot-mock/camera.js` | The mock's simulated camera: draws the view from the car as PNG frames |
| `test/` | Automated tests (`npm test`, `npm run test:build`). See `test/README.md` |
| `jest.config.js` | Test runner settings |
| `index.ts` | Registers `App` as the root component |
| `app.json` | Expo app config (name, icons, etc.). Orientation is `default`, so the app turns sideways for the wide layout |
| `package.json` | JavaScript dependencies and run scripts |
| `requirements.txt` | Python dependencies (`nodeenv`) |
| `tsconfig.json` | TypeScript config |
