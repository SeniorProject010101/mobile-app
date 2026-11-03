// The controller logic: steering rate limit, hold-to-drive, drive toggle,
// heartbeat, safety stops and the connection light.

import { act, renderHook } from '@testing-library/react-native';
import { AppState, AppStateStatus } from 'react-native';
import {
  DRIVE_HEARTBEAT_MS,
  ROBOT_WATCHDOG_MS,
  STATUS_POLL_MS,
  STEERING_SEND_INTERVAL_MS,
} from '../../src/api/config';
import { useRobotController } from '../../src/hooks/useRobotController';
import { FakeFetch, installFakeFetch } from '../helpers/fakeFetch';

const ROBOT = 'http://robot.local:8000';

let fake: FakeFetch;
let appStateListener: ((state: AppStateStatus) => void) | undefined;

beforeEach(() => {
  jest.useFakeTimers();
  fake = installFakeFetch();
  appStateListener = undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListener = listener as (state: AppStateStatus) => void;
    return { remove: jest.fn() } as any;
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const advance = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

const run = (fn: () => void) =>
  act(async () => {
    fn();
  });

async function setup(url = ROBOT) {
  const hook = await renderHook((props: { url: string }) => useRobotController(props.url), {
    initialProps: { url },
  });
  await advance(0);
  return hook;
}

describe('safety timing', () => {
  it('sends heartbeats often enough that one lost packet does not trip the robot watchdog', () => {
    expect(DRIVE_HEARTBEAT_MS * 2).toBeLessThanOrEqual(ROBOT_WATCHDOG_MS);
  });
});

describe('connection light', () => {
  it('shows "checking" until the robot first answers', async () => {
    fake.respondWith(() => new Promise<Response>(() => {})); // never answers
    const { result } = await setup();
    expect(result.current.connection).toBe('checking');
  });

  it('shows "connected" when /status succeeds', async () => {
    const { result } = await setup();
    expect(fake.statusChecks()[0].url).toBe(`${ROBOT}/status`);
    expect(result.current.connection).toBe('connected');
  });

  it('shows "disconnected" when the robot is unreachable', async () => {
    fake.goOffline();
    const { result } = await setup();
    expect(result.current.connection).toBe('disconnected');
  });

  it(`re-checks every ${STATUS_POLL_MS} ms and notices when the robot comes back`, async () => {
    fake.goOffline();
    const { result } = await setup();
    expect(fake.statusChecks()).toHaveLength(1);

    fake.respondWith(() => ({ ok: true, status: 200, text: async () => '{}' }) as Response);
    await advance(STATUS_POLL_MS);
    expect(fake.statusChecks()).toHaveLength(2);
    expect(result.current.connection).toBe('connected');
  });

  it('switches to a new robot address when it changes', async () => {
    const { result, rerender } = await setup();
    await rerender({ url: 'http://10.0.0.7:9000' });
    await advance(0);
    expect(fake.statusChecks().at(-1)!.url).toBe('http://10.0.0.7:9000/status');

    fake.clear();
    await run(() => result.current.setSteeringAngle(15));
    expect(fake.requests[0].url).toBe('http://10.0.0.7:9000/steering');
  });
});

describe('steering', () => {
  it('starts straight', async () => {
    const { result } = await setup();
    expect(result.current.steeringAngle).toBe(0);
  });

  it('updates the angle and sends it to the robot right away', async () => {
    const { result } = await setup();
    await run(() => result.current.setSteeringAngle(-20));
    expect(result.current.steeringAngle).toBe(-20);
    expect(fake.steeringAngles()).toEqual([-20]);
  });

  it('caps and rounds the angle', async () => {
    const { result } = await setup();
    await run(() => result.current.setSteeringAngle(80));
    expect(result.current.steeringAngle).toBe(45);
    await advance(STEERING_SEND_INTERVAL_MS);
    await run(() => result.current.setSteeringAngle(-10.6));
    expect(result.current.steeringAngle).toBe(-11);
    expect(fake.steeringAngles()).toEqual([45, -11]);
  });

  it(`sends at most one update per ${STEERING_SEND_INTERVAL_MS} ms while dragging, ending on the final position`, async () => {
    const { result } = await setup();
    await run(() => result.current.setSteeringAngle(10)); // sent now
    await advance(20);
    await run(() => result.current.setSteeringAngle(20)); // held back
    await advance(20);
    await run(() => result.current.setSteeringAngle(30)); // replaces 20
    expect(fake.steeringAngles()).toEqual([10]);
    expect(result.current.steeringAngle).toBe(30); // screen updates immediately

    await advance(STEERING_SEND_INTERVAL_MS);
    expect(fake.steeringAngles()).toEqual([10, 30]);

    await advance(1000);
    expect(fake.steeringAngles()).toEqual([10, 30]); // nothing extra later
  });

  it('does not resend an unchanged angle', async () => {
    const { result } = await setup();
    await run(() => result.current.setSteeringAngle(5));
    await advance(STEERING_SEND_INTERVAL_MS);
    await run(() => result.current.setSteeringAngle(5));
    await run(() => result.current.setSteeringAngle(5.2)); // rounds to 5
    expect(fake.steeringAngles()).toEqual([5]);
  });

  it('can steer while the car is driving', async () => {
    const { result } = await setup();
    await run(() => result.current.toggleDrive());
    await run(() => result.current.setSteeringAngle(-30));
    await advance(STEERING_SEND_INTERVAL_MS);
    await run(() => result.current.setSteeringAngle(25));
    expect(fake.steeringAngles()).toEqual([-30, 25]);
    expect(result.current.driving).toBe(true);
    expect(fake.driveCommands()).not.toContain('stop');
  });
});

describe('hold to drive', () => {
  it('is stopped at start and sends nothing to /drive', async () => {
    const { result } = await setup();
    expect(result.current.driving).toBe(false);
    await advance(1000);
    expect(fake.driveCommands()).toEqual([]);
  });

  it('sends "forward" as soon as the arrow is pressed', async () => {
    const { result } = await setup();
    await run(() => result.current.startHold());
    expect(result.current.held).toBe(true);
    expect(result.current.driving).toBe(true);
    expect(fake.driveCommands()).toEqual(['forward']);
  });

  it(`repeats "forward" every ${DRIVE_HEARTBEAT_MS} ms while held`, async () => {
    const { result } = await setup();
    await run(() => result.current.startHold());
    await advance(DRIVE_HEARTBEAT_MS * 5);
    expect(fake.driveCommands()).toEqual(Array(6).fill('forward'));
  });

  it('sends one "stop" on release and no more "forward"s after it', async () => {
    const { result } = await setup();
    await run(() => result.current.startHold());
    await advance(DRIVE_HEARTBEAT_MS);
    await run(() => result.current.endHold());

    expect(result.current.driving).toBe(false);
    await advance(2000);
    expect(fake.driveCommands()).toEqual(['forward', 'forward', 'stop']);
  });

  it('a quick tap still sends forward then stop', async () => {
    const { result } = await setup();
    await run(() => result.current.startHold());
    await run(() => result.current.endHold());
    await advance(1000);
    expect(fake.driveCommands()).toEqual(['forward', 'stop']);
  });
});

describe('drive toggle', () => {
  it('first tap starts driving and keeps the heartbeat going hands-free', async () => {
    const { result } = await setup();
    await run(() => result.current.toggleDrive());
    expect(result.current.toggledOn).toBe(true);
    expect(result.current.held).toBe(false);
    expect(result.current.driving).toBe(true);

    await advance(DRIVE_HEARTBEAT_MS * 10);
    expect(fake.driveCommands()).toEqual(Array(11).fill('forward'));
  });

  it('second tap stops the car', async () => {
    const { result } = await setup();
    await run(() => result.current.toggleDrive());
    await run(() => result.current.toggleDrive());
    expect(result.current.toggledOn).toBe(false);
    expect(result.current.driving).toBe(false);
    await advance(1000);
    expect(fake.driveCommands()).toEqual(['forward', 'stop']);
  });
});

describe('hold and toggle together', () => {
  it('releasing the arrow does not stop the car while the toggle is on', async () => {
    const { result } = await setup();
    await run(() => result.current.toggleDrive());
    await run(() => result.current.startHold());
    await run(() => result.current.endHold());
    await advance(DRIVE_HEARTBEAT_MS * 3);

    expect(result.current.driving).toBe(true);
    expect(fake.driveCommands()).not.toContain('stop');
  });

  it('turning the toggle off does not stop the car while the arrow is held', async () => {
    const { result } = await setup();
    await run(() => result.current.startHold());
    await run(() => result.current.toggleDrive());
    await run(() => result.current.toggleDrive());
    expect(result.current.driving).toBe(true);
    expect(fake.driveCommands()).not.toContain('stop');

    await run(() => result.current.endHold());
    expect(fake.driveCommands().at(-1)).toBe('stop');
  });

  it('sends a single heartbeat stream, not double, when both are active', async () => {
    const { result } = await setup();
    await run(() => result.current.toggleDrive());
    await run(() => result.current.startHold());
    await advance(DRIVE_HEARTBEAT_MS * 5);
    expect(fake.driveCommands()).toEqual(Array(6).fill('forward'));
  });

  it('stopAll turns off both and stops the car', async () => {
    const { result } = await setup();
    await run(() => result.current.toggleDrive());
    await run(() => result.current.startHold());
    await run(() => result.current.stopAll());
    expect(result.current).toMatchObject({ held: false, toggledOn: false, driving: false });
    expect(fake.driveCommands().at(-1)).toBe('stop');
  });
});

describe('safety stops', () => {
  it.each(['background', 'inactive'] as const)('stops the car when the app goes %s', async (state) => {
    const { result } = await setup();
    await run(() => result.current.toggleDrive());
    await run(() => appStateListener!(state));

    expect(result.current.driving).toBe(false);
    expect(result.current.toggledOn).toBe(false);
    await advance(1000);
    expect(fake.driveCommands()).toEqual(['forward', 'stop']);
  });

  it('does not start driving again when the app comes back', async () => {
    const { result } = await setup();
    await run(() => result.current.toggleDrive());
    await run(() => appStateListener!('background'));
    await run(() => appStateListener!('active'));
    expect(result.current.driving).toBe(false);
  });

  it('sends "stop" if the controller screen closes while driving', async () => {
    const { result, unmount } = await setup();
    await run(() => result.current.startHold());
    await unmount();
    await advance(0);
    expect(fake.driveCommands()).toEqual(['forward', 'stop']);

    const countAfterUnmount = fake.requests.length;
    await advance(STATUS_POLL_MS * 3);
    expect(fake.requests).toHaveLength(countAfterUnmount); // no heartbeats or polls leak
  });
});

describe('error reporting', () => {
  it('records the last failed command and clears it after a success', async () => {
    const { result } = await setup();
    expect(result.current.lastError).toBeNull();

    fake.respondWith(() => ({ ok: false, status: 503, text: async () => '' }) as Response);
    await run(() => result.current.setSteeringAngle(10));
    await advance(0);
    expect(result.current.lastError).toBe('HTTP 503');

    fake.respondWith(() => ({ ok: true, status: 200, text: async () => '{}' }) as Response);
    await advance(STEERING_SEND_INTERVAL_MS);
    await run(() => result.current.setSteeringAngle(20));
    await advance(0);
    expect(result.current.lastError).toBeNull();
  });

  it('keeps working (no crash) when every request fails', async () => {
    fake.goOffline();
    const { result } = await setup();
    await run(() => result.current.toggleDrive());
    await run(() => result.current.setSteeringAngle(-45));
    await advance(1000);
    expect(result.current.driving).toBe(true);
    expect(result.current.steeringAngle).toBe(-45);
    expect(result.current.lastError).toMatch(/Network request failed/);
  });
});
