// The controller logic: held arrows -> steering and drive commands, steering
// rate limit, heartbeat, safety stops and the connection light.
// The robot is a fake rosbridge (see helpers/fakeBridge.ts).

import { act, renderHook } from '@testing-library/react-native';
import { AppState, AppStateStatus } from 'react-native';
import {
  CONNECT_TIMEOUT_MS,
  DRIVE_HEARTBEAT_MS,
  RECONNECT_MS,
  REQUEST_TIMEOUT_MS,
  ROBOT_WATCHDOG_MS,
  STATUS_POLL_MS,
  STEERING_SEND_INTERVAL_MS,
  STEERING_STEP_DEG,
  STEERING_TICK_MS,
} from '../../src/api/config';
import {
  ArrowState,
  NO_ARROWS,
  driveFor,
  nextAngle,
  steerFor,
  useRobotController,
} from '../../src/hooks/useRobotController';
import { FakeBridge, installFakeBridge } from '../helpers/fakeBridge';

const ROBOT = 'ws://robot.local:9090';

let fake: FakeBridge;
let appStateListener: ((state: AppStateStatus) => void) | undefined;

beforeEach(() => {
  jest.useFakeTimers();
  fake = installFakeBridge();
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

const hold = (...arrows: (keyof ArrowState)[]): ArrowState => ({
  ...NO_ARROWS,
  ...Object.fromEntries(arrows.map((a) => [a, true])),
});

async function setup(url = ROBOT) {
  const hook = await renderHook((props: { url: string }) => useRobotController(props.url), {
    initialProps: { url },
  });
  await advance(10); // connect, advertise, first driver check
  return hook;
}

describe('safety timing', () => {
  it('sends heartbeats often enough that one lost packet does not trip the robot watchdog', () => {
    expect(DRIVE_HEARTBEAT_MS * 2).toBeLessThanOrEqual(ROBOT_WATCHDOG_MS);
  });
});

describe('connection light', () => {
  it('shows "checking" until rosbridge first answers', async () => {
    fake.silent = true;
    const { result } = await setup();
    expect(result.current.connection).toBe('checking');
  });

  it('connects to the address, advertises the drive topic and checks for the car driver', async () => {
    const { result } = await setup();
    expect(fake.socket().url).toBe(ROBOT);
    expect(fake.sent[0]).toMatchObject({ op: 'advertise', topic: '/cmd_vel' });
    expect(fake.statusChecks()[0]).toMatchObject({ service: '/rosapi/subscribers', args: { topic: '/cmd_vel' } });
    expect(result.current.connection).toBe('connected');
  });

  it('shows "no-driver" when rosbridge is up but the car driver node is not', async () => {
    fake.driverRunning = false;
    const { result } = await setup();
    expect(result.current.connection).toBe('no-driver');
  });

  it('shows "disconnected" when rosbridge is unreachable', async () => {
    fake.goOffline();
    const { result } = await setup();
    expect(result.current.connection).toBe('disconnected');
  });

  it('shows "disconnected" straight away when the connection drops', async () => {
    const { result } = await setup();
    await run(() => fake.socket().drop());
    expect(result.current.connection).toBe('disconnected');
  });

  it(`shows "disconnected" when rosbridge stops answering for ${REQUEST_TIMEOUT_MS} ms`, async () => {
    const { result } = await setup();
    fake.silent = true;
    await advance(STATUS_POLL_MS + REQUEST_TIMEOUT_MS);
    expect(result.current.connection).toBe('disconnected');
  });

  it(`re-checks every ${STATUS_POLL_MS} ms and notices when the driver starts`, async () => {
    fake.driverRunning = false;
    const { result } = await setup();
    expect(fake.statusChecks()).toHaveLength(1);
    fake.driverRunning = true;
    await advance(STATUS_POLL_MS);
    expect(fake.statusChecks()).toHaveLength(2);
    expect(result.current.connection).toBe('connected');
  });

  it('reconnects by itself when rosbridge comes back', async () => {
    const { result } = await setup();
    await run(() => fake.goOffline());
    await advance(RECONNECT_MS * 2);
    expect(result.current.connection).toBe('disconnected');
    fake.goOnline();
    await advance(RECONNECT_MS + 10);
    expect(result.current.connection).toBe('connected');
    expect(fake.sent.filter((m) => m.op === 'advertise')).toHaveLength(2);
  });

  it('switches to a new robot address when it changes', async () => {
    const { result, rerender } = await setup();
    const first = fake.socket();
    await rerender({ url: 'ws://10.0.0.7:9100' });
    await advance(10);
    expect(first.readyState).toBe(3); // old connection closed
    expect(fake.socket().url).toBe('ws://10.0.0.7:9100');

    fake.clear();
    await run(() => result.current.setSteeringAngle(15));
    expect(fake.sent.map((m) => m.url)).toEqual(['ws://10.0.0.7:9100']);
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

});

describe('which arrows mean what', () => {
  it('up = forward, down = backward, both or neither = stop', () => {
    expect(driveFor(hold('up'))).toBe('forward');
    expect(driveFor(hold('down'))).toBe('backward');
    expect(driveFor(hold('up', 'down'))).toBe('stop');
    expect(driveFor(hold('left', 'right'))).toBe('stop');
  });

  it('left, right or center steer; more than one (or none) holds still', () => {
    expect(steerFor(hold('left'))).toBe('left');
    expect(steerFor(hold('right'))).toBe('right');
    expect(steerFor(hold('center'))).toBe('center');
    expect(steerFor(hold('left', 'right'))).toBeNull();
    expect(steerFor(hold('left', 'center'))).toBeNull();
    expect(steerFor(hold('up'))).toBeNull();
  });

  it('center steps toward straight from either side without overshooting', () => {
    expect(nextAngle(30, 'center', 3)).toBe(27);
    expect(nextAngle(-30, 'center', 3)).toBe(-27);
    expect(nextAngle(2, 'center', 3)).toBe(0);
    expect(nextAngle(-1, 'center', 3)).toBe(0);
    expect(nextAngle(0, 'center', 3)).toBe(0);
    expect(nextAngle(10, null, 3)).toBe(10);
  });
});

describe('Center (hold to straighten)', () => {
  async function turnedTo(angle: number) {
    const hook = await setup();
    await run(() => hook.result.current.setSteeringAngle(angle));
    await advance(STEERING_SEND_INTERVAL_MS);
    fake.clear();
    return hook;
  }

  it.each([30, -30])(`from %p° moves back at the same ${STEERING_STEP_DEG}° per ${STEERING_TICK_MS} ms as the arrows`, async (start) => {
    const { result } = await turnedTo(start);
    await run(() => result.current.setArrows(hold('center')));
    expect(result.current.steeringAngle).toBe(start - Math.sign(start) * STEERING_STEP_DEG);
    expect(result.current.turning).toBe(-Math.sign(start));
    await advance(STEERING_TICK_MS * 3);
    expect(result.current.steeringAngle).toBe(start - Math.sign(start) * STEERING_STEP_DEG * 4);
  });

  it('never sends the robot a jump bigger than the arrows would', async () => {
    const { result } = await turnedTo(45);
    await run(() => result.current.setArrows(hold('center')));
    await advance(2000);
    const sent = [45, ...fake.steeringAngles()];
    const biggestJump = Math.max(...sent.slice(1).map((a, i) => Math.abs(a - sent[i])));
    const perSend = (STEERING_STEP_DEG * STEERING_SEND_INTERVAL_MS) / STEERING_TICK_MS;
    expect(biggestJump).toBeLessThanOrEqual(perSend);
  });

  it('stops exactly at straight and stays there while still held', async () => {
    const { result } = await turnedTo(-20);
    await run(() => result.current.setArrows(hold('center')));
    await advance(2000);
    expect(result.current.steeringAngle).toBe(0);
    expect(result.current.turning).toBe(0);
    expect(fake.steeringAngles().at(-1)).toBe(0);
    expect(fake.steeringAngles().every((a) => a <= 0)).toBe(true); // never overshoots
  });

  it('letting go part-way leaves the wheels where they got to', async () => {
    const { result } = await turnedTo(30);
    await run(() => result.current.setArrows(hold('center')));
    await advance(STEERING_TICK_MS);
    await run(() => result.current.setArrows(NO_ARROWS));
    await advance(1000);
    expect(result.current.steeringAngle).toBe(30 - STEERING_STEP_DEG * 2);
  });

  it('does nothing when the wheels are already straight', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('center')));
    await advance(1000);
    expect(fake.steeringAngles()).toEqual([]);
  });

  it('can straighten while driving, without interrupting the drive', async () => {
    const { result } = await turnedTo(15);
    await run(() => result.current.setArrows(hold('up', 'center')));
    await advance(1000);
    expect(result.current.steeringAngle).toBe(0);
    expect(result.current.driving).toBe(true);
    expect(fake.driveCommands()).not.toContain('stop');
  });

  it('holding Center with ◀ or ▶ cancels out, like ◀ + ▶', async () => {
    const { result } = await turnedTo(20);
    await run(() => result.current.setArrows(hold('center', 'left')));
    await advance(500);
    expect(result.current.steeringAngle).toBe(20);
  });
});

describe('steering arrows', () => {
  it(`turn the wheels ${STEERING_STEP_DEG}° every ${STEERING_TICK_MS} ms while held`, async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('left')));
    expect(result.current.steeringAngle).toBe(-STEERING_STEP_DEG); // first step right away
    await advance(STEERING_TICK_MS * 4);
    expect(result.current.steeringAngle).toBe(-STEERING_STEP_DEG * 5);
    expect(result.current.turning).toBe(-1);
  });

  it('stop turning on release and leave the wheels where they are', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('right')));
    await advance(STEERING_TICK_MS * 2);
    await run(() => result.current.setArrows(NO_ARROWS));
    const angle = result.current.steeringAngle;
    expect(angle).toBe(STEERING_STEP_DEG * 3);
    await advance(1000);
    expect(result.current.steeringAngle).toBe(angle);
    expect(result.current.turning).toBe(0);
  });

  it('a quick tap nudges the wheels one step', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('right')));
    await run(() => result.current.setArrows(NO_ARROWS));
    expect(result.current.steeringAngle).toBe(STEERING_STEP_DEG);
  });

  it('stop at full lock (45°)', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('left')));
    await advance(5000);
    expect(result.current.steeringAngle).toBe(-45);
    expect(Math.min(...fake.steeringAngles())).toBe(-45);
  });

  it(`still send the robot at most one update per ${STEERING_SEND_INTERVAL_MS} ms, ending on the final angle`, async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('right')));
    await advance(1000);
    await run(() => result.current.setArrows(NO_ARROWS));
    await advance(STEERING_SEND_INTERVAL_MS);
    const sent = fake.steeringAngles();
    expect(sent.length).toBeLessThanOrEqual(1000 / STEERING_SEND_INTERVAL_MS + 2);
    expect(sent.at(-1)).toBe(result.current.steeringAngle);
  });

  it('holding left and right together does nothing', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('left', 'right')));
    await advance(500);
    expect(result.current.steeringAngle).toBe(0);
    expect(fake.steeringAngles()).toEqual([]);
  });

  it('switching straight from left to right reverses the turn', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('left')));
    await advance(STEERING_TICK_MS);
    await run(() => result.current.setArrows(hold('right')));
    expect(result.current.steeringAngle).toBe(-STEERING_STEP_DEG); // -3, -6, then one step back right
  });
});

describe('drive arrows', () => {
  it('nothing is sent to /drive until an arrow is held', async () => {
    const { result } = await setup();
    expect(result.current.driving).toBe(false);
    expect(result.current.drive).toBe('stop');
    await advance(1000);
    expect(fake.driveCommands()).toEqual([]);
  });

  it.each([
    ['up', 'forward'],
    ['down', 'backward'],
  ] as const)('holding %s sends "%s" right away', async (arrow, command) => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold(arrow)));
    expect(result.current.drive).toBe(command);
    expect(result.current.driving).toBe(true);
    expect(fake.driveCommands()).toEqual([command]);
  });

  it.each([
    ['up', 'forward'],
    ['down', 'backward'],
  ] as const)(`holding %s repeats "%s" every ${DRIVE_HEARTBEAT_MS} ms`, async (arrow, command) => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold(arrow)));
    await advance(DRIVE_HEARTBEAT_MS * 5);
    expect(fake.driveCommands()).toEqual(Array(6).fill(command));
  });

  it('sends one "stop" on release and nothing after it', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('up')));
    await advance(DRIVE_HEARTBEAT_MS);
    await run(() => result.current.setArrows(NO_ARROWS));
    expect(result.current.driving).toBe(false);
    await advance(2000);
    expect(fake.driveCommands()).toEqual(['forward', 'forward', 'stop']);
  });

  it('a quick tap still sends the command then stop', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('down')));
    await run(() => result.current.setArrows(NO_ARROWS));
    await advance(1000);
    expect(fake.driveCommands()).toEqual(['backward', 'stop']);
  });

  it('sliding from forward to backward stops before reversing', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('up')));
    await run(() => result.current.setArrows(hold('down')));
    await advance(DRIVE_HEARTBEAT_MS);
    expect(fake.driveCommands()).toEqual(['forward', 'stop', 'backward', 'backward']);
  });

  it('holding up and down together stops the car', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('up')));
    await run(() => result.current.setArrows(hold('up', 'down')));
    expect(result.current.driving).toBe(false);
    await advance(1000);
    expect(fake.driveCommands()).toEqual(['forward', 'stop']);
  });
});

describe('two fingers: driving and steering together', () => {
  it('steers while driving forward without interrupting the heartbeat', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('up')));
    await advance(DRIVE_HEARTBEAT_MS);
    await run(() => result.current.setArrows(hold('up', 'left')));
    await advance(DRIVE_HEARTBEAT_MS * 2);
    await run(() => result.current.setArrows(hold('up')));
    await advance(DRIVE_HEARTBEAT_MS);

    expect(result.current.steeringAngle).toBeLessThan(0);
    expect(fake.steeringAngles().length).toBeGreaterThan(0);
    expect(result.current.driving).toBe(true);
    // One steady stream: every message (heartbeats and steering updates) says forward.
    expect(fake.driveCommands().length).toBeGreaterThanOrEqual(5);
    expect(fake.driveCommands().every((c) => c === 'forward')).toBe(true);
    expect(Math.min(...fake.steeringAngles())).toBeLessThan(0); // the steering went out with them
  });

  it('steers while reversing', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('down', 'right')));
    await advance(STEERING_TICK_MS * 3);
    expect(result.current.drive).toBe('backward');
    expect(result.current.steeringAngle).toBe(STEERING_STEP_DEG * 4);
    expect(fake.driveCommands()).not.toContain('stop');
  });

  it('lifting the steering finger keeps the car driving', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('up', 'right')));
    await run(() => result.current.setArrows(hold('up')));
    await advance(DRIVE_HEARTBEAT_MS * 2);
    expect(fake.driveCommands()).not.toContain('stop');
  });

  it('lifting the drive finger stops the car but keeps turning', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('up', 'right')));
    await run(() => result.current.setArrows(hold('right')));
    const before = result.current.steeringAngle;
    await advance(STEERING_TICK_MS * 2);
    expect(fake.driveCommands().at(-1)).toBe('stop');
    expect(result.current.steeringAngle).toBeGreaterThan(before);
  });

  it('reports "active" while any arrow is held', async () => {
    const { result } = await setup();
    expect(result.current.active).toBe(false);
    await run(() => result.current.setArrows(hold('left')));
    expect(result.current.active).toBe(true);
    await run(() => result.current.setArrows(NO_ARROWS));
    expect(result.current.active).toBe(false);
  });

  it('stopAll lets go of everything and stops the car', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('up', 'left')));
    await run(() => result.current.stopAll());
    expect(result.current).toMatchObject({ arrows: NO_ARROWS, driving: false, turning: 0, active: false });
    expect(fake.driveCommands().at(-1)).toBe('stop');
  });
});

describe('safety stops', () => {
  it.each(['background', 'inactive'] as const)('stops the car and the steering when the app goes %s', async (state) => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('up', 'left')));
    await run(() => appStateListener!(state));

    expect(result.current.driving).toBe(false);
    expect(result.current.turning).toBe(0);
    const angle = result.current.steeringAngle;
    await advance(1000);
    expect(fake.driveCommands().at(-1)).toBe('stop');
    expect(fake.driveCommands().filter((c) => c === 'stop')).toHaveLength(1);
    expect(result.current.steeringAngle).toBe(angle);
  });

  it('does not start driving again when the app comes back', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('down')));
    await run(() => appStateListener!('background'));
    await run(() => appStateListener!('active'));
    expect(result.current.driving).toBe(false);
  });

  it('sends "stop" if the controller screen closes while driving', async () => {
    const { result, unmount } = await setup();
    await run(() => result.current.setArrows(hold('up', 'right')));
    await unmount();
    await advance(0);
    expect(fake.driveCommands().at(-1)).toBe('stop');
    expect(fake.socket().readyState).toBe(3); // connection closed

    const countAfterUnmount = fake.sent.length;
    await advance(STATUS_POLL_MS * 3);
    expect(fake.sent).toHaveLength(countAfterUnmount); // no heartbeats, steering or checks leak
    expect(fake.sockets).toHaveLength(1); // and no reconnecting
  });

  it('changing the robot address while driving stops the car at the old address', async () => {
    const { result, rerender } = await setup();
    await run(() => result.current.setArrows(hold('up')));
    await rerender({ url: 'ws://10.0.0.7:9100' });
    await advance(10);
    const oldCommands = fake.sent.filter((m) => m.url === ROBOT && m.op === 'publish');
    expect(oldCommands.at(-1)!.msg.twist.linear.x).toBe(0);
  });
});

describe('dead connections', () => {
  it('a link that goes silent mid-drive is replaced, and the held arrow keeps driving on the new one', async () => {
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('up')));
    fake.socket().silenced = true; // Wi-Fi drops: the socket still looks open, nothing comes back

    // The next driver check gets no answer, so the dead link is dropped and a fresh one opened.
    await advance(STATUS_POLL_MS + REQUEST_TIMEOUT_MS);
    expect(fake.sockets).toHaveLength(2);
    expect(fake.sockets[0].readyState).toBe(3);
    const sentOnDeadLink = fake.sent.filter((m) => m.socket === 0).length;

    await advance(DRIVE_HEARTBEAT_MS * 2);
    expect(result.current.connection).toBe('connected');
    expect(fake.sent.filter((m) => m.socket === 0)).toHaveLength(sentOnDeadLink); // nothing more on the dead link
    const onNewLink = fake.sent.filter((m) => m.socket === 1 && m.op === 'publish');
    expect(onNewLink.length).toBeGreaterThan(0);
    expect(onNewLink.every((m) => m.msg.twist.linear.x > 0)).toBe(true); // still driving forward
  });

  it('an address that never answers shows "disconnected" instead of "checking" forever', async () => {
    fake.unreachable = true;
    const { result } = await setup();
    expect(result.current.connection).toBe('checking');
    await advance(CONNECT_TIMEOUT_MS);
    expect(result.current.connection).toBe('disconnected');
  });

  it('connects once the address starts answering', async () => {
    fake.unreachable = true;
    const { result } = await setup();
    await advance(CONNECT_TIMEOUT_MS);
    fake.unreachable = false;
    await advance(RECONNECT_MS + 10);
    expect(result.current.connection).toBe('connected');
  });
});

describe('error reporting', () => {
  it('shows errors that rosbridge reports, until the connection is re-made', async () => {
    const { result } = await setup();
    expect(result.current.lastError).toBeNull();

    const problem = 'Unable to load the manifest for package ackermann_msgs';
    await run(() => fake.socket().receive({ op: 'status', level: 'error', msg: problem }));
    expect(result.current.lastError).toBe(problem);

    await run(() => fake.socket().drop());
    await advance(RECONNECT_MS + 10);
    expect(result.current.lastError).toBeNull();
  });

  it('says "not connected" when a command cannot be sent', async () => {
    fake.goOffline();
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('up')));
    expect(result.current.lastError).toBe('not connected');
  });

  it('keeps working (no crash) while rosbridge is unreachable', async () => {
    fake.goOffline();
    const { result } = await setup();
    await run(() => result.current.setArrows(hold('up', 'left')));
    await advance(1000);
    expect(result.current.driving).toBe(true);
    expect(result.current.steeringAngle).toBe(-45);
    expect(fake.sent).toEqual([]);
  });
});
