// The HTTP client the app uses to talk to the robot.

import { ENDPOINTS, MAX_STEERING_ANGLE, REQUEST_TIMEOUT_MS } from '../../src/api/config';
import { clampAngle, getStatus, sendDrive, setSteering } from '../../src/api/robotApi';
import { installFakeFetch, jsonResponse } from '../helpers/fakeFetch';

const ROBOT = 'http://robot.local:8000';

describe('clampAngle', () => {
  it('keeps angles inside the ±45° range unchanged', () => {
    expect(clampAngle(0)).toBe(0);
    expect(clampAngle(-30)).toBe(-30);
    expect(clampAngle(MAX_STEERING_ANGLE)).toBe(45);
  });

  it('caps angles beyond 45° in either direction', () => {
    expect(clampAngle(90)).toBe(45);
    expect(clampAngle(-200)).toBe(-45);
  });

  it('rounds to whole degrees', () => {
    expect(clampAngle(12.4)).toBe(12);
    expect(clampAngle(-12.6)).toBe(-13);
  });
});

describe('endpoints', () => {
  it('match the documented robot API', () => {
    expect(ENDPOINTS).toEqual({ status: '/status', steering: '/steering', drive: '/drive' });
  });
});

describe('getStatus', () => {
  it('sends GET /status with no body and returns the robot state', async () => {
    const fake = installFakeFetch(() => jsonResponse({ ok: true, steeringAngle: 10, driving: 'forward' }));
    const result = await getStatus(ROBOT);

    expect(fake.requests[0]).toMatchObject({ url: `${ROBOT}/status`, method: 'GET', body: undefined });
    expect(result).toEqual({ ok: true, data: { ok: true, steeringAngle: 10, driving: 'forward' } });
  });

  it('handles a robot address that ends with a slash', async () => {
    const fake = installFakeFetch();
    await getStatus(`${ROBOT}/`);
    expect(fake.requests[0].url).toBe(`${ROBOT}/status`);
  });

  it('treats an empty response body as success', async () => {
    installFakeFetch(() => jsonResponse(undefined));
    expect(await getStatus(ROBOT)).toEqual({ ok: true, data: {} });
  });
});

describe('setSteering', () => {
  it('POSTs the angle as JSON to /steering', async () => {
    const fake = installFakeFetch();
    const result = await setSteering(ROBOT, -20);

    expect(result.ok).toBe(true);
    expect(fake.requests[0]).toMatchObject({
      url: `${ROBOT}/steering`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { angle: -20 },
    });
  });

  it('never sends an angle outside ±45°', async () => {
    const fake = installFakeFetch();
    await setSteering(ROBOT, 75);
    await setSteering(ROBOT, -75);
    expect(fake.steeringAngles()).toEqual([45, -45]);
  });
});

describe('sendDrive', () => {
  it.each(['forward', 'backward', 'stop'] as const)('POSTs {"command": "%s"} to /drive', async (command) => {
    const fake = installFakeFetch();
    await sendDrive(ROBOT, command);
    expect(fake.requests[0]).toMatchObject({ url: `${ROBOT}/drive`, method: 'POST', body: { command } });
  });
});

describe('sequence numbers', () => {
  it('gives every steering and drive command a higher seq than the one before', async () => {
    const fake = installFakeFetch();
    await sendDrive(ROBOT, 'forward');
    await setSteering(ROBOT, 10);
    await sendDrive(ROBOT, 'stop');
    await setSteering(ROBOT, -10);

    const seqs = fake.requests.map((r) => r.body.seq);
    seqs.forEach((seq) => expect(typeof seq).toBe('number'));
    for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBeGreaterThan(seqs[i - 1]);
  });

  it('starts from the clock, so a restarted app still sends higher numbers', async () => {
    const fake = installFakeFetch();
    await sendDrive(ROBOT, 'stop');
    // Module was loaded during this test run, so its first seq is at least the load time.
    expect(fake.requests[0].body.seq).toBeGreaterThan(Date.parse('2020-01-01'));
  });
});

describe('failures never throw', () => {
  it('reports an HTTP error status', async () => {
    installFakeFetch(() => jsonResponse({ ok: false }, 500));
    expect(await sendDrive(ROBOT, 'forward')).toEqual({ ok: false, error: 'HTTP 500' });
  });

  it('reports an unreachable robot', async () => {
    const fake = installFakeFetch();
    fake.goOffline();
    const result = await setSteering(ROBOT, 5);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/Network request failed/);
  });

  it('reports a malformed (non-JSON) reply', async () => {
    installFakeFetch(() => ({ ok: true, status: 200, text: async () => 'not json' }) as Response);
    expect((await getStatus(ROBOT)).ok).toBe(false);
  });

  describe('timeouts', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it(`gives up after ${REQUEST_TIMEOUT_MS} ms and reports "timed out"`, async () => {
      // A robot that never answers, but does honor the abort signal like real fetch.
      installFakeFetch(
        (_req, init) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
      );
      const pending = getStatus(ROBOT);
      await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
      let settled = false;
      pending.then(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBe(false);

      await jest.advanceTimersByTimeAsync(1);
      expect(await pending).toEqual({ ok: false, error: 'timed out' });
    });
  });
});
