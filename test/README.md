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
| `app/useRobotController.test.tsx` | Controller logic | ◀ / ▶ turn the wheels 3° every 50 ms while held, a tap nudges one step, stops at 45°; steering sent at most every 100 ms with the final angle always sent; ▲ / ▼ send `forward` / `backward` then a heartbeat every 200 ms, and one `stop` on release; changing direction stops first; opposite arrows cancel out; holding Center eases back to 0° at the same rate, never overshoots or jumps, and works while driving; driving and steering at the same time; car stops when the app is backgrounded or the screen closes; connection light; error message |
| `app/DPad.test.tsx` | D-pad (multi-touch) | Button layout; one finger holds, slides between arrows, slides off to let go; Center is held like the arrows; two fingers drive and steer together, lifted in either order; nothing stays held if the system interrupts or drops a touch |
| `app/SteeringSlider.test.tsx` | Steering gauge, wheel diagram | Readout text; thumb position; can't be dragged; screen-reader value; front wheels turn, rear wheels light green forward / orange backward |
| `app/App.test.tsx` | Whole screen | All controls present, old toggle and draggable slider gone; nothing is sent until the user acts; changing the robot address; holding arrows drives, reverses and steers; two fingers steer while driving; page scrolling locked while an arrow is held |
| `app/robotAddress.test.ts` | Starting robot address | Phones use the computer's network address from Expo, never `localhost`; web uses the page's host; tunnel and missing addresses fall back safely; `EXPO_PUBLIC_ROBOT_URL` overrides |
| `app/phoneConnection.test.tsx` | Phone in Expo Go | Status, steering and drive requests all go to the computer; warning shown if `localhost` is typed on a phone; no warning on web |
| `robot/mockRobotServer.test.ts` | Mock robot (robot spec) | Every endpoint, including `backward`; bad input rejected with 400; watchdog stops the car without heartbeats (forward or backward); stale (out-of-order) commands ignored; CORS for the web app; 404s |
| `robot/phoneNetworkAccess.test.ts` | Phone can reach the mock robot | Starts the real `npm run mock-robot` script and connects through this computer's Wi-Fi address, as a phone does; includes a check that a localhost-only robot would fail. Skipped when the computer has no network address |
| `robot/apiContract.test.ts` | App ↔ robot agreement | The app's real API code talks to the mock robot over real HTTP; timeouts and unreachable robots |
| `build/build.test.ts` | Runs at all | No TypeScript errors; `expo-doctor` passes (SDK matches Expo Go); bundles build for web, iOS and Android |

`robot/mockRobotServer.test.ts` also describes how the **real robot** must behave. Point the
same requests at the real robot to check it once it exists.

## Not covered by automated tests

These need a person with a phone and, later, the car:

- Holding the D-pad arrows on a real touchscreen in Expo Go, including two fingers at once
  (the tests replay touch events; they can't check how a real screen reports them).
- The real robot's motors and steering servo responding to commands.
- Wi-Fi drop-outs: turn off Wi-Fi while driving and check that the car stops within about 0.5 s.
