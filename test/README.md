# Tests

```bash
npm test             # all feature tests (~3 s)
npm run test:build   # type check + Expo health check + web/iOS/Android bundles (~10–30 s)
npm run typecheck    # TypeScript only
```

Run these from `mobile-app/` with the virtual environment activated.

## What is tested

| File | Feature | Key checks |
| --- | --- | --- |
| `app/robotApi.test.ts` | Robot API client | Correct URLs, methods and JSON bodies; angles capped at ±45°; sequence numbers always increase; HTTP errors, unreachable robot, bad replies and timeouts are reported, never thrown |
| `app/useRobotController.test.tsx` | Controller logic | Steering sent at most every 100 ms with the final position always sent; hold sends `forward` then a heartbeat every 200 ms, and one `stop` on release; toggle drives hands-free; hold + toggle combine without double heartbeats; car stops when the app is backgrounded or the screen closes; connection light; error message |
| `app/SteeringSlider.test.tsx` | Steering slider | Finger position → angle math; readout text; Center button; thumb position; drag gestures; screen-reader support |
| `app/DriveControls.test.tsx` | Arrow, toggle, wheel diagram | Arrow starts on finger down and stops on finger up; toggle labels and on/off state; front wheels turn, rear wheels light up while driving |
| `app/App.test.tsx` | Whole screen | All controls present; nothing is sent until the user acts; changing the robot address; steering while the toggle drives; page scrolling locked while driving |
| `app/robotAddress.test.ts` | Starting robot address | Phones use the computer's network address from Expo, never `localhost`; web uses the page's host; tunnel and missing addresses fall back safely; `EXPO_PUBLIC_ROBOT_URL` overrides |
| `app/phoneConnection.test.tsx` | Phone in Expo Go | Status, steering and drive requests all go to the computer; warning shown if `localhost` is typed on a phone; no warning on web |
| `robot/mockRobotServer.test.ts` | Mock robot (robot spec) | Every endpoint; bad input rejected with 400; watchdog stops the car without heartbeats; stale (out-of-order) commands ignored; CORS for the web app; 404s |
| `robot/phoneNetworkAccess.test.ts` | Phone can reach the mock robot | Starts the real `npm run mock-robot` script and connects through this computer's Wi-Fi address, as a phone does; includes a check that a localhost-only robot would fail. Skipped when the computer has no network address |
| `robot/apiContract.test.ts` | App ↔ robot agreement | The app's real API code talks to the mock robot over real HTTP; timeouts and unreachable robots |
| `build/build.test.ts` | Runs at all | No TypeScript errors; `expo-doctor` passes (SDK matches Expo Go); bundles build for web, iOS and Android |

`robot/mockRobotServer.test.ts` also describes how the **real robot** must behave. Point the
same requests at the real robot to check it once it exists.

## Not covered by automated tests

These need a person with a phone and, later, the car:

- Dragging the slider and holding the arrow on a real touchscreen in Expo Go.
- The real robot's motors and steering servo responding to commands.
- Wi-Fi drop-outs: turn off Wi-Fi while driving and check that the car stops within about 0.5 s.
