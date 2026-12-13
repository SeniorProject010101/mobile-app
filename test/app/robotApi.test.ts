// The robot link: app units -> ROS TwistStamped messages on /cmd_vel, the driver check,
// and stopping the car when the connection is closed.

import {
  DRIVE_MSG_TYPE,
  DRIVE_SPEED_MPS,
  DRIVE_TOPIC,
  MAX_STEERING_ANGLE,
  REQUEST_TIMEOUT_MS,
  TURN_RATE_AT_FULL_LOCK,
} from '../../src/api/config';
import { RobotLink, clampAngle, toTwist } from '../../src/api/robotApi';
import { FakeBridge, installFakeBridge } from '../helpers/fakeBridge';

const ROBOT = 'ws://robot.local:9090';
/** Yaw rate (rad/s) per degree of wheel angle. */
const PER_DEG = TURN_RATE_AT_FULL_LOCK / MAX_STEERING_ANGLE;
const yaw = (angle: number, drive: 'forward' | 'backward' | 'stop') => toTwist(angle, drive).twist.angular.z;
const speed = (drive: 'forward' | 'backward' | 'stop') => toTwist(0, drive).twist.linear.x;

let bridge: FakeBridge;
let links: RobotLink[];

beforeEach(() => {
  jest.useFakeTimers();
  bridge = installFakeBridge();
  links = [];
});

afterEach(() => {
  links.forEach((l) => l.close());
  jest.useRealTimers();
});

const tick = (ms = 0) => jest.advanceTimersByTimeAsync(ms);

async function connected(events = {}) {
  const link = new RobotLink(ROBOT, events);
  links.push(link);
  await tick();
  return link;
}

describe('clampAngle', () => {
  it('keeps angles inside the ±45° range unchanged', () => {
    expect(clampAngle(0)).toBe(0);
    expect(clampAngle(-30)).toBe(-30);
    expect(clampAngle(MAX_STEERING_ANGLE)).toBe(45);
  });

  it('caps angles beyond 45° in either direction', () => {
    expect(clampAngle(90)).toBe(45);
    expect(clampAngle(-200)).toBe(-45);
  });

  it('rounds to whole degrees', () => {
    expect(clampAngle(12.4)).toBe(12);
    expect(clampAngle(-12.6)).toBe(-13);
  });
});

describe('toTwist (app units -> ROS units)', () => {
  it('turns the wheel angle into a yaw rate and flips the sign: ROS uses positive = left', () => {
    expect(yaw(-20, 'forward')).toBeCloseTo(20 * PER_DEG); // app: 20° left
    expect(yaw(30, 'forward')).toBeCloseTo(-30 * PER_DEG); // app: 30° right
    expect(yaw(0, 'forward')).toBe(0);
    expect(Object.is(yaw(0, 'forward'), -0)).toBe(false);
  });

  it(`sends ${TURN_RATE_AT_FULL_LOCK} rad/s at full lock and caps the angle at ±45°`, () => {
    expect(yaw(-45, 'forward')).toBeCloseTo(TURN_RATE_AT_FULL_LOCK);
    expect(yaw(-90, 'forward')).toBeCloseTo(TURN_RATE_AT_FULL_LOCK);
  });

  it('flips the yaw rate when reversing, so the wheels still point the chosen way (like app.py)', () => {
    expect(yaw(-20, 'backward')).toBeCloseTo(-20 * PER_DEG);
    expect(yaw(-20, 'stop')).toBeCloseTo(20 * PER_DEG);
  });

  it(`drives at +${DRIVE_SPEED_MPS} m/s forward, -${DRIVE_SPEED_MPS} backward, 0 when stopped`, () => {
    expect(speed('forward')).toBe(DRIVE_SPEED_MPS);
    expect(speed('backward')).toBe(-DRIVE_SPEED_MPS);
    expect(speed('stop')).toBe(0);
  });

  it('fills in the rest of TwistStamped with zeros', () => {
    expect(toTwist(0, 'stop')).toEqual({
      header: { stamp: { sec: 0, nanosec: 0 }, frame_id: '' },
      twist: { linear: { x: 0, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } },
    });
  });
});

describe('connecting', () => {
  it(`advertises ${DRIVE_TOPIC} as ${DRIVE_MSG_TYPE} once connected`, async () => {
    await connected();
    expect(bridge.sent).toEqual([{ url: ROBOT, socket: 0, op: 'advertise', topic: DRIVE_TOPIC, type: DRIVE_MSG_TYPE }]);
  });
});

describe('sendCommand', () => {
  it('publishes one TwistStamped message with both the steering and the speed', async () => {
    const link = await connected();
    expect(link.sendCommand(-20, 'forward')).toEqual({ ok: true, data: null });
    const msg = bridge.sent.at(-1)!;
    expect(msg).toMatchObject({ op: 'publish', topic: DRIVE_TOPIC });
    expect(msg.msg.twist.angular.z).toBeCloseTo(20 * PER_DEG);
    expect(msg.msg.twist.linear.x).toBe(DRIVE_SPEED_MPS);
    expect(bridge.commands()).toEqual([{ angle: -20, drive: 'forward' }]);
  });

  it('reports "not connected" and sends nothing before the connection is up', () => {
    const link = new RobotLink(ROBOT);
    links.push(link);
    expect(link.sendCommand(0, 'forward')).toEqual({ ok: false, error: 'not connected' });
    expect(bridge.sent).toEqual([]);
  });
});

describe('checkStatus', () => {
  it('"connected" when the car driver node subscribes to the drive topic', async () => {
    const link = await connected();
    const status = link.checkStatus();
    expect(bridge.statusChecks()).toEqual([
      expect.objectContaining({ op: 'call_service', service: '/rosapi/subscribers', args: { topic: DRIVE_TOPIC } }),
    ]);
    await tick();
    expect(await status).toBe('connected');
  });

  it('"no-driver" when rosbridge answers but nothing listens on the drive topic', async () => {
    bridge.driverRunning = false;
    const link = await connected();
    const status = link.checkStatus();
    await tick();
    expect(await status).toBe('no-driver');
  });

  it('"disconnected" when there is no connection', async () => {
    bridge.goOffline();
    const link = await connected();
    expect(await link.checkStatus()).toBe('disconnected');
  });

  it(`"disconnected" when rosbridge stops answering for ${REQUEST_TIMEOUT_MS} ms`, async () => {
    const link = await connected();
    bridge.silent = true;
    const status = link.checkStatus();
    await tick(REQUEST_TIMEOUT_MS);
    expect(await status).toBe('disconnected');
  });

  it('a silent connection is dropped and replaced, so commands never queue up behind it', async () => {
    const link = await connected();
    link.sendCommand(0, 'forward');
    bridge.silent = true; // the link goes dead without closing
    const status = link.checkStatus();
    await tick(REQUEST_TIMEOUT_MS);
    expect(await status).toBe('disconnected');
    expect(bridge.sockets).toHaveLength(2);
    expect(bridge.sockets[0].readyState).toBe(3);

    await tick(1); // the new connection opens
    bridge.silent = false;
    link.sendCommand(0, 'forward');
    const publishes = bridge.sent.filter((m) => m.op === 'publish');
    expect(publishes.map((m) => m.socket)).toEqual([0, 1]); // the second command used the new link
  });

  it('a rosbridge that answers "no such service" is not treated as dead', async () => {
    const link = await connected();
    const status = link.checkStatus();
    bridge.socket().receive({ op: 'service_response', id: bridge.statusChecks()[0].id, values: 'Service /rosapi/subscribers does not exist', result: false });
    expect(await status).toBe('no-driver');
    expect(bridge.sockets).toHaveLength(1);
  });
});

describe('close', () => {
  it('tells the car to stop (keeping the wheel angle) if it was last told to move', async () => {
    const link = await connected();
    link.sendCommand(15, 'backward');
    link.close();
    expect(bridge.commands()).toEqual([
      { angle: 15, drive: 'backward' },
      { angle: 15, drive: 'stop' },
    ]);
  });

  it('sends nothing extra if the car is already stopped', async () => {
    const link = await connected();
    link.sendCommand(15, 'stop');
    link.close();
    expect(bridge.commands()).toEqual([{ angle: 15, drive: 'stop' }]);
  });
});
