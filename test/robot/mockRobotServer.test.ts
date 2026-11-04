// The mock robot: a mock rosbridge plus a simulated car driver node.
// These tests also describe how the real robot (rosbridge + driver node on the Pi)
// must behave. Messages are raw rosbridge JSON, exactly what goes over the wire.

import { rawClient, roundTrip, sleep, useMockRobot, WATCHDOG_MS } from './helpers';

const mock = useMockRobot();
const DEG = Math.PI / 180;

/** A client that has advertised the drive topic. */
async function driver() {
  const c = await rawClient(mock.url);
  c.advertise();
  return c;
}

const publish = (c: Awaited<ReturnType<typeof rawClient>>, msg: object) =>
  c.send({ op: 'publish', topic: '/drive_cmd', msg });

const errorReply = (m: any) => m.op === 'status' && m.level === 'error';

describe('connecting', () => {
  it('starts straight and stopped', () => {
    expect(mock.robot.state).toEqual({ steeringAngle: 0, speed: 0, driving: 'stop' });
  });

  it('answers a plain web request with a hint to use ws://', async () => {
    const res = await fetch(mock.url.replace('ws://', 'http://'));
    expect(res.status).toBe(426);
    expect(await res.text()).toMatch(/Connect with a WebSocket/);
  });
});

describe('advertise', () => {
  it(`accepts ackermann_msgs/msg/AckermannDrive on /drive_cmd`, async () => {
    const c = await driver();
    await roundTrip(c);
    expect(c.received.filter(errorReply)).toEqual([]);
    expect(mock.log).toContain('advertised /drive_cmd [ackermann_msgs/msg/AckermannDrive]');
  });

  it('rejects the wrong message type', async () => {
    const c = await rawClient(mock.url);
    c.send({ op: 'advertise', topic: '/drive_cmd', type: 'geometry_msgs/msg/Twist' });
    expect((await c.next(errorReply)).msg).toMatch(/has type ackermann_msgs\/msg\/AckermannDrive, not geometry_msgs\/msg\/Twist/);
  });

  it('rejects topics it does not know', async () => {
    const c = await rawClient(mock.url);
    c.send({ op: 'advertise', topic: '/cmd_vel', type: 'geometry_msgs/msg/Twist' });
    expect((await c.next(errorReply)).msg).toMatch(/only knows \/drive_cmd/);
  });
});

describe('publish (the simulated car driver node)', () => {
  it('converts ROS units back: positive radians = left = negative degrees in the app', async () => {
    const c = await driver();
    publish(c, { steering_angle: 20 * DEG, speed: 0 });
    await roundTrip(c);
    expect(mock.robot.state.steeringAngle).toBe(-20);
    publish(c, { steering_angle: -30 * DEG, speed: 0 });
    await roundTrip(c);
    expect(mock.robot.state.steeringAngle).toBe(30);
  });

  it.each([
    [0.5, 'forward'],
    [-0.5, 'backward'],
    [0, 'stop'],
  ] as const)('speed %p drives %s', async (speed, driving) => {
    const c = await driver();
    publish(c, { steering_angle: 0, speed });
    await roundTrip(c);
    expect(mock.robot.state).toMatchObject({ speed, driving });
  });

  it('caps the steering at 45°', async () => {
    const c = await driver();
    publish(c, { steering_angle: 90 * DEG, speed: 0 });
    await roundTrip(c);
    expect(mock.robot.state.steeringAngle).toBe(-45);
  });

  it('treats missing fields as 0, like rosbridge does', async () => {
    const c = await driver();
    publish(c, { steering_angle: 10 * DEG, speed: 0.5 });
    publish(c, {});
    await roundTrip(c);
    expect(mock.robot.state).toEqual({ steeringAngle: 0, speed: 0, driving: 'stop' });
  });

  it('logs each change', async () => {
    const c = await driver();
    publish(c, { steering_angle: 10 * DEG, speed: 0.5 });
    await roundTrip(c);
    expect(mock.log).toEqual(expect.arrayContaining(['steering -> -10°', 'drive -> forward (0.5 m/s)']));
  });

  it('refuses to publish before advertising (each client must advertise for itself)', async () => {
    const other = await driver();
    await roundTrip(other);
    const c = await rawClient(mock.url);
    publish(c, { speed: 0.5 });
    expect((await c.next(errorReply)).msg).toMatch(/advertise \/drive_cmd before publishing/);
    expect(mock.robot.state.driving).toBe('stop');
  });

  it.each([
    [{ op: 'publish', topic: '/drive_cmd', msg: 'fast' }, /msg must be a JSON object/],
    [{ op: 'publish', topic: '/drive_cmd', msg: { speed: 'fast' } }, /speed must be a number/],
    [{ op: 'publish', topic: '/drive_cmd', msg: { steering_angle: null } }, /steering_angle must be a number/],
  ])('rejects a bad message %p', async (message, error) => {
    const c = await driver();
    c.send(message);
    expect((await c.next(errorReply)).msg).toMatch(error);
    expect(mock.robot.state).toEqual({ steeringAngle: 0, speed: 0, driving: 'stop' });
  });
});

describe('watchdog', () => {
  it.each([0.5, -0.5])('stops the motor by itself if speed %p is not repeated in time', async (speed) => {
    const c = await driver();
    publish(c, { steering_angle: 15 * DEG, speed });
    await sleep(WATCHDOG_MS + 100);
    expect(mock.robot.state).toEqual({ steeringAngle: -15, speed: 0, driving: 'stop' }); // steering stays
    expect(mock.log).toContain('drive -> stop (watchdog: no message)');
  });

  it('keeps driving while messages keep arriving', async () => {
    const c = await driver();
    for (let i = 0; i < 6; i++) {
      publish(c, { speed: 0.5 });
      await sleep(WATCHDOG_MS / 3);
    }
    expect(mock.robot.state.driving).toBe('forward');
  });

  it('a stop cancels the watchdog cleanly', async () => {
    const c = await driver();
    publish(c, { speed: 0.5 });
    publish(c, { speed: 0 });
    await sleep(WATCHDOG_MS + 100);
    expect(mock.log.filter((l) => l.includes('watchdog'))).toEqual([]);
  });

  it('stops the car when the connection drops mid-drive', async () => {
    const c = await driver();
    publish(c, { speed: 0.5 });
    await roundTrip(c);
    mock.robot.disconnectAll();
    await sleep(WATCHDOG_MS + 100);
    expect(mock.robot.state.driving).toBe('stop');
  });
});

describe('call_service /rosapi/subscribers (is the car driver running?)', () => {
  const ask = async (topic: string) => {
    const c = await rawClient(mock.url);
    c.send({ op: 'call_service', id: 'q1', service: '/rosapi/subscribers', args: { topic } });
    return c.next((m) => m.id === 'q1');
  };

  it('lists the car driver node for /drive_cmd', async () => {
    expect(await ask('/drive_cmd')).toEqual({
      op: 'service_response',
      id: 'q1',
      service: '/rosapi/subscribers',
      values: { subscribers: ['/car_driver'] },
      result: true,
    });
  });

  it('lists nobody for other topics', async () => {
    expect((await ask('/other')).values).toEqual({ subscribers: [] });
  });

  it('lists nobody when the driver node is not running, and the car ignores commands', async () => {
    mock.robot.driverRunning = false;
    expect((await ask('/drive_cmd')).values).toEqual({ subscribers: [] });
    const c = await driver();
    publish(c, { speed: 0.5 });
    await roundTrip(c);
    expect(mock.robot.state.driving).toBe('stop');
  });

  it('answers result: false (and an error status) for a service that does not exist', async () => {
    const c = await rawClient(mock.url);
    c.send({ op: 'call_service', id: 'q2', service: '/no/such', args: {} });
    expect(await c.next((m) => m.op === 'service_response')).toMatchObject({ id: 'q2', result: false });
    expect((await c.next(errorReply)).msg).toMatch(/\/no\/such does not exist/);
  });
});

describe('bad input', () => {
  it.each([
    ['not json', /not valid JSON/],
    [JSON.stringify([1, 2]), /without an op/],
    [JSON.stringify({ topic: '/drive_cmd' }), /without an op/],
    [JSON.stringify({ op: 'subscribe', topic: '/drive_cmd' }), /Unsupported op subscribe/],
  ])('answers %p with a status error', async (raw, error) => {
    const c = await rawClient(mock.url);
    c.send(raw);
    expect((await c.next(errorReply)).msg).toMatch(error);
  });
});
