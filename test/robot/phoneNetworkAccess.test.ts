// Can a phone on the same Wi-Fi reach the mock robot?
//
// Starts the real `npm run mock-robot` script, then connects the way Expo Go
// does: through this computer's network (LAN) address, using the app's own
// address logic and API client. Skipped if this computer has no network address.

import { ChildProcess, spawn } from 'child_process';
import http from 'http';
import type { AddressInfo } from 'net';
import path from 'path';
import { getStatus, sendDrive, setSteering } from '../../src/api/robotApi';
import { defaultRobotUrl } from '../../src/api/robotAddress';
import { lanAddresses } from '../../robot-mock/server';

const SCRIPT = path.resolve(__dirname, '../../robot-mock/server.js');
const lanIp = lanAddresses()[0];
const describeIfOnNetwork = lanIp ? describe : describe.skip;

if (!lanIp) console.warn('No network address found; skipping phone network tests.');

/** Runs `node robot-mock/server.js` on a free port and resolves once it is listening. */
function startMockRobotScript(): Promise<{ proc: ChildProcess; port: number; output: () => string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [SCRIPT], { env: { ...process.env, PORT: '0' } });
    let out = '';
    const timer = setTimeout(() => reject(new Error(`mock robot did not start:\n${out}`)), 10_000);
    proc.stdout!.on('data', (chunk) => {
      out += chunk;
      const match = out.match(/listening on port (\d+)/);
      if (match && out.includes('Endpoints:')) {
        clearTimeout(timer);
        resolve({ proc, port: Number(match[1]), output: () => out });
      }
    });
    proc.stderr!.on('data', (chunk) => (out += chunk));
    proc.on('exit', (code) => reject(new Error(`mock robot exited (${code}):\n${out}`)));
  });
}

describeIfOnNetwork(`phone on the same Wi-Fi (this computer is ${lanIp})`, () => {
  let robot: Awaited<ReturnType<typeof startMockRobotScript>>;

  beforeAll(async () => {
    robot = await startMockRobotScript();
  });

  afterAll(() => {
    robot?.proc.kill();
  });

  it('the address the phone app picks reaches the mock robot', async () => {
    // What Expo Go reports when the phone loads the app from this computer.
    const phoneUrl = defaultRobotUrl({ platform: 'ios', hostUri: `${lanIp}:8081`, port: robot.port });
    expect(phoneUrl).toBe(`http://${lanIp}:${robot.port}`);

    const result = await getStatus(phoneUrl);
    expect(result).toEqual({ ok: true, data: { ok: true, steeringAngle: 0, driving: 'stop' } });
  });

  it('the phone can steer, drive and stop the robot over the network', async () => {
    const phoneUrl = `http://${lanIp}:${robot.port}`;
    expect(await setSteering(phoneUrl, -20)).toMatchObject({ ok: true, data: { steeringAngle: -20 } });
    expect(await sendDrive(phoneUrl, 'forward')).toMatchObject({ ok: true, data: { driving: 'forward' } });
    expect(await sendDrive(phoneUrl, 'stop')).toMatchObject({ ok: true, data: { driving: 'stop' } });
  });

  it('prints the address to use on a phone when it starts', () => {
    expect(robot.output()).toContain(`Phones on the same Wi-Fi: http://${lanIp}:${robot.port}`);
  });

  it('control check: a robot listening only on localhost is NOT reachable this way', async () => {
    // Proves this test would catch a robot that only accepts connections from its own computer.
    const localOnly = http.createServer((_req, res) => res.end('{}'));
    await new Promise<void>((r) => localOnly.listen(0, '127.0.0.1', r));
    const { port } = localOnly.address() as AddressInfo;
    try {
      expect((await getStatus(`http://127.0.0.1:${port}`)).ok).toBe(true);
      expect((await getStatus(`http://${lanIp}:${port}`)).ok).toBe(false);
    } finally {
      await new Promise((r) => localOnly.close(r));
    }
  });
});
