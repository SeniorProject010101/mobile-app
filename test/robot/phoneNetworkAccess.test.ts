// Can a phone on the same Wi-Fi reach the mock robot?
//
// Starts the real `npm run mock-robot` script (mock rosbridge), then connects
// the way Expo Go does: through this computer's network (LAN) address, using
// the app's own address logic and robot link over a real WebSocket. Skipped if this computer has no network address.

import { ChildProcess, spawn } from 'child_process';
import type { AddressInfo } from 'net';
import path from 'path';
import { WebSocketServer } from 'ws';
import { RobotLink } from '../../src/api/robotApi';
import { defaultRobotUrl } from '../../src/api/robotAddress';
import { lanAddresses } from '../../robot-mock/server';
import { sleep, waitFor } from './helpers';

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
      if (match && out.includes('Topic:')) {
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
  const links: RobotLink[] = [];

  beforeAll(async () => {
    robot = await startMockRobotScript();
  });

  afterEach(() => links.splice(0).forEach((l) => l.close()));

  afterAll(() => {
    robot?.proc.kill();
  });

  async function connect(url: string) {
    const link = new RobotLink(url);
    links.push(link);
    await waitFor(() => link.isOpen);
    return link;
  }

  it('the address the phone app picks reaches the mock robot', async () => {
    // What Expo Go reports when the phone loads the app from this computer.
    const phoneUrl = defaultRobotUrl({ platform: 'ios', envUrl: 'mock', hostUri: `${lanIp}:8081`, port: robot.port });
    expect(phoneUrl).toBe(`ws://${lanIp}:${robot.port}`);

    const link = await connect(phoneUrl);
    expect(await link.checkStatus()).toBe('connected');
  });

  it('the phone can steer, drive and stop the robot over the network', async () => {
    const link = await connect(`ws://${lanIp}:${robot.port}`);
    link.sendCommand(-20, 'forward');
    await waitFor(() => robot.output().includes('drive -> forward'));
    expect(robot.output()).toContain('steering -> -20°');
    link.sendCommand(-20, 'stop');
    await waitFor(() => /drive -> stop\n/.test(robot.output()));
  });

  it('prints the address to use on a phone when it starts', () => {
    expect(robot.output()).toContain(`Phones on the same Wi-Fi: ws://${lanIp}:${robot.port}`);
  });

  it('control check: a robot listening only on localhost is NOT reachable this way', async () => {
    // Proves this test would catch a robot that only accepts connections from its own computer.
    const localOnly = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((r) => localOnly.once('listening', r));
    const { port } = localOnly.address() as AddressInfo;
    try {
      await connect(`ws://127.0.0.1:${port}`); // reachable from this computer
      const viaNetwork = new RobotLink(`ws://${lanIp}:${port}`);
      links.push(viaNetwork);
      await sleep(300);
      expect(viaNetwork.isOpen).toBe(false);
    } finally {
      links.splice(0).forEach((l) => l.close());
      for (const c of localOnly.clients) c.terminate();
      await new Promise((r) => localOnly.close(r));
    }
  });
});
