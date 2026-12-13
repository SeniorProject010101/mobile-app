// The rosbridge client: connecting, advertising, publishing, service calls,
// error reports from rosbridge, and reconnecting after a drop.

import { RosbridgeClient } from '../../src/api/rosbridge';
import { FakeBridge, installFakeBridge } from '../helpers/fakeBridge';

const URL = 'ws://robot.local:9090';
const RECONNECT = 1000;
const CONNECT_TIMEOUT = 3000;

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
  const client = new RosbridgeClient(URL, handlers, RECONNECT, CONNECT_TIMEOUT);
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
    client.advertise('/cmd_vel', 'geometry_msgs/msg/TwistStamped');
    expect(bridge.sent).toEqual([]); // not open yet
    await tick();
    expect(bridge.sent).toEqual([
      { url: URL, socket: 0, op: 'advertise', topic: '/cmd_vel', type: 'geometry_msgs/msg/TwistStamped' },
    ]);
  });

  it('is sent straight away when already connected', async () => {
    const { client } = connect();
    await tick();
    client.advertise('/a', 'std_msgs/msg/String');
    expect(bridge.sent).toEqual([{ url: URL, socket: 0, op: 'advertise', topic: '/a', type: 'std_msgs/msg/String' }]);
  });

  it('is repeated on every reconnect, before anything is published', async () => {
    const { client } = connect();
    client.advertise('/cmd_vel', 'geometry_msgs/msg/TwistStamped');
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
    expect(client.publish('/cmd_vel', { speed: 0.5 })).toBe(true);
    expect(bridge.sent.at(-1)).toEqual({ url: URL, socket: 0, op: 'publish', topic: '/cmd_vel', msg: { speed: 0.5 } });
  });

  it('sends nothing and returns false while disconnected', () => {
    const { client } = connect();
    expect(client.publish('/cmd_vel', { speed: 0.5 })).toBe(false);
    expect(bridge.sent).toEqual([]);
  });
});

describe('callService', () => {
  it('sends {"op": "call_service", id, service, args} and returns the reply values', async () => {
    const { client } = connect();
    await tick();
    const result = client.callService('/rosapi/subscribers', { topic: '/cmd_vel' }, 1000);
    expect(bridge.sent.at(-1)).toMatchObject({
      op: 'call_service',
      service: '/rosapi/subscribers',
      args: { topic: '/cmd_vel' },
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

describe('dead ends', () => {
  it(`gives up on an attempt that gets no answer after ${CONNECT_TIMEOUT} ms, then retries`, async () => {
    bridge.unreachable = true;
    const { client, onClose } = connect();
    await tick(CONNECT_TIMEOUT - 1);
    expect(onClose).not.toHaveBeenCalled(); // still trying
    await tick(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(bridge.sockets[0].readyState).toBe(3); // the hanging attempt is closed

    bridge.unreachable = false;
    await retry();
    expect(bridge.sockets).toHaveLength(2);
    expect(client.isOpen).toBe(true);
  });

  it('keeps retrying while the address stays unreachable', async () => {
    bridge.unreachable = true;
    const { onClose } = connect();
    for (let i = 0; i < 3; i++) await tick(CONNECT_TIMEOUT + RECONNECT);
    expect(bridge.sockets.length).toBeGreaterThanOrEqual(3);
    expect(onClose.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it('does not time out a connection that opened', async () => {
    const { client, onClose } = connect();
    await tick();
    await tick(CONNECT_TIMEOUT * 3);
    expect(client.isOpen).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('reconnect() drops a silent connection and opens a fresh one straight away', async () => {
    const { client, onClose, onOpen } = connect();
    client.advertise('/cmd_vel', 'geometry_msgs/msg/TwistStamped');
    await tick();
    const dead = bridge.socket();

    client.reconnect();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dead.readyState).toBe(3);
    expect(bridge.sockets).toHaveLength(2); // no waiting for the retry delay
    expect(client.publish('/cmd_vel', { speed: 0.5 })).toBe(false); // nothing queued meanwhile

    await tick();
    expect(client.isOpen).toBe(true);
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(bridge.sent.filter((m) => m.op === 'advertise').map((m) => m.socket)).toEqual([0, 1]);
  });

  it('nothing more goes out on the dropped connection', async () => {
    const { client } = connect();
    await tick();
    client.reconnect();
    await tick();
    client.publish('/cmd_vel', { speed: 0.5 });
    expect(bridge.sent.filter((m) => m.socket === 0)).toEqual([]);
    expect(bridge.sent.filter((m) => m.socket === 1)).toHaveLength(1);
  });

  it('reconnect() fails any service call still waiting on the old connection', async () => {
    const { client } = connect();
    await tick();
    bridge.silent = true;
    const call = client.callService('/x', {}, 10_000);
    client.reconnect();
    expect(await call).toEqual({ ok: false, error: 'connection closed', answered: false });
  });

  it('reconnect() after close() does nothing', async () => {
    const { client } = connect();
    await tick();
    client.close();
    client.reconnect();
    await tick(RECONNECT * 3);
    expect(bridge.sockets).toHaveLength(1);
  });
});

describe('subscribe', () => {
  const TOPIC = '/camera/image_raw/compressed';
  const TYPE = 'sensor_msgs/msg/CompressedImage';
  // bridge.socket() skips subscribing (camera) connections, so use the newest socket of any kind.
  const latest = () => bridge.sockets.at(-1)!;

  it('sends {"op": "subscribe"} with the type, throttle and queue length once open', async () => {
    const { client } = connect();
    client.subscribe(TOPIC, TYPE, jest.fn(), { throttleRate: 66, queueLength: 1 });
    expect(bridge.sent).toEqual([]); // not open yet
    await tick();
    expect(bridge.sent).toEqual([
      expect.objectContaining({ op: 'subscribe', topic: TOPIC, type: TYPE, throttle_rate: 66, queue_length: 1 }),
    ]);
  });

  it('leaves throttle and queue length out when not given (rosbridge defaults)', async () => {
    const { client } = connect();
    await tick();
    client.subscribe(TOPIC, TYPE, jest.fn());
    const sub = bridge.sent.at(-1)!;
    expect(sub).toMatchObject({ op: 'subscribe', topic: TOPIC, type: TYPE });
    expect(sub).not.toHaveProperty('throttle_rate');
    expect(sub).not.toHaveProperty('queue_length');
  });

  it('passes each message on the topic to the handler, and ignores other topics', async () => {
    const { client } = connect();
    const handler = jest.fn();
    client.subscribe(TOPIC, TYPE, handler);
    await tick();
    latest().receive({ op: 'publish', topic: TOPIC, msg: { format: 'jpeg', data: 'AAAA' } });
    latest().receive({ op: 'publish', topic: '/other', msg: { data: 'BBBB' } });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ format: 'jpeg', data: 'AAAA' });
  });

  it('subscribes again after every reconnect', async () => {
    const { client } = connect();
    client.subscribe(TOPIC, TYPE, jest.fn());
    await tick();
    latest().drop();
    await retry();
    expect(bridge.sent.filter((m) => m.op === 'subscribe').map((m) => m.socket)).toEqual([0, 1]);
  });

  it('unsubscribe stops the messages and is not re-sent after a reconnect', async () => {
    const { client } = connect();
    const handler = jest.fn();
    client.subscribe(TOPIC, TYPE, handler);
    await tick();
    client.unsubscribe(TOPIC);
    expect(bridge.sent.at(-1)).toMatchObject({ op: 'unsubscribe', topic: TOPIC });
    latest().receive({ op: 'publish', topic: TOPIC, msg: {} });
    expect(handler).not.toHaveBeenCalled();

    latest().drop();
    await retry();
    expect(bridge.sent.filter((m) => m.op === 'subscribe')).toHaveLength(1);
  });

  it('unsubscribing from a topic it never subscribed to sends nothing', async () => {
    const { client } = connect();
    await tick();
    client.unsubscribe(TOPIC);
    expect(bridge.sent).toEqual([]);
  });
});
