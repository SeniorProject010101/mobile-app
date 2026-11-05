# Tests

```bash
npm test             # all feature tests (~8 s)
npm run test:build   # type check + Expo health check + web/iOS/Android bundles (~10–30 s)
npm run typecheck    # TypeScript only
```

Run these from `mobile-app/` with the virtual environment activated.

## What is tested

| File | Feature | Key checks |
| --- | --- | --- |
| `app/rosbridge.test.ts` | rosbridge client | Advertise on connect and after every reconnect; publish only while connected; service calls matched by id, failures and timeouts; rosbridge error messages surfaced; reconnects every 2 s; an attempt with no answer is given up after 3 s; `reconnect()` drops a silent connection, opens a new one at once and sends nothing more on the old one; `close()` stops for good |
| `app/robotApi.test.ts` | Robot link | Degrees → yaw rate with the sign flipped (ROS: positive = left), flipped again when reversing; ±45° cap; speed for forward / backward / stop; advertises `/cmd_vel` as `TwistStamped`; driver check gives connected / no-driver / disconnected; a check with no answer replaces the dead connection; closing while moving sends a stop |
| `app/useRobotController.test.tsx` | Controller logic | ◀ / ▶ turn the wheels 3° every 50 ms while held, a tap nudges one step, stops at 45°; steering sent at most every 100 ms with the final angle always sent; ▲ / ▼ drive forward / backward with a heartbeat every 100 ms, and one stop on release; changing direction stops first; opposite arrows cancel out; holding Center eases back to 0° at the same rate, never overshoots or jumps, and works while driving; driving and steering at the same time; car stops when the app is backgrounded, the screen closes or the address changes; connection light (connected / no-driver / disconnected, reconnecting); rosbridge errors shown and cleared on reconnect; a link that goes silent mid-drive is replaced and the held arrow keeps driving on the new one; an address that never answers shows "disconnected", not "checking" forever |
| `app/DPad.test.tsx` | D-pad (multi-touch) | Button layout; one finger holds, slides between arrows, slides off to let go; Center is held like the arrows; two fingers drive and steer together, lifted in either order; nothing stays held if the system interrupts or drops a touch |
| `app/SteeringSlider.test.tsx` | Steering gauge, wheel diagram | Readout text; thumb position; can't be dragged; screen-reader value; front wheels turn, rear wheels light green forward / orange backward |
| `app/App.test.tsx` | Whole screen | All controls present; nothing is sent until the user acts; changing the robot address (a bare IP becomes `ws://…:9090`); holding arrows drives, reverses and steers; two fingers steer while driving; driver-not-running warning; rosbridge errors shown; page scrolling locked while an arrow is held |
| `app/robotAddress.test.ts` | Starting robot address | Phones use the computer's network address from Expo, never `localhost`; web uses the page's host; tunnel and missing addresses fall back safely; `EXPO_PUBLIC_ROBOT_URL` overrides; typed addresses tidied (`http` → `ws`, default port 9090) |
| `app/phoneConnection.test.tsx` | Phone in Expo Go | The connection and every command go to the computer; warning shown if `localhost` is typed on a phone; no warning on web |
| `robot/mockRobotServer.test.ts` | Mock robot (robot spec) | Raw rosbridge JSON: advertise (right type and topic only); publish converts ROS units back (positive radians = left); ±45° cap; missing fields = 0; bad messages and publishing before advertising rejected with status errors; watchdog stops the motor (steering stays); `/rosapi/subscribers` shows whether the driver runs; unknown services, ops and junk |
| `robot/phoneNetworkAccess.test.ts` | Phone can reach the mock robot | Starts the real `npm run mock-robot` script and connects through this computer's Wi-Fi address, as a phone does; includes a check that a localhost-only robot would fail. Skipped when the computer has no network address |
| `robot/apiContract.test.ts` | App ↔ robot agreement | The app's real robot link talks to the mock rosbridge over a real WebSocket: angles and directions arrive correctly, no protocol errors, heartbeat beats the watchdog, closing stops the car, unreachable and silent robots reported; a frozen connection is replaced by a working one; a handshake that never completes is given up after 3 s |
| `build/build.test.ts` | Runs at all | No TypeScript errors; `expo-doctor` passes (SDK matches Expo Go); bundles build for web, iOS and Android |

`robot/mockRobotServer.test.ts` also describes how the **real robot** (rosbridge + the car
driver node on the Pi) must behave. Point the same messages at the Pi to check it once it exists.

## Not covered by automated tests

These need a person with a phone and, later, the car:

- Holding the D-pad arrows on a real touchscreen in Expo Go, including two fingers at once
  (the tests replay touch events; they can't check how a real screen reports them).
- The real robot: rosbridge on the Pi, the car driver node, and the motors and steering servo
  responding to commands.
- Wi-Fi drop-outs: turn off Wi-Fi while driving and check that the car stops within about 0.5 s.
