// The app's real robot link talking to the mock rosbridge over a real WebSocket.
// If the app and the robot ever disagree about the protocol, units or signs, this fails.

import type { AddressInfo } from 'net';
import { WebSocketServer } from 'ws';
import { REQUEST_TIMEOUT_MS } from '../../src/api/config';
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
  await carReaches({ steeringAngle: -20, driving: 'forward', speed: 0.5 });
});

it('steers right and drives backward, then stops', async () => {
  const { link } = await connect();
  link.sendCommand(30, 'backward');
  await carReaches({ steeringAngle: 30, driving: 'backward', speed: -0.5 });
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

it('the app heartbeat (every 200 ms) is fast enough to beat the robot watchdog', async () => {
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
