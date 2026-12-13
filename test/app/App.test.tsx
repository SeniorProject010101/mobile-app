// The full controller screen, used the way a person would use it.
// The robot is a fake rosbridge, and every message the app sends is checked.

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import App from '../../App';
import { DRIVE_HEARTBEAT_MS, RECONNECT_MS, STEERING_STEP_DEG, STEERING_TICK_MS } from '../../src/api/config';
import { getDefaultRobotUrl } from '../../src/api/defaultRobotUrl';
import { FakeBridge, installFakeBridge } from '../helpers/fakeBridge';
import { fingers } from '../helpers/fingers';

const DEFAULT_ROBOT_URL = getDefaultRobotUrl();

let fake: FakeBridge;

beforeEach(() => {
  jest.useFakeTimers();
  fake = installFakeBridge();
});

afterEach(() => jest.useRealTimers());

const advance = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

async function renderApp() {
  await render(<App />);
  await advance(10); // connect and check for the car driver
  return fingers();
}

const gauge = () => screen.getByRole('progressbar', { name: 'Steering' });
const urlInput = () => screen.getByPlaceholderText('ws://robot-ip:9090');
const frontWheelsAt = (deg: number) =>
  screen.getAllByTestId('front-wheel').forEach((w) => expect(w).toHaveStyle({ transform: [{ rotate: `${deg}deg` }] }));

describe('layout', () => {
  it('shows every control', async () => {
    await renderApp();
    expect(screen.getByText('Robot Car Controller')).toBeOnTheScreen();
    expect(urlInput()).toHaveDisplayValue(DEFAULT_ROBOT_URL);
    expect(gauge()).toBeOnTheScreen();
    expect(screen.getByTestId('dpad')).toBeOnTheScreen();
    for (const name of ['Forward', 'Backward', 'Steer left', 'Steer right', 'Center steering']) {
      expect(screen.getByRole('button', { name })).toBeOnTheScreen();
    }
    expect(screen.getAllByTestId('front-wheel')).toHaveLength(2);
  });

  it('no longer has the old drive toggle or a draggable slider', async () => {
    await renderApp();
    expect(screen.queryByRole('switch')).not.toBeOnTheScreen();
    expect(screen.queryByRole('adjustable')).not.toBeOnTheScreen();
  });

  it('starts straight and stopped, and sends no commands on its own', async () => {
    await renderApp();
    expect(screen.getByText(/^Straight\s*$/)).toBeOnTheScreen();
    expect(screen.getByText('STOPPED')).toBeOnTheScreen();
    await advance(5000);
    expect(fake.driveCommands()).toEqual([]);
    expect(fake.steeringAngles()).toEqual([]);
  });
});

describe('connection light', () => {
  it('says "Connected" when the robot answers', async () => {
    await renderApp();
    expect(screen.getByText('Connected')).toBeOnTheScreen();
  });

  it('warns when rosbridge is up but the car driver is not running', async () => {
    fake.driverRunning = false;
    await renderApp();
    expect(screen.getByText('Connected to rosbridge, but the car driver is not running')).toBeOnTheScreen();
  });

  it('says "Not connected" when it does not, and the controls still work', async () => {
    fake.goOffline();
    const finger = await renderApp();
    expect(screen.getByText('Not connected')).toBeOnTheScreen();

    await finger.press(1, 'up');
    expect(screen.getByText('DRIVING FORWARD')).toBeOnTheScreen();
    await finger.lift(1);
  });
});

describe('robot address', () => {
  it('starts with a rosbridge (ws://) address', async () => {
    await renderApp();
    expect(DEFAULT_ROBOT_URL).toMatch(/^ws:\/\/.+:9090$/);
    expect(fake.socket().url).toBe(DEFAULT_ROBOT_URL);
  });

  it('sends commands to a new address after it is entered', async () => {
    const finger = await renderApp();
    await fireEvent.changeText(urlInput(), 'ws://192.168.1.50:9090');
    await fireEvent(urlInput(), 'submitEditing');
    await advance(10);
    expect(fake.socket().url).toBe('ws://192.168.1.50:9090');
    expect(fake.statusChecks().at(-1)!.url).toBe('ws://192.168.1.50:9090');

    await finger.press(1, 'up');
    expect(fake.sent.at(-1)).toMatchObject({ url: 'ws://192.168.1.50:9090', op: 'publish', topic: '/cmd_vel' });
    await finger.lift(1);
  });

  it('tidies a bare IP address into a rosbridge address', async () => {
    await renderApp();
    await fireEvent.changeText(urlInput(), '192.168.1.50');
    await fireEvent(urlInput(), 'submitEditing');
    await advance(10);
    expect(urlInput()).toHaveDisplayValue('ws://192.168.1.50:9090');
    expect(fake.socket().url).toBe('ws://192.168.1.50:9090');
  });

  it('also applies the address when the box loses focus', async () => {
    await renderApp();
    await fireEvent.changeText(urlInput(), 'ws://10.0.0.2:9090');
    await fireEvent(urlInput(), 'blur');
    await advance(10);
    expect(fake.socket().url).toBe('ws://10.0.0.2:9090');
  });

  it('falls back to the default address if the box is cleared', async () => {
    await renderApp();
    await fireEvent.changeText(urlInput(), 'ws://10.0.0.2:9090');
    await fireEvent(urlInput(), 'submitEditing');
    await fireEvent.changeText(urlInput(), '   ');
    await fireEvent(urlInput(), 'submitEditing');
    await advance(10);
    expect(fake.socket().url).toBe(DEFAULT_ROBOT_URL);
  });
});

describe('steering calibration', () => {
  const save = () => screen.getByRole('button', { name: 'Set as Center' });

  it('saves a stopped adjustment and rebases only after the Pi acknowledges it', async () => {
    const finger = await renderApp();
    await finger.press(1, 'up');
    expect(save()).toBeDisabled();
    await finger.lift(1);
    await fireEvent.press(screen.getByLabelText('Adjust right one degree'));
    await advance(300);
    fake.silent = true;
    await fireEvent.press(save());
    const call = fake.sent.at(-1)!;
    expect(call).toMatchObject({ op: 'call_service', service: '/driver/set_center', args: {} });
    expect(gauge()).toHaveAccessibilityValue({ now: 1 });
    expect(screen.getByText('Saving…')).toBeOnTheScreen();
    const count = fake.commands().length;
    await act(async () => fake.socket().receive({
      op: 'service_response', id: call.id, result: true,
      values: { success: true, message: 'Center saved on Pi' },
    }));
    expect(gauge()).toHaveAccessibilityValue({ now: 0 });
    expect(screen.getByText('Center saved on Pi')).toBeOnTheScreen();
    expect(fake.commands()).toHaveLength(count);
  });

  it('keeps the angle when the service is unavailable', async () => {
    await renderApp();
    await fireEvent.press(screen.getByLabelText('Adjust left one degree'));
    await advance(300);
    await fireEvent.press(save());
    await advance(10);
    expect(gauge()).toHaveAccessibilityValue({ now: -1 });
    expect(screen.getByText(/Center unconfirmed/)).toBeOnTheScreen();
  });
});

describe('steering', () => {
  it('holding ◀ turns the wheels left at a steady rate; the slider, diagram and robot follow', async () => {
    const finger = await renderApp();
    await finger.press(1, 'left');
    await advance(STEERING_TICK_MS * 4);
    const expected = -STEERING_STEP_DEG * 5;
    await finger.lift(1);
    await advance(1000);

    expect(screen.getByText(`Left ${-expected}°`, { exact: false })).toBeOnTheScreen();
    expect(gauge()).toHaveAccessibilityValue({ now: expected });
    frontWheelsAt(expected);
    expect(fake.steeringAngles().at(-1)).toBe(expected);
  });

  it('holding ▶ turns right and stops at 45°', async () => {
    const finger = await renderApp();
    await finger.press(1, 'right');
    await advance(5000);
    await finger.lift(1);
    expect(screen.getByText('Right 45°', { exact: false })).toBeOnTheScreen();
    expect(Math.max(...fake.steeringAngles())).toBe(45);
  });

  it('holding Center eases the wheels back to straight, step by step', async () => {
    const finger = await renderApp();
    await finger.press(1, 'right');
    await advance(STEERING_TICK_MS * 9); // 30° right
    await finger.lift(1);
    await advance(1000);
    expect(screen.getByText('Right 30°', { exact: false })).toBeOnTheScreen();

    await finger.press(1, 'center');
    await advance(STEERING_TICK_MS);
    expect(screen.getByText('Right 24°', { exact: false })).toBeOnTheScreen(); // not straight yet
    await advance(1000);
    await finger.lift(1);
    expect(screen.getByText(/^Straight\s*$/)).toBeOnTheScreen();
    expect(fake.steeringAngles().at(-1)).toBe(0);
  });
});

describe('driving', () => {
  it('holding ▲ drives forward and releasing stops', async () => {
    const finger = await renderApp();
    await finger.press(1, 'up');
    expect(screen.getByText('DRIVING FORWARD')).toBeOnTheScreen();
    await advance(DRIVE_HEARTBEAT_MS * 3);
    expect(fake.driveCommands()).toEqual(Array(4).fill('forward'));

    await finger.lift(1);
    await advance(1000);
    expect(screen.getByText('STOPPED')).toBeOnTheScreen();
    expect(fake.driveCommands().at(-1)).toBe('stop');
    expect(fake.driveCommands().filter((c) => c === 'stop')).toHaveLength(1);
  });

  it('holding ▼ drives backward and lights the rear wheels orange', async () => {
    const finger = await renderApp();
    await finger.press(1, 'down');
    expect(screen.getByText('REVERSING')).toBeOnTheScreen();
    screen.getAllByTestId('rear-wheel').forEach((w) => expect(w).toHaveStyle({ backgroundColor: '#ea580c' }));
    await advance(DRIVE_HEARTBEAT_MS * 2);
    expect(fake.driveCommands()).toEqual(Array(3).fill('backward'));

    await finger.lift(1);
    expect(fake.driveCommands().at(-1)).toBe('stop');
  });

  it('lights the rear wheels green while driving forward', async () => {
    const finger = await renderApp();
    await finger.press(1, 'up');
    screen.getAllByTestId('rear-wheel').forEach((w) => expect(w).toHaveStyle({ backgroundColor: '#16a34a' }));
    await finger.lift(1);
  });
});

describe('two fingers: steer while driving', () => {
  it('holds ▲ with one finger and steers both ways with the other, without the car stopping', async () => {
    const finger = await renderApp();
    await finger.press(1, 'up');
    await advance(DRIVE_HEARTBEAT_MS);

    await finger.press(2, 'left');
    await advance(STEERING_TICK_MS * 4);
    await finger.lift(2);
    await advance(DRIVE_HEARTBEAT_MS);
    expect(screen.getByText('Left', { exact: false })).toBeOnTheScreen();
    const leftMost = Math.min(...fake.steeringAngles());
    expect(leftMost).toBeLessThan(0);

    await finger.press(2, 'right');
    await advance(STEERING_TICK_MS * 10);
    await finger.lift(2);
    await advance(DRIVE_HEARTBEAT_MS);
    expect(screen.getByText('Right', { exact: false })).toBeOnTheScreen();
    expect(fake.steeringAngles().at(-1)).toBeGreaterThan(0);

    expect(screen.getByText('DRIVING FORWARD')).toBeOnTheScreen();
    expect(fake.driveCommands()).not.toContain('stop');

    await finger.lift(1);
    expect(fake.driveCommands().at(-1)).toBe('stop');
  });

  it('reverses and steers at the same time', async () => {
    const finger = await renderApp();
    await finger.press(1, 'right');
    await finger.press(2, 'down');
    await advance(STEERING_TICK_MS * 4);
    expect(screen.getByText('REVERSING')).toBeOnTheScreen();
    expect(screen.getByText('Right', { exact: false })).toBeOnTheScreen();
    await finger.lift(1);
    await finger.lift(2);
    expect(fake.driveCommands().at(-1)).toBe('stop');
  });
});

describe('scrolling', () => {
  it('locks page scrolling while any arrow is held, so the page cannot steal the touch', async () => {
    const finger = await renderApp();
    expect(screen.root).toHaveProp('scrollEnabled', true);
    await finger.press(1, 'left');
    expect(screen.root).toHaveProp('scrollEnabled', false);
    await finger.lift(1);
    expect(screen.root).toHaveProp('scrollEnabled', true);
  });
});

describe('errors', () => {
  it('shows errors that rosbridge reports', async () => {
    await renderApp();
    await act(async () =>
      fake.socket().receive({ op: 'status', level: 'error', msg: 'Unable to load the manifest for package ackermann_msgs' }),
    );
    expect(screen.getByText('Robot error: Unable to load the manifest for package ackermann_msgs')).toBeOnTheScreen();
  });

  it('shows "not connected" when a button is pressed with no connection, and clears it on reconnect', async () => {
    fake.goOffline();
    const finger = await renderApp();
    await finger.press(1, 'up');
    await finger.lift(1);
    expect(screen.getByText('Robot error: not connected')).toBeOnTheScreen();

    fake.goOnline();
    await advance(RECONNECT_MS + 10);
    expect(screen.getByText('Connected')).toBeOnTheScreen();
    expect(screen.queryByText(/Robot error/)).not.toBeOnTheScreen();
  });
});

describe('ROS camera', () => {
  beforeEach(() => { process.env.EXPO_PUBLIC_CAMERA_TOPIC = '/camera/image_raw/compressed'; });
  afterEach(() => { delete process.env.EXPO_PUBLIC_CAMERA_TOPIC; });
  const sendFrame = (data: string) => act(async () => void fake.sendFrame({ format: 'jpeg', data }));
  const decodeFrame = (data: string) =>
    act(async () => {
      const image = screen.getAllByTestId(/^camera-frame-/).find((i) => i.props.source.uri.endsWith(data))!;
      fireEvent(image, 'load', { nativeEvent: { source: { width: 640, height: 480 } } });
    });

  it('shows the live camera panel above the controls', async () => {
    await renderApp();
    expect(screen.getByTestId('camera-view')).toBeOnTheScreen();
    expect(screen.getByText(/^Waiting for video on /)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Turn video off' })).toBeOnTheScreen();
  });

  it('watches the camera on its own connection to the same robot address', async () => {
    await renderApp();
    expect(fake.driveSockets()).toHaveLength(1);
    expect(fake.cameraSockets()).toHaveLength(1);
    expect(fake.cameraSocket()!.url).toBe(DEFAULT_ROBOT_URL);
    expect(fake.cameraSocket()).not.toBe(fake.socket());
  });

  it('drive commands never go out on the camera connection, even while video is streaming', async () => {
    const finger = await renderApp();
    await finger.press(1, 'up');
    for (let i = 0; i < 5; i++) {
      await sendFrame(`frame${i}`);
      await advance(DRIVE_HEARTBEAT_MS);
    }
    await finger.lift(1);
    const camera = fake.sockets.indexOf(fake.cameraSocket()!);
    expect(fake.sent.filter((m) => m.socket === camera && m.op === 'publish')).toEqual([]);
    expect(fake.driveCommands()).toEqual([...Array(6).fill('forward'), 'stop']);
  });

  it('shows what the car sees while driving', async () => {
    const finger = await renderApp();
    await finger.press(1, 'up');
    await sendFrame('road');
    await decodeFrame('road');
    expect(screen.getByLabelText('Live camera view')).toHaveProp('source', { uri: 'data:image/jpeg;base64,road' });
    expect(screen.getByText(/^LIVE/)).toBeOnTheScreen();
    expect(screen.getByText('DRIVING FORWARD')).toBeOnTheScreen();
    await finger.lift(1);
  });

  it('moves the video to a new robot address along with the controls', async () => {
    await renderApp();
    await fireEvent.changeText(urlInput(), '192.168.1.50');
    await fireEvent(urlInput(), 'submitEditing');
    await advance(10);
    expect(fake.socket().url).toBe('ws://192.168.1.50:9090');
    expect(fake.cameraSocket()!.url).toBe('ws://192.168.1.50:9090');
    expect(fake.cameraSockets()[0].readyState).toBe(3); // the old one is closed
  });

  it('turning video off leaves the controls connected and working', async () => {
    const finger = await renderApp();
    await fireEvent.press(screen.getByRole('button', { name: 'Turn video off' }));
    await advance(10);
    expect(fake.cameraSocket()!.readyState).toBe(3);
    expect(screen.getByText('Connected')).toBeOnTheScreen();

    await finger.press(1, 'up');
    await advance(DRIVE_HEARTBEAT_MS);
    await finger.lift(1);
    expect(fake.driveCommands()).toEqual(['forward', 'forward', 'stop']);
  });

  it('a camera problem does not show up as a robot error or affect the connection light', async () => {
    fake.cameraRunning = false;
    await renderApp();
    await act(async () => fake.cameraSocket()!.receive({ op: 'status', level: 'error', msg: 'camera trouble' }));
    expect(screen.getByText(/No camera is publishing/)).toBeOnTheScreen();
    expect(screen.getByText('Connected')).toBeOnTheScreen();
    expect(screen.queryByText(/Robot error/)).not.toBeOnTheScreen();
  });
});
