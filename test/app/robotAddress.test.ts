// Which robot address the app starts with on each platform.
// The bug this guards against: phones defaulting to "localhost", which on a
// phone is the phone itself, so Expo Go could never reach the mock robot.

import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { ROBOT_PORT } from '../../src/api/config';
import { getDefaultRobotUrl } from '../../src/api/defaultRobotUrl';
import { defaultRobotUrl, hostFromHostUri, isLoopbackUrl, normalizeRobotUrl } from '../../src/api/robotAddress';

// Expo's real Constants object is read-only, so swap in an editable one.
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: null, expoGoConfig: null } }));
const deviceInfo = Constants as unknown as { expoConfig: { hostUri?: string } | null; expoGoConfig: { debuggerHost?: string } | null };

describe('hostFromHostUri', () => {
  it.each([
    ['192.168.1.20:8081', '192.168.1.20'],
    ['10.0.0.5', '10.0.0.5'],
    ['exp://192.168.1.20:8081/--/home', '192.168.1.20'],
    ['my-laptop.local:8081', 'my-laptop.local'],
    ['[fe80::1]:8081', '[fe80::1]'],
  ])('%s → %s', (input, host) => {
    expect(hostFromHostUri(input)).toBe(host);
  });

  it.each([undefined, null, '', '   '])('returns null for %p', (input) => {
    expect(hostFromHostUri(input)).toBeNull();
  });
});

describe('isLoopbackUrl', () => {
  it.each(['ws://localhost:9090', 'ws://127.0.0.1:9090', 'ws://0.0.0.0:9090', 'ws://[::1]:9090', 'LOCALHOST:9090'])(
    '%s only means "this device"',
    (url) => expect(isLoopbackUrl(url)).toBe(true),
  );

  it.each(['ws://192.168.1.20:9090', 'ws://robot.local:9090', 'ws://10.0.0.2'])('%s is a network address', (url) =>
    expect(isLoopbackUrl(url)).toBe(false),
  );
});

describe('defaultRobotUrl', () => {
  describe.each(['ios', 'android'])('on a phone (%s)', (platform) => {
    it('targets the Pi by default even when Expo runs elsewhere', () => {
      expect(defaultRobotUrl({ platform, hostUri: '192.168.1.20:8081' })).toBe('ws://10.28.21.111:9090');
    });

    it("in mock mode uses the computer's network address that Expo Go loaded the app from", () => {
      expect(defaultRobotUrl({ platform, envUrl: 'mock', hostUri: '192.168.1.20:8081' })).toBe(`ws://192.168.1.20:${ROBOT_PORT}`);
    });

    it('never defaults to localhost when the computer address is known', () => {
      expect(isLoopbackUrl(defaultRobotUrl({ platform, envUrl: 'mock', hostUri: '10.28.25.125:8081' }))).toBe(false);
    });

    it('falls back to localhost when there is no computer address (e.g. a standalone build)', () => {
      expect(defaultRobotUrl({ platform, envUrl: 'mock', hostUri: undefined })).toBe(`ws://localhost:${ROBOT_PORT}`);
    });

    it('ignores tunnel addresses, which cannot reach the robot', () => {
      expect(defaultRobotUrl({ platform, envUrl: 'mock', hostUri: 'abc-anonymous-8081.exp.direct' })).toBe(
        `ws://localhost:${ROBOT_PORT}`,
      );
    });

    it('ignores a loopback Expo address (emulator on the same computer)', () => {
      expect(defaultRobotUrl({ platform, envUrl: 'mock', hostUri: '127.0.0.1:8081' })).toBe(`ws://localhost:${ROBOT_PORT}`);
    });
  });

  describe('on the web', () => {
    it('uses the host the page was opened from', () => {
      expect(defaultRobotUrl({ platform: 'web', webHostname: 'localhost' })).toBe(`ws://localhost:${ROBOT_PORT}`);
      expect(defaultRobotUrl({ platform: 'web', webHostname: '192.168.1.20' })).toBe(`ws://192.168.1.20:${ROBOT_PORT}`);
    });

    it('does not use the Expo address', () => {
      expect(defaultRobotUrl({ platform: 'web', hostUri: '192.168.1.20:8081', webHostname: 'localhost' })).toBe(
        `ws://localhost:${ROBOT_PORT}`,
      );
    });
  });

  it('EXPO_PUBLIC_ROBOT_URL overrides everything (for the real robot)', () => {
    const envUrl = 'ws://10.0.0.99:9090';
    expect(defaultRobotUrl({ envUrl, platform: 'ios', hostUri: '192.168.1.20:8081' })).toBe(envUrl);
    expect(defaultRobotUrl({ envUrl, platform: 'web', webHostname: 'localhost' })).toBe(envUrl);
    expect(defaultRobotUrl({ envUrl: '  ', platform: 'ios', hostUri: '192.168.1.20:8081' })).toBe(
      `ws://10.28.21.111:${ROBOT_PORT}`,
    );
  });

  it('tidies EXPO_PUBLIC_ROBOT_URL into a rosbridge address', () => {
    expect(defaultRobotUrl({ envUrl: '10.0.0.99', platform: 'ios' })).toBe('ws://10.0.0.99:9090');
  });

  it("uses port 9090, rosbridge's default and `npm run mock-robot`'s", () => {
    expect(ROBOT_PORT).toBe(9090);
  });
});

describe('normalizeRobotUrl (what someone types into the address box)', () => {
  it.each([
    ['ws://192.168.1.5:9090', 'ws://192.168.1.5:9090'],
    ['wss://robot.example.com', 'wss://robot.example.com'],
    ['  ws://robot.local:9090  ', 'ws://robot.local:9090'],
    ['http://192.168.1.5:9090', 'ws://192.168.1.5:9090'],
    ['https://robot.example.com/bridge', 'wss://robot.example.com/bridge'],
    ['192.168.1.5', 'ws://192.168.1.5:9090'],
    ['192.168.1.5:9100', 'ws://192.168.1.5:9100'],
    ['raspberrypi.local', 'ws://raspberrypi.local:9090'],
    ['[fe80::1]', 'ws://[fe80::1]:9090'],
    ['[fe80::1]:9100', 'ws://[fe80::1]:9100'],
    ['', ''],
  ])('%p -> %p', (input, expected) => {
    expect(normalizeRobotUrl(input)).toBe(expected);
  });
});

describe('getDefaultRobotUrl (reads the real device info)', () => {
  const originalEnv = process.env.EXPO_PUBLIC_ROBOT_URL;
  afterEach(() => {
    jest.restoreAllMocks();
    deviceInfo.expoConfig = null;
    deviceInfo.expoGoConfig = null;
    if (originalEnv === undefined) delete process.env.EXPO_PUBLIC_ROBOT_URL;
    else process.env.EXPO_PUBLIC_ROBOT_URL = originalEnv;
  });

  it("in Expo Go on a phone, points at the computer from Expo's hostUri", () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    process.env.EXPO_PUBLIC_ROBOT_URL = 'mock';
    deviceInfo.expoConfig = { hostUri: '192.168.1.20:8081' };
    expect(getDefaultRobotUrl()).toBe('ws://192.168.1.20:9090');
  });

  it('falls back to Expo Go’s debuggerHost when hostUri is missing', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    process.env.EXPO_PUBLIC_ROBOT_URL = 'mock';
    deviceInfo.expoConfig = { hostUri: undefined };
    deviceInfo.expoGoConfig = { debuggerHost: '172.16.0.4:8081' };
    expect(getDefaultRobotUrl()).toBe('ws://172.16.0.4:9090');
  });

  it('honors EXPO_PUBLIC_ROBOT_URL', () => {
    process.env.EXPO_PUBLIC_ROBOT_URL = 'ws://10.0.0.99:9090';
    expect(getDefaultRobotUrl()).toBe('ws://10.0.0.99:9090');
  });
});
