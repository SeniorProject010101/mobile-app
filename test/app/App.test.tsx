// The full controller screen, used the way a person would use it.
// The robot is faked, and every request the app sends is checked.

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import App from '../../App';
import { DRIVE_HEARTBEAT_MS, STEERING_SEND_INTERVAL_MS } from '../../src/api/config';
import { getDefaultRobotUrl } from '../../src/api/defaultRobotUrl';

const DEFAULT_ROBOT_URL = getDefaultRobotUrl();
import { FakeFetch, installFakeFetch, jsonResponse } from '../helpers/fakeFetch';

let fake: FakeFetch;

beforeEach(() => {
  jest.useFakeTimers();
  fake = installFakeFetch();
});

afterEach(() => jest.useRealTimers());

const advance = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

async function renderApp() {
  await render(<App />);
  await advance(0);
}

const arrow = () => screen.getByRole('button', { name: 'Drive forward (hold)' });
const toggle = () => screen.getByRole('switch', { name: 'Drive forward toggle' });
const slider = () => screen.getByRole('adjustable', { name: 'Steering' });
const urlInput = () => screen.getByPlaceholderText('http://robot-ip:8000');
const steerStep = (actionName: 'increment' | 'decrement') =>
  fireEvent(slider(), 'accessibilityAction', { nativeEvent: { actionName } });

describe('layout', () => {
  it('shows every control', async () => {
    await renderApp();
    expect(screen.getByText('Robot Car Controller')).toBeOnTheScreen();
    expect(urlInput()).toHaveDisplayValue(DEFAULT_ROBOT_URL);
    expect(slider()).toBeOnTheScreen();
    expect(screen.getByText('Center')).toBeOnTheScreen();
    expect(arrow()).toBeOnTheScreen();
    expect(toggle()).not.toBeChecked();
    expect(screen.getAllByTestId('front-wheel')).toHaveLength(2);
  });

  it('starts straight and stopped, and sends no drive commands on its own', async () => {
    await renderApp();
    expect(screen.getByText('Straight', { exact: false })).toBeOnTheScreen();
    expect(screen.getByText('HOLD TO DRIVE')).toBeOnTheScreen();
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

  it('says "Not connected" when it does not, and the controls still work', async () => {
    fake.goOffline();
    await renderApp();
    expect(screen.getByText('Not connected')).toBeOnTheScreen();

    await fireEvent.press(toggle());
    expect(screen.getByText('■ STOP')).toBeOnTheScreen();
  });
});

describe('robot address', () => {
  it('sends commands to a new address after it is entered', async () => {
    await renderApp();
    await fireEvent.changeText(urlInput(), 'http://192.168.1.50:8000');
    await fireEvent(urlInput(), 'submitEditing');
    await advance(0);
    expect(fake.statusChecks().at(-1)!.url).toBe('http://192.168.1.50:8000/status');

    await fireEvent(arrow(), 'pressIn');
    expect(fake.requests.at(-1)!.url).toBe('http://192.168.1.50:8000/drive');
    await fireEvent(arrow(), 'pressOut');
  });

  it('also applies the address when the box loses focus', async () => {
    await renderApp();
    await fireEvent.changeText(urlInput(), 'http://10.0.0.2:8000');
    await fireEvent(urlInput(), 'blur');
    await advance(0);
    expect(fake.statusChecks().at(-1)!.url).toBe('http://10.0.0.2:8000/status');
  });

  it('falls back to the default address if the box is cleared', async () => {
    await renderApp();
    await fireEvent.changeText(urlInput(), 'http://10.0.0.2:8000');
    await fireEvent(urlInput(), 'submitEditing');
    await fireEvent.changeText(urlInput(), '   ');
    await fireEvent(urlInput(), 'submitEditing');
    await advance(0);
    expect(fake.statusChecks().at(-1)!.url).toBe(`${DEFAULT_ROBOT_URL}/status`);
  });
});

describe('steering', () => {
  it('turning the slider updates the readout, the wheel diagram and the robot', async () => {
    await renderApp();
    await steerStep('decrement');
    expect(screen.getByText('Left 5°', { exact: false })).toBeOnTheScreen();
    screen.getAllByTestId('front-wheel').forEach((w) => expect(w).toHaveStyle({ transform: [{ rotate: '-5deg' }] }));
    expect(fake.steeringAngles()).toEqual([-5]);
  });

  it('Center returns the wheels to straight', async () => {
    await renderApp();
    await steerStep('increment');
    await advance(STEERING_SEND_INTERVAL_MS);
    await fireEvent.press(screen.getByText('Center'));
    expect(screen.getByText('Straight', { exact: false })).toBeOnTheScreen();
    expect(fake.steeringAngles()).toEqual([5, 0]);
  });

  it('cannot go past 45°', async () => {
    await renderApp();
    for (let i = 0; i < 12; i++) {
      await steerStep('increment');
      await advance(STEERING_SEND_INTERVAL_MS);
    }
    expect(screen.getByText('Right 45°', { exact: false })).toBeOnTheScreen();
    expect(Math.max(...fake.steeringAngles())).toBe(45);
  });
});

describe('hold to drive', () => {
  it('drives while the arrow is held and stops on release', async () => {
    await renderApp();
    await fireEvent(arrow(), 'pressIn');
    expect(screen.getByText('DRIVING')).toBeOnTheScreen();
    await advance(DRIVE_HEARTBEAT_MS * 3);
    expect(fake.driveCommands()).toEqual(['forward', 'forward', 'forward', 'forward']);

    await fireEvent(arrow(), 'pressOut');
    await advance(1000);
    expect(screen.getByText('HOLD TO DRIVE')).toBeOnTheScreen();
    expect(fake.driveCommands().at(-1)).toBe('stop');
    expect(fake.driveCommands().filter((c) => c === 'stop')).toHaveLength(1);
  });
});

describe('drive toggle', () => {
  it('drives hands-free while steering, then stops on the second tap', async () => {
    await renderApp();
    await fireEvent.press(toggle());
    expect(toggle()).toBeChecked();
    expect(screen.getByText('DRIVING')).toBeOnTheScreen();

    // Steer both ways while moving.
    await steerStep('decrement');
    await advance(STEERING_SEND_INTERVAL_MS);
    await steerStep('decrement');
    await advance(STEERING_SEND_INTERVAL_MS);
    await steerStep('increment');
    await advance(DRIVE_HEARTBEAT_MS * 5);

    expect(fake.steeringAngles()).toEqual([-5, -10, -5]);
    expect(fake.driveCommands()).not.toContain('stop');
    expect(fake.driveCommands().length).toBeGreaterThanOrEqual(5);

    await fireEvent.press(screen.getByText('■ STOP'));
    expect(toggle()).not.toBeChecked();
    expect(fake.driveCommands().at(-1)).toBe('stop');
  });

  it('releasing the arrow while the toggle is on keeps the car moving', async () => {
    await renderApp();
    await fireEvent.press(toggle());
    await fireEvent(arrow(), 'pressIn');
    await fireEvent(arrow(), 'pressOut');
    await advance(DRIVE_HEARTBEAT_MS * 2);
    expect(screen.getByText('DRIVING')).toBeOnTheScreen();
    expect(fake.driveCommands()).not.toContain('stop');
  });

  it('turns the rear wheels green on the diagram while driving', async () => {
    await renderApp();
    await fireEvent.press(toggle());
    screen.getAllByTestId('rear-wheel').forEach((w) => expect(w).toHaveStyle({ backgroundColor: '#16a34a' }));
  });
});

describe('scrolling', () => {
  it('locks page scrolling while driving so steering drags are not lost', async () => {
    await renderApp();
    expect(screen.root).toHaveProp('scrollEnabled', true);
    await fireEvent.press(toggle());
    expect(screen.root).toHaveProp('scrollEnabled', false);
    await fireEvent.press(toggle());
    expect(screen.root).toHaveProp('scrollEnabled', true);
  });
});

describe('errors', () => {
  it('shows the last failed request and hides it again once a request succeeds', async () => {
    await renderApp();
    fake.respondWith(() => jsonResponse({ ok: false }, 500));
    await steerStep('increment');
    await advance(0);
    expect(screen.getByText('Last request failed: HTTP 500')).toBeOnTheScreen();

    fake.respondWith(() => jsonResponse({ ok: true }));
    await advance(STEERING_SEND_INTERVAL_MS);
    await steerStep('increment');
    await advance(0);
    expect(screen.queryByText(/Last request failed/)).not.toBeOnTheScreen();
  });
});
