# Robot Car Controller — React Native (TypeScript)

A React Native app, built with [Expo](https://expo.dev) and TypeScript, for driving a
rear-wheel-drive robot car. It has:

- a **D-pad** with four arrows you hold down:
  - **▲ / ▼** drive forward / backward while held, and stop on release
  - **◀ / ▶** turn the front wheels left / right at a steady rate while held (60°/s, up to 45°)
  - **Center** (middle of the pad), held, turns the wheels back toward straight at the same
    steady rate and stops at 0°. It never snaps them straight in one jump, so the steering
    always moves the same smooth way
- **multi-touch:** hold ▲ with one finger and steer with ◀ / ▶ using another
- a **steering gauge** (a slider you can't drag) showing where the wheels point
- a robot address box and connection light
- an HTTP client for the robot's API, plus a mock robot server for testing without hardware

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
npm run mock-robot     # listens on port 8000 and prints each command
```

The app's connection light turns green. Hold the arrows and watch the mock's output.

**Robot address:** the app picks a starting address automatically:

- Web app: `http://localhost:8000` (the same computer).
- Phone in Expo Go: your computer's network address, e.g. `http://192.168.1.20:8000`.
  `localhost` would not work on the phone, because there it means the phone itself.
  The mock robot prints this address when it starts ("Phones on the same Wi-Fi").
- Real robot: type its address into the box, or start Expo with
  `EXPO_PUBLIC_ROBOT_URL=http://<robot-ip>:8000 npm start`.

If the phone still can't connect: make sure it's on the same Wi-Fi as the computer, don't use
`--tunnel` mode, and allow `node` through the macOS firewall if asked.

## Tests

```bash
npm test             # feature tests for the app and the mock robot (~3 s)
npm run test:build   # type check + Expo health check + web/iOS/Android bundles
```

See `test/README.md` for what each test file covers.

## Robot API

The app sends JSON over HTTP. The real robot (for example a Raspberry Pi) needs to serve
these endpoints. `robot-mock/server.js` is a working reference.

| Method | Path | Body | Meaning |
| --- | --- | --- | --- |
| `GET` | `/status` | none | Health check. Polled every 2 s for the connection light. |
| `POST` | `/steering` | `{"angle": -45..45, "seq": n}` | Front-wheel angle in degrees. Negative = left, `0` = straight, positive = right. |
| `POST` | `/drive` | `{"command": "forward" \| "backward" \| "stop", "seq": n}` | Run the rear wheels forward or in reverse, or stop them. |

Every endpoint replies with the robot's state:
`{"ok": true, "steeringAngle": 0, "driving": "stop"}`.

Rules the robot should follow:

- **Driving controls:** the car drives while ▲ or ▼ is held, and stops when it's released
  (or if both are held). Changing direction sends `stop` first, then the new direction.
- **Multi-touch:** React Native only lets one control respond to touches at a time, so the
  D-pad is a single touch area that tracks every finger and works out which arrow each one is on.
  That's how one finger can drive while another steers.
- **Heartbeat / watchdog:** while driving, the app re-sends `forward` (or `backward`) every
  200 ms. The robot should stop on its own if no drive command arrives for 500 ms. That way the
  car stops if the phone disconnects or the app crashes mid-drive.
- **Sequence numbers:** each command has a `seq` that only goes up. Requests can arrive out
  of order, so the robot should ignore a command whose `seq` is not higher than the last one
  it applied on that endpoint. Otherwise a late `forward` landing after `stop` would restart the car.
- **Steering updates** are sent at most every 100 ms while ◀ / ▶ / Center is held, and the final
  position is always sent. Each update moves the wheels at most 6° from the last one.
- **CORS:** the web version of the app runs on a different origin, so the robot must send
  `Access-Control-Allow-Origin: *` and answer `OPTIONS` preflight requests (see the mock).
- The app also sends `stop` when it goes into the background.

Timings, steering speed, angle limit, endpoint paths and the robot port live in `src/api/config.ts`.

## Why both `requirements.txt` and `package.json`?

React Native is a JavaScript framework, so its libraries (`react`, `react-native`, `expo`,
`typescript`, …) are listed in `package.json` and installed by npm. pip cannot install them.
`requirements.txt` holds the Python tooling (`nodeenv`) that provides Node.js/npm inside the
virtual environment, so the whole toolchain stays contained in `.venv/`.

## Project layout

| File | Purpose |
| --- | --- |
| `App.tsx` | Controller screen (address box, wheel diagram, steering gauge, D-pad) |
| `src/components/DPad.tsx` | Multi-touch D-pad: drive and steer arrows plus Center (works on web and phone, no extra libraries) |
| `src/components/SteeringSlider.tsx` | Display-only steering gauge |
| `src/components/WheelIndicator.tsx` | Top-down car sketch showing the wheel angle and drive direction |
| `src/hooks/useRobotController.ts` | Held arrows → steering and drive commands, steering rate limit, drive heartbeat, connection check |
| `src/api/robotApi.ts` | HTTP client for the robot endpoints |
| `src/api/config.ts` | Robot port, endpoint paths, angle limit, timings |
| `src/api/robotAddress.ts` | Picks the starting robot address for web vs. phone |
| `src/api/defaultRobotUrl.ts` | Reads the device info that `robotAddress.ts` needs |
| `robot-mock/server.js` | Mock robot server for testing (`npm run mock-robot`) |
| `test/` | Automated tests (`npm test`, `npm run test:build`). See `test/README.md` |
| `jest.config.js` | Test runner settings |
| `index.ts` | Registers `App` as the root component |
| `app.json` | Expo app config (name, icons, etc.) |
| `package.json` | JavaScript dependencies and run scripts |
| `requirements.txt` | Python dependencies (`nodeenv`) |
| `tsconfig.json` | TypeScript config |
