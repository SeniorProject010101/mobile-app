// Starts a mock robot on a free port for a test, and stops it afterwards.

import type { AddressInfo } from 'net';
import { createRobotServer } from '../../robot-mock/server';

export const WATCHDOG_MS = 150; // shorter than the real 500 ms so tests run fast

export function useMockRobot() {
  const ctx = { url: '', log: [] as string[] };
  let server: ReturnType<typeof createRobotServer>;

  beforeEach(async () => {
    ctx.log = [];
    server = createRobotServer({ watchdogMs: WATCHDOG_MS, log: (m) => ctx.log.push(m) });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    ctx.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  return ctx;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
