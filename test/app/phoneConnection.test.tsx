// The controller screen running on a phone in Expo Go: it must talk to the
// computer running the mock robot, not to "localhost" (the phone itself).

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import App from '../../App';
import { installFakeFetch } from '../helpers/fakeFetch';

// Expo's real Constants object is read-only, so swap in an editable one.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: null, expoGoConfig: null } }));
const deviceInfo = Constants as unknown as { expoConfig: { hostUri?: string } | null; expoGoConfig: { debuggerHost?: string } | null };

const COMPUTER_IP = '192.168.1.20';
const LOCALHOST_WARNING = /On a phone, "localhost" means the phone itself/;

afterEach(() => jest.restoreAllMocks());

async function renderOn(platform: 'ios' | 'android' | 'web', hostUri?: string) {
  jest.replaceProperty(Platform, 'OS', platform);
  deviceInfo.expoConfig = { hostUri };
  const fake = installFakeFetch();
  await render(<App />);
  await act(async () => {});
  return fake;
}

const urlInput = () => screen.getByPlaceholderText('http://robot-ip:8000');

describe.each(['ios', 'android'] as const)('in Expo Go on %s', (platform) => {
  it("connects to the mock robot on the computer, not to the phone's own localhost", async () => {
    const fake = await renderOn(platform, `${COMPUTER_IP}:8081`);

    expect(urlInput()).toHaveDisplayValue(`http://${COMPUTER_IP}:8000`);
    expect(fake.statusChecks()[0].url).toBe(`http://${COMPUTER_IP}:8000/status`);
    expect(fake.requests.every((r) => !r.url.includes('localhost'))).toBe(true);
    expect(screen.getByText('Connected')).toBeOnTheScreen();
    expect(screen.queryByText(LOCALHOST_WARNING)).not.toBeOnTheScreen();
  });

  it('sends drive and steering commands to the computer too', async () => {
    const fake = await renderOn(platform, `${COMPUTER_IP}:8081`);
    await fireEvent.press(screen.getByRole('switch', { name: 'Drive forward toggle' }));
    await fireEvent(screen.getByRole('adjustable', { name: 'Steering' }), 'accessibilityAction', {
      nativeEvent: { actionName: 'increment' },
    });
    await fireEvent.press(screen.getByRole('switch', { name: 'Drive forward toggle' }));

    const commands = fake.requests.filter((r) => r.method === 'POST');
    expect(commands.length).toBeGreaterThanOrEqual(3);
    commands.forEach((r) => expect(r.url.startsWith(`http://${COMPUTER_IP}:8000/`)).toBe(true));
  });

  it('warns if "localhost" is typed into the address box', async () => {
    await renderOn(platform, `${COMPUTER_IP}:8081`);
    await fireEvent.changeText(urlInput(), 'http://localhost:8000');
    await fireEvent(urlInput(), 'submitEditing');
    expect(screen.getByText(LOCALHOST_WARNING)).toBeOnTheScreen();

    await fireEvent.changeText(urlInput(), `http://${COMPUTER_IP}:8000`);
    await fireEvent(urlInput(), 'submitEditing');
    expect(screen.queryByText(LOCALHOST_WARNING)).not.toBeOnTheScreen();
  });

  it('clearing the box restores the computer address and shows it', async () => {
    await renderOn(platform, `${COMPUTER_IP}:8081`);
    await fireEvent.changeText(urlInput(), '');
    await fireEvent(urlInput(), 'submitEditing');
    expect(urlInput()).toHaveDisplayValue(`http://${COMPUTER_IP}:8000`);
  });

  it('warns when no computer address is available and it had to fall back to localhost', async () => {
    await renderOn(platform, undefined);
    expect(urlInput()).toHaveDisplayValue('http://localhost:8000');
    expect(screen.getByText(LOCALHOST_WARNING)).toBeOnTheScreen();
  });
});

describe('in the web browser on the computer', () => {
  it('keeps using localhost without a warning (it is the same computer)', async () => {
    const fake = await renderOn('web', `${COMPUTER_IP}:8081`);
    expect(fake.statusChecks()[0].url).toMatch(/^http:\/\/localhost:8000\/status$/);
    expect(screen.queryByText(LOCALHOST_WARNING)).not.toBeOnTheScreen();
  });
});
