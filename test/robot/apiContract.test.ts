// The app's real robot link talking to the mock rosbridge over a real WebSocket.
// If the app and the robot ever disagree about the protocol, units or signs, this fails.

import net, { AddressInfo } from 'net';
import { WebSocketServer } from 'ws';
import { CameraLink } from '../../src/api/camera';
import { CAMERA_THROTTLE_MS, CONNECT_TIMEOUT_MS, DRIVE_SPEED_MPS, REQUEST_TIMEOUT_MS } from '../../src/api/config';
import { RobotLink } from '../../src/api/robotApi';
import { WATCHDOG_MS, sleep, useMockRobot, waitFor } from './helpers';

const mock = useMockRobot();
let links: RobotLink[] = [];

afterEach(() => {
  links.forEach((l) => l.close());
  links = [];
});

async function connect(url = mock.url) {
  const errors: string[] = [];
  const link = new RobotLink(url, { onError: (e) => errors.push(e) });
  links.push(link);
  await waitFor(() => link.isOpen);
  return { link, errors };
}

/** Waits until the mock car reaches a state. */
const carReaches = (expected: Partial<typeof mock.robot.state>) =>
  waitFor(() => Object.entries(expected).every(([k, v]) => (mock.robot.state as any)[k] === v));

it('connects and finds the car driver running', async () => {
  const { link } = await connect();
  expect(await link.checkStatus()).toBe('connected');
});

it('reports "no-driver" when the car driver node is not running', async () => {
  mock.robot.driverRunning = false;
  const { link } = await connect();
  expect(await link.checkStatus()).toBe('no-driver');
});

it('steers left and drives forward: units and signs survive the trip through ROS', async () => {
  const { link } = await connect();
  link.sendCommand(-20, 'forward'); // app: 20° left
  await carReaches({ steeringAngle: -20, driving: 'forward', speed: DRIVE_SPEED_MPS });
});

it('steers right and drives backward, then stops', async () => {
  const { link } = await connect();
  link.sendCommand(30, 'backward');
  await carReaches({ steeringAngle: 30, driving: 'backward', speed: -DRIVE_SPEED_MPS });
  link.sendCommand(30, 'stop');
  await carReaches({ steeringAngle: 30, driving: 'stop', speed: 0 });
});

it('every message the app sends is valid: rosbridge reports no errors', async () => {
  const { link, errors } = await connect();
  for (const [angle, drive] of [[0, 'forward'], [-45, 'forward'], [45, 'backward'], [0, 'stop']] as const) {
    link.sendCommand(angle, drive);
  }
  await link.checkStatus(); // one round trip, so every publish has been handled
  expect(errors).toEqual([]);
  expect(mock.log.filter((l) => l.startsWith('error'))).toEqual([]);
});

it('the app heartbeat (every 100 ms) is fast enough to beat the robot watchdog', async () => {
  // Same ratio as the app: heartbeat interval well under the watchdog window.
  const { link } = await connect();
  for (let i = 0; i < 5; i++) {
    link.sendCommand(0, 'forward');
    await sleep(WATCHDOG_MS / 2.5);
  }
  expect(mock.robot.state.driving).toBe('forward');
});

it('closing the link while driving stops the car straight away', async () => {
  const { link } = await connect();
  link.sendCommand(10, 'forward');
  await carReaches({ driving: 'forward' });
  link.close();
  await waitFor(() => mock.robot.state.driving === 'stop', WATCHDOG_MS - 50); // before the watchdog would
});

it('reports "disconnected" when nothing is listening at the address', async () => {
  const link = new RobotLink('ws://127.0.0.1:1');
  links.push(link);
  await sleep(100);
  expect(link.isOpen).toBe(false);
  expect(await link.checkStatus()).toBe('disconnected');
});

it(`reports "disconnected" when the server accepts the connection but never answers (${REQUEST_TIMEOUT_MS} ms)`, async () => {
  const silent = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => silent.once('listening', r));
  try {
    const { link } = await connect(`ws://127.0.0.1:${(silent.address() as AddressInfo).port}`);
    const started = Date.now();
    expect(await link.checkStatus()).toBe('disconnected');
    expect(Date.now() - started).toBeGreaterThanOrEqual(REQUEST_TIMEOUT_MS - 50);
  } finally {
    links.forEach((l) => l.close());
    links = [];
    for (const c of silent.clients) c.terminate();
    await new Promise((r) => silent.close(r));
  }
});

describe('dead ends (real sockets)', () => {
  it('a link that goes silent without closing is replaced by a working one', async () => {
    const { link } = await connect();
    link.sendCommand(0, 'forward');
    await carReaches({ driving: 'forward' });

    mock.robot.freezeClients(); // the link is dead but still looks open
    expect(await link.checkStatus()).toBe('disconnected');
    await waitFor(() => link.isOpen); // a fresh connection, straight away
    expect(await link.checkStatus()).toBe('connected');
    link.sendCommand(-10, 'backward');
    await carReaches({ driving: 'backward', steeringAngle: -10 });
  }, 10_000);

  it(`gives up on a connection attempt that never completes after ${CONNECT_TIMEOUT_MS} ms`, async () => {
    // Accepts the TCP connection but never answers the WebSocket handshake.
    const sockets: net.Socket[] = [];
    const hang = net.createServer((s) => sockets.push(s));
    await new Promise<void>((r) => hang.listen(0, '127.0.0.1', r));
    try {
      let closedAt = 0;
      const started = Date.now();
      const link = new RobotLink(`ws://127.0.0.1:${(hang.address() as AddressInfo).port}`, {
        onClose: () => (closedAt ||= Date.now()),
      });
      links.push(link);
      await waitFor(() => closedAt > 0, CONNECT_TIMEOUT_MS + 1000);
      expect(closedAt - started).toBeGreaterThanOrEqual(CONNECT_TIMEOUT_MS - 50);
      expect(await link.checkStatus()).toBe('disconnected');
    } finally {
      links.forEach((l) => l.close());
      links = [];
      sockets.forEach((s) => s.destroy());
      await new Promise((r) => hang.close(r));
    }
  }, 10_000);
});

describe('camera (real sockets)', () => {
  let cameras: CameraLink[] = [];
  afterEach(() => {
    cameras.forEach((c) => c.close());
    cameras = [];
  });

  function watch(url = mock.url) {
    const frames: string[] = [];
    const errors: string[] = [];
    const camera = new CameraLink(url, { onFrame: (f) => frames.push(f), onError: (e) => errors.push(e) });
    cameras.push(camera);
    return { camera, frames, errors };
  }

  it("the app's camera link receives the mock camera's frames as pictures it can show", async () => {
    const { frames, errors } = watch();
    await waitFor(() => frames.length >= 3);
    for (const f of frames) {
      expect(f).toMatch(/^data:image\/png;base64,/);
      const png = Buffer.from(f.split(',')[1], 'base64');
      expect(png.subarray(1, 4).toString()).toBe('PNG');
    }
    expect(errors).toEqual([]);
    expect(mock.log.filter((l) => l.startsWith('error'))).toEqual([]);
  });

  it('frames arrive no faster than the app asked for (throttle_rate)', async () => {
    const { frames } = watch();
    await waitFor(() => frames.length >= 1);
    const start = frames.length;
    await sleep(1000);
    expect(frames.length - start).toBeLessThanOrEqual(Math.ceil(1000 / CAMERA_THROTTLE_MS) + 1);
  });

  it('finds the camera node, and notices when there is none', async () => {
    const { camera } = watch();
    await waitFor(() => camera.isOpen);
    expect(await camera.checkPublisher()).toBe('yes');
    mock.robot.cameraRunning = false;
    expect(await camera.checkPublisher()).toBe('no');
  });

  it('video streaming does not get in the way of driving', async () => {
    const { frames } = watch();
    const { link } = await connect();
    await waitFor(() => frames.length >= 2);
    for (let i = 0; i < 5; i++) {
      link.sendCommand(-15, 'forward');
      await sleep(WATCHDOG_MS / 2.5);
    }
    await carReaches({ driving: 'forward', steeringAngle: -15 });
    expect(await link.checkStatus()).toBe('connected');
    link.sendCommand(-15, 'stop');
    await carReaches({ driving: 'stop' });
  });

  it('closing the camera link stops the video at the robot', async () => {
    const { camera, frames } = watch();
    await waitFor(() => frames.length >= 1);
    camera.close();
    await waitFor(() => mock.log.some((l) => /camera: client unsubscribed \(0 watching\)/.test(l)));
  });
});
