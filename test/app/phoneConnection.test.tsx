// The controller screen running on a phone in Expo Go: it must talk to the
// computer running the mock robot, not to "localhost" (the phone itself).

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { fetch } from 'expo/fetch';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import App from '../../App';
import { installFakeBridge } from '../helpers/fakeBridge';
import { fingers } from '../helpers/fingers';


jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

// Expo's real Constants object is read-only, so swap in an editable one.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: null, expoGoConfig: null } }));
const deviceInfo = Constants as unknown as { expoConfig: { hostUri?: string } | null; expoGoConfig: { debuggerHost?: string } | null };

const COMPUTER_IP = '192.168.1.20';
const LOCALHOST_WARNING = /On a phone, "localhost" means the phone itself/;

afterEach(() => {
  delete process.env.EXPO_PUBLIC_ROBOT_URL;
  jest.restoreAllMocks();
});

async function renderOn(platform: 'ios' | 'android' | 'web', hostUri?: string) {
  jest.replaceProperty(Platform, 'OS', platform);
  deviceInfo.expoConfig = { hostUri };
  const fake = installFakeBridge();
  await render(<App />);
  await settle();
  return fake;
}

/** Lets the fake connection open and answer the driver check. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));
const urlInput = () => screen.getByPlaceholderText('ws://robot-ip:9090');

describe.each(['ios', 'android'] as const)('in Expo Go on %s', (platform) => {
  beforeEach(() => {
    process.env.EXPO_PUBLIC_ROBOT_URL = 'mock';
  });

  it('uses the Pi for drive and camera by default', async () => {
    delete process.env.EXPO_PUBLIC_ROBOT_URL;
    const read = jest.fn().mockResolvedValueOnce({ done: false, value: Uint8Array.of(255, 216, 0, 255, 217) })
      .mockImplementation(() => new Promise(() => {}));
    const request = jest.mocked(fetch);
    request.mockClear();
    request.mockResolvedValue({ ok: true, body: { getReader: () => ({ read }) } } as unknown as Awaited<ReturnType<typeof fetch>>);
    const fake = await renderOn(platform, `${COMPUTER_IP}:8081`);
    expect(fake.driveSockets()[0].url).toBe('ws://10.28.21.111:9090');
    expect(fake.cameraSockets()).toHaveLength(0);
    expect(request.mock.calls[0][0]).toBe('http://10.28.21.111:8000/stream.mjpg');
    expect(screen.getByTestId('camera-frame-a').props.source.uri).toBe('data:image/jpeg;base64,/9gA/9k=');
    await fireEvent.press(screen.getByLabelText('Turn video off'));
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(fake.driveSockets()[0].readyState).toBe(1);
    await fireEvent.press(screen.getByLabelText('Turn video on'));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('reports HTTP errors without disconnecting drive', async () => {
    delete process.env.EXPO_PUBLIC_ROBOT_URL;
    jest.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 503 } as Awaited<ReturnType<typeof fetch>>);
    const fake = await renderOn(platform);
    expect(screen.getByText(/HTTP 503/)).toBeOnTheScreen();
    expect(fake.driveSockets()[0].readyState).toBe(1);
  });

  it("connects to the mock robot on the computer, not to the phone's own localhost", async () => {
    const fake = await renderOn(platform, `${COMPUTER_IP}:8081`);

    expect(urlInput()).toHaveDisplayValue(`ws://${COMPUTER_IP}:9090`);
    // One drive connection and one camera connection, both to the computer.
    expect(fake.driveSockets().map((s) => s.url)).toEqual([`ws://${COMPUTER_IP}:9090`]);
    expect(fake.cameraSockets().map((s) => s.url)).toEqual([`ws://${COMPUTER_IP}:9090`]);
    expect(screen.getByText('Connected')).toBeOnTheScreen();
    expect(screen.queryByText(LOCALHOST_WARNING)).not.toBeOnTheScreen();
  });

  it('sends drive and steering commands to the computer too', async () => {
    const fake = await renderOn(platform, `${COMPUTER_IP}:8081`);
    const finger = fingers();
    await finger.press(1, 'up');
    await finger.press(2, 'right');
    await finger.lift(2);
    await finger.lift(1);

    const commands = fake.sent.filter((m) => m.op === 'publish');
    expect(commands.length).toBeGreaterThanOrEqual(2);
    commands.forEach((m) => expect(m.url).toBe(`ws://${COMPUTER_IP}:9090`));
  });

  it('warns if "localhost" is typed into the address box', async () => {
    await renderOn(platform, `${COMPUTER_IP}:8081`);
    await fireEvent.changeText(urlInput(), 'ws://localhost:9090');
    await fireEvent(urlInput(), 'submitEditing');
    expect(screen.getByText(LOCALHOST_WARNING)).toBeOnTheScreen();

    await fireEvent.changeText(urlInput(), `ws://${COMPUTER_IP}:9090`);
    await fireEvent(urlInput(), 'submitEditing');
    expect(screen.queryByText(LOCALHOST_WARNING)).not.toBeOnTheScreen();
  });

  it('clearing the box restores the computer address and shows it', async () => {
    await renderOn(platform, `${COMPUTER_IP}:8081`);
    await fireEvent.changeText(urlInput(), '');
    await fireEvent(urlInput(), 'submitEditing');
    expect(urlInput()).toHaveDisplayValue(`ws://${COMPUTER_IP}:9090`);
  });

  it('warns when no computer address is available and it had to fall back to localhost', async () => {
    await renderOn(platform, undefined);
    expect(urlInput()).toHaveDisplayValue('ws://localhost:9090');
    expect(screen.getByText(LOCALHOST_WARNING)).toBeOnTheScreen();
  });
});

describe('in the web browser on the computer', () => {
  it('keeps using localhost without a warning (it is the same computer)', async () => {
    const fake = await renderOn('web', `${COMPUTER_IP}:8081`);
    expect(fake.socket().url).toBe('ws://localhost:9090');
    expect(screen.queryByText(LOCALHOST_WARNING)).not.toBeOnTheScreen();
  });
});
