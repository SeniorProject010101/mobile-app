// The robot link: app units -> ROS AckermannDrive messages, the driver check,
// and stopping the car when the connection is closed.

import { DRIVE_MSG_TYPE, DRIVE_SPEED_MPS, DRIVE_TOPIC, MAX_STEERING_ANGLE, REQUEST_TIMEOUT_MS } from '../../src/api/config';
import { RobotLink, clampAngle, toAckermann } from '../../src/api/robotApi';
import { FakeBridge, installFakeBridge } from '../helpers/fakeBridge';

const ROBOT = 'ws://robot.local:9090';
const DEG = Math.PI / 180;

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

describe('toAckermann (app units -> ROS units)', () => {
  it('converts degrees to radians and flips the sign: ROS uses positive = left', () => {
    expect(toAckermann(-20, 'stop').steering_angle).toBeCloseTo(20 * DEG); // app: 20° left
    expect(toAckermann(30, 'stop').steering_angle).toBeCloseTo(-30 * DEG); // app: 30° right
    expect(toAckermann(0, 'stop').steering_angle).toBe(0);
    expect(Object.is(toAckermann(0, 'stop').steering_angle, -0)).toBe(false);
  });

  it('caps the angle at ±45°', () => {
    expect(toAckermann(-90, 'stop').steering_angle).toBeCloseTo(45 * DEG);
  });

  it(`drives at +${DRIVE_SPEED_MPS} m/s forward, -${DRIVE_SPEED_MPS} backward, 0 when stopped`, () => {
    expect(toAckermann(0, 'forward').speed).toBe(DRIVE_SPEED_MPS);
    expect(toAckermann(0, 'backward').speed).toBe(-DRIVE_SPEED_MPS);
    expect(toAckermann(0, 'stop').speed).toBe(0);
  });
});

describe('connecting', () => {
  it(`advertises ${DRIVE_TOPIC} as ${DRIVE_MSG_TYPE} once connected`, async () => {
    await connected();
    expect(bridge.sent).toEqual([{ url: ROBOT, op: 'advertise', topic: DRIVE_TOPIC, type: DRIVE_MSG_TYPE }]);
  });
});

describe('sendCommand', () => {
  it('publishes one AckermannDrive message with both the angle and the speed', async () => {
    const link = await connected();
    expect(link.sendCommand(-20, 'forward')).toEqual({ ok: true, data: null });
    const msg = bridge.sent.at(-1)!;
    expect(msg).toMatchObject({ op: 'publish', topic: DRIVE_TOPIC });
    expect(msg.msg.steering_angle).toBeCloseTo(20 * DEG);
    expect(msg.msg.speed).toBe(DRIVE_SPEED_MPS);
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
