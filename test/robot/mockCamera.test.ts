// The mock robot's camera: a simulated camera node behind the mock rosbridge.
// These tests also describe what the real camera (through rosbridge on the Pi)
// must do for the app: publish sensor_msgs/msg/CompressedImage on the camera
// topic, honour throttle_rate, and show up in /rosapi/publishers.

import zlib from 'zlib';
import { advancePose, crc32, renderFrame } from '../../robot-mock/camera';
import { CAMERA_MSG_TYPE, CAMERA_TOPIC } from '../../robot-mock/server';
import { CAMERA_MSG_TYPE as APP_CAMERA_MSG_TYPE, CAMERA_TOPIC as APP_CAMERA_TOPIC } from '../../src/api/config';
import { rawClient, sleep, useMockRobot, waitFor } from './helpers';

const mock = useMockRobot();

const isFrame = (m: any) => m.op === 'publish' && m.topic === CAMERA_TOPIC;
const errorReply = (m: any) => m.op === 'status' && m.level === 'error';

/** Reads a PNG file: checks its structure and returns its size and pixel rows. */
function readPng(png: Buffer) {
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  let offset = 8;
  let width = 0;
  let height = 0;
  const idat: Buffer[] = [];
  const types: string[] = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    expect(png.readUInt32BE(offset + 8 + length)).toBe(crc32(png.subarray(offset + 4, offset + 8 + length)));
    types.push(type);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
    }
    if (type === 'IDAT') idat.push(data);
    offset += 12 + length;
  }
  expect(types[0]).toBe('IHDR');
  expect(types.at(-1)).toBe('IEND');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  expect(raw.length).toBe((width * 3 + 1) * height);
  return { width, height, raw };
}

async function watcher(extra: object = {}) {
  const c = await rawClient(mock.url);
  c.send({ op: 'subscribe', id: 'cam', topic: CAMERA_TOPIC, type: CAMERA_MSG_TYPE, ...extra });
  return c;
}

describe('agrees with the app', () => {
  it('uses the same camera topic and message type as the app', () => {
    expect(CAMERA_TOPIC).toBe(APP_CAMERA_TOPIC);
    expect(CAMERA_MSG_TYPE).toBe(APP_CAMERA_MSG_TYPE);
  });
});

describe('subscribe', () => {
  it('publishes CompressedImage frames: a header, a format, and the image as base64', async () => {
    const c = await watcher();
    const frame = await c.next(isFrame);
    expect(frame.msg).toEqual({
      header: { stamp: { sec: expect.any(Number), nanosec: expect.any(Number) }, frame_id: 'camera' },
      format: 'png',
      data: expect.stringMatching(/^[A-Za-z0-9+/]+=*$/),
    });
    const { width, height } = readPng(Buffer.from(frame.msg.data, 'base64'));
    expect([width, height]).toEqual([640, 480]);
    expect(mock.log).toContain('camera: client subscribed (1 watching)');
  });

  it('sends about 15 frames a second', async () => {
    const c = await watcher();
    await sleep(1000);
    const frames = c.received.filter(isFrame).length;
    expect(frames).toBeGreaterThanOrEqual(8);
    expect(frames).toBeLessThanOrEqual(17);
  });

  it('honours throttle_rate (at most one frame per that many ms)', async () => {
    const c = await watcher({ throttle_rate: 300 });
    await sleep(1000);
    const frames = c.received.filter(isFrame).length;
    expect(frames).toBeGreaterThanOrEqual(2);
    expect(frames).toBeLessThanOrEqual(4);
  });

  it('accepts a subscribe without a type', async () => {
    const c = await rawClient(mock.url);
    c.send({ op: 'subscribe', topic: CAMERA_TOPIC });
    await c.next(isFrame);
  });

  it('rejects the wrong message type', async () => {
    const c = await rawClient(mock.url);
    c.send({ op: 'subscribe', topic: CAMERA_TOPIC, type: 'sensor_msgs/msg/Image' });
    expect((await c.next(errorReply)).msg).toMatch(/has type sensor_msgs\/msg\/CompressedImage, not sensor_msgs\/msg\/Image/);
  });

  it('rejects topics it does not publish', async () => {
    const c = await rawClient(mock.url);
    c.send({ op: 'subscribe', topic: '/scan', type: 'sensor_msgs/msg/LaserScan' });
    expect((await c.next(errorReply)).msg).toMatch(/only publishes \/camera\/image_raw\/compressed/);
  });

  it('unsubscribe stops the frames', async () => {
    const c = await watcher();
    await c.next(isFrame);
    c.send({ op: 'unsubscribe', id: 'cam', topic: CAMERA_TOPIC });
    await sleep(150);
    c.received.length = 0;
    await sleep(300);
    expect(c.received.filter(isFrame)).toEqual([]);
  });

  it('only sends frames to clients that subscribed', async () => {
    const watching = await watcher();
    const other = await rawClient(mock.url);
    await watching.next(isFrame);
    await sleep(200);
    expect(other.received.filter(isFrame)).toEqual([]);
  });

  it('sends nothing while the camera node is down, and starts again when it is back', async () => {
    mock.robot.cameraRunning = false;
    const c = await watcher();
    await sleep(300);
    expect(c.received.filter(isFrame)).toEqual([]);
    mock.robot.cameraRunning = true;
    await c.next(isFrame);
  });
});

describe('/rosapi/publishers (is there a camera?)', () => {
  const ask = async (topic: string) => {
    const c = await rawClient(mock.url);
    c.send({ op: 'call_service', id: 'p1', service: '/rosapi/publishers', args: { topic } });
    return c.next((m) => m.op === 'service_response');
  };

  it('lists the camera node for the camera topic', async () => {
    expect(await ask(CAMERA_TOPIC)).toEqual({
      op: 'service_response',
      id: 'p1',
      service: '/rosapi/publishers',
      values: { publishers: ['/camera'] },
      result: true,
    });
  });

  it('lists nobody when the camera node is down, or for another topic', async () => {
    expect((await ask('/other')).values).toEqual({ publishers: [] });
    mock.robot.cameraRunning = false;
    expect((await ask(CAMERA_TOPIC)).values).toEqual({ publishers: [] });
  });
});

describe('the simulated view moves with the car', () => {
  /** Drives for `ms` with heartbeats (faster than the watchdog). */
  async function drive(yawRate: number, speed: number, ms: number) {
    const c = await rawClient(mock.url);
    c.advertise();
    const msg = { header: { stamp: { sec: 0, nanosec: 0 }, frame_id: '' }, twist: { linear: { x: speed, y: 0, z: 0 }, angular: { x: 0, y: 0, z: yawRate } } };
    const end = Date.now() + ms;
    while (Date.now() < end) {
      c.send({ op: 'publish', topic: '/cmd_vel', msg });
      await sleep(50);
    }
    c.send({ op: 'publish', topic: '/cmd_vel', msg: { ...msg, twist: { ...msg.twist, linear: { x: 0, y: 0, z: 0 } } } });
  }

  it('driving forward moves the car forward, and the picture changes', async () => {
    const c = await watcher();
    const before = (await c.next(isFrame)).msg.data;
    await drive(0, 1, 400);
    expect(mock.robot.pose.x).toBeGreaterThan(0.2);
    expect(mock.robot.pose.heading).toBeCloseTo(0);
    c.received.length = 0;
    expect((await c.next(isFrame)).msg.data).not.toBe(before);
  });

  it('steering left turns the car left (heading goes up, ROS convention)', async () => {
    await watcher();
    await drive(0.3, 1, 400);
    expect(mock.robot.pose.heading).toBeGreaterThan(0.05);
    expect(mock.robot.pose.y).toBeGreaterThan(0);
  });

  it('standing still does not move the car, even with the wheels turned', async () => {
    await watcher();
    await drive(0.3, 0, 300);
    expect(mock.robot.pose).toEqual({ x: 0, y: 0, heading: 0 });
  });
});

describe('frame drawing', () => {
  it('draws a valid PNG of the requested size', () => {
    const { width, height } = readPng(renderFrame({ x: 0, y: 0, heading: 0 }, 160, 120));
    expect([width, height]).toEqual([160, 120]);
  });

  it('turning changes the picture; the same pose always gives the same picture', () => {
    const a = renderFrame({ x: 0, y: 0, heading: 0 }, 160, 120);
    expect(renderFrame({ x: 0, y: 0, heading: 0 }, 160, 120)).toEqual(a);
    expect(renderFrame({ x: 0, y: 0, heading: 0.5 }, 160, 120)).not.toEqual(a);
  });

  it('frames are small enough to stream over Wi-Fi (well under 100 kB)', () => {
    expect(renderFrame({ x: 3, y: 0.5, heading: 0.3 }).length).toBeLessThan(100_000);
  });

  it('advancePose: a car moves along its heading and turns only while moving', () => {
    expect(advancePose({ x: 0, y: 0, heading: 0 }, 2, 0, 0.5)).toEqual({ x: 1, y: 0, heading: 0 });
    expect(advancePose({ x: 0, y: 0, heading: 0 }, 0, 0.3, 1)).toEqual({ x: 0, y: 0, heading: 0 });
    const turned = advancePose({ x: 0, y: 0, heading: 0 }, 1, 0.5, 1);
    expect(turned.heading).toBeCloseTo(0.5);
    expect(turned.y).toBeGreaterThan(0);
  });
});

it('stops drawing frames once nobody is watching', async () => {
  const c = await watcher();
  await c.next(isFrame);
  c.close();
  await waitFor(() => mock.log.some((l) => l.startsWith('client disconnected')));
  const pose = { ...mock.robot.pose };
  await sleep(200);
  expect(mock.robot.pose).toEqual(pose);
});
