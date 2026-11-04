// Works out which robot address the app should start with.
//
// "localhost" means "this device". That's right for the web app on the
// computer running the mock robot, but on a phone it points at the phone
// itself. When the app is loaded from a computer (Expo Go), that computer's
// network address is known, so the phone defaults to the mock robot there.
//
// Addresses are rosbridge WebSocket URLs: ws://<host>:9090.
//
// Pure functions only (no React Native imports) so they can be tested anywhere.

import { ROBOT_PORT } from './config';

export interface AddressInputs {
  /** EXPO_PUBLIC_ROBOT_URL, if set. Always wins (e.g. the real robot's address). */
  envUrl?: string;
  /** 'ios' | 'android' | 'web' | ... */
  platform: string;
  /** Expo's address for the dev computer, e.g. "192.168.1.20:8081". */
  hostUri?: string | null;
  /** On web: the host name of the page, e.g. "localhost". */
  webHostname?: string | null;
  port?: number;
}

const LOOPBACK = /^(localhost|127(\.\d+){3}|0\.0\.0\.0|\[?::1\]?)$/i;
// Tunnel mode (`expo start --tunnel`) goes through a relay that only forwards Expo itself,
// so the robot can't be reached through that host name.
const TUNNEL = /\.(exp\.direct|ngrok\.io|ngrok-free\.app|ngrok\.app)$/i;

/** "192.168.1.20:8081" → "192.168.1.20". Also accepts "exp://host:port/path" and "[ipv6]:port". */
export function hostFromHostUri(hostUri?: string | null): string | null {
  if (!hostUri) return null;
  const withoutScheme = hostUri.trim().replace(/^[a-z]+:\/\//i, '').split('/')[0];
  if (!withoutScheme) return null;
  if (withoutScheme.startsWith('[')) {
    const end = withoutScheme.indexOf(']');
    return end > 0 ? withoutScheme.slice(0, end + 1) : null;
  }
  const host = withoutScheme.split(':')[0];
  return host || null;
}

/** True for addresses that only ever mean "this same device". */
export function isLoopbackUrl(url: string): boolean {
  const host = hostFromHostUri(url);
  return host !== null && LOOPBACK.test(host);
}

/**
 * Tidies what someone typed into a rosbridge address:
 *   "192.168.1.5"              -> "ws://192.168.1.5:9090"
 *   "http://192.168.1.5:9090"  -> "ws://192.168.1.5:9090"   (https -> wss)
 *   "ws://robot.local:9090"    -> unchanged
 */
export function normalizeRobotUrl(input: string, port = ROBOT_PORT): string {
  const text = input.trim();
  if (!text) return text;
  const scheme = text.match(/^([a-z][a-z0-9+.-]*):\/\//i)?.[1].toLowerCase();
  if (scheme === 'http') return 'ws://' + text.slice('http://'.length);
  if (scheme === 'https') return 'wss://' + text.slice('https://'.length);
  if (scheme) return text;
  // No scheme: add ws://, and the rosbridge port if none was given.
  const hostAndPort = text.split('/')[0];
  const hasPort = /\]:\d+$|^[^:\]]+:\d+$/.test(hostAndPort);
  return `ws://${text}${hasPort ? '' : `:${port}`}`;
}

export function defaultRobotUrl({ envUrl, platform, hostUri, webHostname, port = ROBOT_PORT }: AddressInputs): string {
  if (envUrl && envUrl.trim()) return normalizeRobotUrl(envUrl, port);

  const fallback = `ws://localhost:${port}`;

  if (platform === 'web') {
    return webHostname ? `ws://${webHostname}:${port}` : fallback;
  }

  const devHost = hostFromHostUri(hostUri);
  if (devHost && !TUNNEL.test(devHost) && !LOOPBACK.test(devHost)) {
    return `ws://${devHost}:${port}`;
  }
  return fallback;
}
