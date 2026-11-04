// The rosbridge client: connecting, advertising, publishing, service calls,
// error reports from rosbridge, and reconnecting after a drop.

import { RosbridgeClient } from '../../src/api/rosbridge';
import { FakeBridge, installFakeBridge } from '../helpers/fakeBridge';

const URL = 'ws://robot.local:9090';
const RECONNECT = 1000;

let bridge: FakeBridge;
let clients: RosbridgeClient[];

beforeEach(() => {
  jest.useFakeTimers();
  bridge = installFakeBridge();
  clients = [];
});

afterEach(() => {
  clients.forEach((c) => c.close());
  jest.useRealTimers();
});

const tick = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
// A reconnect attempt: the retry delay, plus 1 ms for the new socket to open or fail
// (fake timers run a 0 ms timeout set during a tick 1 ms later).
const retry = () => tick(RECONNECT + 1);

function connect(events = {}) {
  const handlers = { onOpen: jest.fn(), onClose: jest.fn(), onError: jest.fn(), ...events };
  const client = new RosbridgeClient(URL, handlers, RECONNECT);
  clients.push(client);
  return { client, ...handlers };
}

describe('connecting', () => {
  it('opens a WebSocket to the address and reports when it is open', async () => {
    const { client, onOpen } = connect();
    expect(bridge.socket().url).toBe(URL);
    expect(client.isOpen).toBe(false);
    await tick();
    expect(client.isOpen).toBe(true);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('reports a bad address instead of throwing', async () => {
    const onError = jest.fn();
    const onClose = jest.fn();
    const client = new RosbridgeClient('http://robot.local:9090', { onError, onClose }, RECONNECT);
    clients.push(client);
    expect(onError).toHaveBeenCalledWith(expect.stringMatching(/^invalid address http:\/\/robot.local:9090/));
    expect(onClose).toHaveBeenCalled();
    expect(client.isOpen).toBe(false);
  });
});

describe('advertise', () => {
  it('is sent as soon as the connection opens', async () => {
    const { client } = connect();
    client.advertise('/drive_cmd', 'ackermann_msgs/msg/AckermannDrive');
    expect(bridge.sent).toEqual([]); // not open yet
    await tick();
    expect(bridge.sent).toEqual([
      { url: URL, op: 'advertise', topic: '/drive_cmd', type: 'ackermann_msgs/msg/AckermannDrive' },
    ]);
  });

  it('is sent straight away when already connected', async () => {
    const { client } = connect();
    await tick();
    client.advertise('/a', 'std_msgs/msg/String');
    expect(bridge.sent).toEqual([{ url: URL, op: 'advertise', topic: '/a', type: 'std_msgs/msg/String' }]);
  });

  it('is repeated on every reconnect, before anything is published', async () => {
    const { client } = connect();
    client.advertise('/drive_cmd', 'ackermann_msgs/msg/AckermannDrive');
    await tick();
    bridge.socket().drop();
    await retry();
    expect(bridge.sockets).toHaveLength(2);
    expect(bridge.sent.filter((m) => m.op === 'advertise')).toHaveLength(2);
  });
});

describe('publish', () => {
  it('sends {"op": "publish", topic, msg}', async () => {
    const { client } = connect();
    await tick();
    expect(client.publish('/drive_cmd', { speed: 0.5 })).toBe(true);
    expect(bridge.sent.at(-1)).toEqual({ url: URL, op: 'publish', topic: '/drive_cmd', msg: { speed: 0.5 } });
  });

  it('sends nothing and returns false while disconnected', () => {
    const { client } = connect();
    expect(client.publish('/drive_cmd', { speed: 0.5 })).toBe(false);
    expect(bridge.sent).toEqual([]);
  });
});

describe('callService', () => {
  it('sends {"op": "call_service", id, service, args} and returns the reply values', async () => {
    const { client } = connect();
    await tick();
    const result = client.callService('/rosapi/subscribers', { topic: '/drive_cmd' }, 1000);
    expect(bridge.sent.at(-1)).toMatchObject({
      op: 'call_service',
      service: '/rosapi/subscribers',
      args: { topic: '/drive_cmd' },
      id: expect.any(String),
    });
    await tick();
    expect(await result).toEqual({ ok: true, data: { subscribers: ['/car_driver'] } });
  });

  it('matches replies to calls by id, even out of order', async () => {
    const { client } = connect();
    await tick();
    bridge.silent = true;
    const first = client.callService('/svc', {}, 1000);
    const second = client.callService('/svc', {}, 1000);
    const [a, b] = bridge.statusChecks();
    expect(a.id).not.toBe(b.id);
    bridge.socket().receive({ op: 'service_response', id: b.id, values: 'two', result: true });
    bridge.socket().receive({ op: 'service_response', id: a.id, values: 'one', result: true });
    expect(await first).toEqual({ ok: true, data: 'one' });
    expect(await second).toEqual({ ok: true, data: 'two' });
  });

  it('reports a failed service (result: false) as answered', async () => {
    const { client } = connect();
    await tick();
    const result = client.callService('/no/such/service', {}, 1000);
    await tick();
    expect(await result).toEqual({ ok: false, error: 'no such service', answered: true });
  });

  it('gives up after the timeout', async () => {
    const { client } = connect();
    await tick();
    bridge.silent = true;
    const result = client.callService('/rosapi/subscribers', {}, 1000);
    await tick(999);
    let settled = false;
    result.then(() => (settled = true));
    await tick(0);
    expect(settled).toBe(false);
    await tick(1);
    expect(await result).toEqual({ ok: false, error: 'timed out', answered: false });
  });

  it('fails right away while disconnected', async () => {
    const { client } = connect();
    expect(await client.callService('/x', {}, 1000)).toEqual({ ok: false, error: 'not connected', answered: false });
  });

  it('fails waiting calls when the connection drops', async () => {
    const { client } = connect();
    await tick();
    bridge.silent = true;
    const result = client.callService('/x', {}, 1000);
    bridge.socket().drop();
    expect(await result).toEqual({ ok: false, error: 'connection closed', answered: false });
  });
});

describe('errors from rosbridge', () => {
  it('passes {"op": "status", "level": "error"} messages to onError', async () => {
    const { onError } = connect();
    await tick();
    bridge.socket().receive({ op: 'status', level: 'error', msg: 'Unable to load the manifest for package ackermann_msgs' });
    expect(onError).toHaveBeenCalledWith('Unable to load the manifest for package ackermann_msgs');
  });

  it('ignores info/warning statuses, unknown ops and junk', async () => {
    const { onError } = connect();
    await tick();
    bridge.socket().receive({ op: 'status', level: 'info', msg: 'hello' });
    bridge.socket().receive({ op: 'publish', topic: '/other', msg: {} });
    bridge.socket().onmessage!({ data: 'not json' });
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('reconnecting', () => {
  it(`retries every ${RECONNECT} ms after the connection drops, until it works`, async () => {
    const { client, onClose, onOpen } = connect();
    await tick();
    bridge.goOffline();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(client.isOpen).toBe(false);

    await retry(); // attempt 2 fails
    await retry(); // attempt 3 fails
    expect(bridge.sockets).toHaveLength(3);
    expect(onClose).toHaveBeenCalledTimes(3);

    bridge.goOnline();
    await retry();
    expect(client.isOpen).toBe(true);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('close() stops for good: no reconnect, no close event', async () => {
    const { client, onClose } = connect();
    await tick();
    client.close();
    await tick(RECONNECT * 5);
    expect(bridge.sockets).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(client.isOpen).toBe(false);
  });

  it('close() while a retry is waiting cancels the retry', async () => {
    const { client } = connect();
    await tick();
    bridge.socket().drop();
    client.close();
    await tick(RECONNECT * 5);
    expect(bridge.sockets).toHaveLength(1);
  });
});
