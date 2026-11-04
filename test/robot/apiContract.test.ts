// The app's real API client talking to the mock robot over real HTTP.
// If the app and the robot ever disagree about the API, this fails.

import http from 'http';
import type { AddressInfo } from 'net';
import { REQUEST_TIMEOUT_MS } from '../../src/api/config';
import { getStatus, sendDrive, setSteering } from '../../src/api/robotApi';
import { WATCHDOG_MS, sleep, useMockRobot } from './helpers';

const robot = useMockRobot();

it('reads the robot status', async () => {
  expect(await getStatus(robot.url)).toEqual({
    ok: true,
    data: { ok: true, steeringAngle: 0, driving: 'stop' },
  });
});

it('steers the robot, capped at 45°', async () => {
  expect(await setSteering(robot.url, -25)).toMatchObject({ ok: true, data: { steeringAngle: -25 } });
  expect(await setSteering(robot.url, 90)).toMatchObject({ ok: true, data: { steeringAngle: 45 } });
});

it('drives and stops the robot', async () => {
  expect(await sendDrive(robot.url, 'forward')).toMatchObject({ ok: true, data: { driving: 'forward' } });
  expect(await sendDrive(robot.url, 'stop')).toMatchObject({ ok: true, data: { driving: 'stop' } });
});

it('drives the robot backward', async () => {
  expect(await sendDrive(robot.url, 'backward')).toMatchObject({ ok: true, data: { driving: 'backward' } });
  expect(await sendDrive(robot.url, 'stop')).toMatchObject({ ok: true, data: { driving: 'stop' } });
});

it("the app's sequence numbers are accepted in order", async () => {
  await sendDrive(robot.url, 'forward');
  await setSteering(robot.url, 10);
  await sendDrive(robot.url, 'stop');
  await setSteering(robot.url, 20);
  expect(robot.log.filter((l) => l.includes('stale'))).toEqual([]);
  expect((await getStatus(robot.url)).ok && (await getStatus(robot.url))).toMatchObject({
    data: { steeringAngle: 20, driving: 'stop' },
  });
});

it('the app heartbeat (every 200 ms) is fast enough to beat the robot watchdog', async () => {
  // Same ratio as the app: heartbeat interval well under the watchdog window.
  for (let i = 0; i < 5; i++) {
    await sendDrive(robot.url, 'forward');
    await sleep(WATCHDOG_MS / 2.5);
  }
  expect((await getStatus(robot.url)).ok).toBe(true);
  const res = await getStatus(robot.url);
  expect(res.ok && res.data.driving).toBe('forward');
});

it('reports a clean error when nothing is listening at the address', async () => {
  const result = await getStatus('http://127.0.0.1:1');
  expect(result.ok).toBe(false);
});

it(`gives up on a robot that never answers after ${REQUEST_TIMEOUT_MS} ms`, async () => {
  const silent = http.createServer(() => {}); // accepts, never replies
  await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(silent.address() as AddressInfo).port}`;
  try {
    const started = Date.now();
    expect(await getStatus(url)).toEqual({ ok: false, error: 'timed out' });
    expect(Date.now() - started).toBeLessThan(REQUEST_TIMEOUT_MS + 1000);
  } finally {
    silent.closeAllConnections();
    await new Promise((r) => silent.close(r));
  }
});
