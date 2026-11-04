// Starts a mock rosbridge robot on a free port for each test, and stops it afterwards.
// Also a tiny raw rosbridge client for poking at the protocol directly.

import type { AddressInfo } from 'net';
import { createRobotServer, MockRobot } from '../../robot-mock/server';

export const WATCHDOG_MS = 150; // shorter than the real 500 ms so tests run fast

export function useMockRobot() {
  const ctx = { url: '', log: [] as string[], robot: undefined as unknown as MockRobot };
  let server: ReturnType<typeof createRobotServer>;

  beforeEach(async () => {
    ctx.log = [];
    server = createRobotServer({ watchdogMs: WATCHDOG_MS, log: (m) => ctx.log.push(m) });
    ctx.robot = server.robot;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    ctx.url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    server.robot.disconnectAll();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  return ctx;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits until check() is true (polling), or fails after timeoutMs. */
export async function waitFor(check: () => boolean, timeoutMs = 2000) {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition');
    await sleep(10);
  }
}

/** A raw rosbridge client: send JSON, collect replies. */
export async function rawClient(url: string) {
  const socket = new WebSocket(url);
  const received: any[] = [];
  socket.onmessage = (e) => received.push(JSON.parse(String(e.data)));
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error(`could not connect to ${url}`));
  });
  return {
    received,
    send: (message: unknown) => socket.send(typeof message === 'string' ? message : JSON.stringify(message)),
    /** Waits for the next reply matching `match` (or any reply). */
    async next(match: (m: any) => boolean = () => true, timeoutMs = 2000) {
      await waitFor(() => received.some(match), timeoutMs);
      const i = received.findIndex(match);
      return received.splice(i, 1)[0];
    },
    /** Sends advertise for the drive topic. */
    advertise: () => socket.send(JSON.stringify({ op: 'advertise', topic: '/drive_cmd', type: 'ackermann_msgs/msg/AckermannDrive' })),
    close: () => socket.close(),
  };
}

/** Lets the server process everything sent so far (one round trip). */
export async function roundTrip(client: Awaited<ReturnType<typeof rawClient>>) {
  const id = `sync:${Math.random()}`;
  client.send({ op: 'call_service', id, service: '/rosapi/subscribers', args: { topic: '/sync' } });
  await client.next((m) => m.id === id);
}
