// The mock robot server: it is the reference for how the real robot must
// behave, so these tests double as the robot's spec.

import { WATCHDOG_MS, sleep, useMockRobot } from './helpers';

const robot = useMockRobot();

const get = (path: string) => fetch(robot.url + path);
const post = (path: string, body: unknown) =>
  fetch(robot.url + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const status = async () => (await get('/status')).json();

describe('GET /status', () => {
  it('starts straight and stopped', async () => {
    const res = await get('/status');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, steeringAngle: 0, driving: 'stop' });
  });
});

describe('POST /steering', () => {
  it('sets the wheel angle and replies with the new state', async () => {
    const res = await post('/steering', { angle: -30 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, steeringAngle: -30, driving: 'stop' });
  });

  it('caps angles at ±45° and rounds to whole degrees', async () => {
    await post('/steering', { angle: 100 });
    expect((await status()).steeringAngle).toBe(45);
    await post('/steering', { angle: -100 });
    expect((await status()).steeringAngle).toBe(-45);
    await post('/steering', { angle: 12.7 });
    expect((await status()).steeringAngle).toBe(13);
  });

  it.each([[{}], [{ angle: 'left' }], [{ angle: null }], [{ angle: '' }], ['{not json'], ['[1,2]'], ['null']])(
    'rejects a bad body %p with 400',
    async (body) => {
      const res = await post('/steering', body);
      expect(res.status).toBe(400);
      expect((await status()).steeringAngle).toBe(0);
    },
  );
});

describe('POST /drive', () => {
  it('"forward" starts the rear wheels and "stop" halts them', async () => {
    await post('/drive', { command: 'forward' });
    expect((await status()).driving).toBe('forward');
    await post('/drive', { command: 'stop' });
    expect((await status()).driving).toBe('stop');
  });

  it('"backward" runs the rear wheels in reverse', async () => {
    await post('/drive', { command: 'backward' });
    expect((await status()).driving).toBe('backward');
    await post('/drive', { command: 'stop' });
    expect((await status()).driving).toBe('stop');
  });

  it('can switch straight from forward to backward', async () => {
    await post('/drive', { command: 'forward' });
    await post('/drive', { command: 'backward' });
    expect((await status()).driving).toBe('backward');
  });

  it.each([[{ command: 'reverse' }], [{}], ['nope'], ['null']])('rejects a bad command %p with 400', async (body) => {
    const res = await post('/drive', body);
    expect(res.status).toBe(400);
    expect((await status()).driving).toBe('stop');
  });
});

describe('watchdog', () => {
  it.each(['forward', 'backward'])('stops by itself if "%s" is not repeated in time', async (command) => {
    await post('/drive', { command });
    await sleep(WATCHDOG_MS + 100);
    expect((await status()).driving).toBe('stop');
    expect(robot.log).toContain('drive -> stop (watchdog: no heartbeat)');
  });

  it.each(['forward', 'backward'])('keeps driving while "%s" heartbeats keep arriving', async (command) => {
    for (let i = 0; i < 6; i++) {
      await post('/drive', { command });
      await sleep(WATCHDOG_MS / 3);
    }
    expect((await status()).driving).toBe(command);
  });

  it('a "stop" cancels the watchdog cleanly', async () => {
    await post('/drive', { command: 'forward' });
    await post('/drive', { command: 'stop' });
    await sleep(WATCHDOG_MS + 100);
    expect(robot.log.filter((l) => l.includes('watchdog'))).toEqual([]);
  });
});

describe('sequence numbers (out-of-order requests)', () => {
  it('ignores a late "forward" that arrives after a newer "stop"', async () => {
    await post('/drive', { command: 'forward', seq: 5 });
    await post('/drive', { command: 'stop', seq: 6 });
    await post('/drive', { command: 'forward', seq: 4 });
    expect((await status()).driving).toBe('stop');
    expect(robot.log).toContain('ignored stale drive command (seq 4)');
  });

  it('ignores a repeated seq', async () => {
    await post('/drive', { command: 'stop', seq: 10 });
    await post('/drive', { command: 'forward', seq: 10 });
    expect((await status()).driving).toBe('stop');
  });

  it('ignores an old steering angle that arrives late', async () => {
    await post('/steering', { angle: -10, seq: 1 });
    await post('/steering', { angle: 30, seq: 3 });
    await post('/steering', { angle: 20, seq: 2 });
    expect((await status()).steeringAngle).toBe(30);
  });

  it('tracks steering and drive separately', async () => {
    await post('/steering', { angle: 15, seq: 100 });
    await post('/drive', { command: 'forward', seq: 50 });
    expect((await status()).driving).toBe('forward');
  });

  it('accepts commands without a seq (for manual testing)', async () => {
    await post('/drive', { command: 'forward', seq: 9 });
    await post('/drive', { command: 'stop' });
    expect((await status()).driving).toBe('stop');
  });
});

describe('browser access (CORS)', () => {
  it('lets the web app call it from another origin', async () => {
    const res = await get('/status');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('answers the browser preflight check for JSON POSTs', async () => {
    const res = await fetch(robot.url + '/drive', { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-methods')).toContain('POST');
    expect(res.headers.get('access-control-allow-headers')).toContain('Content-Type');
  });
});

describe('unknown routes', () => {
  it('returns 404', async () => {
    expect((await get('/reverse')).status).toBe(404);
    expect((await post('/status', {})).status).toBe(404);
  });
});
