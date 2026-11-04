// Client for the robot car's HTTP API.
// Every function returns a result instead of throwing, so the UI keeps working
// when the robot is offline.

import { ENDPOINTS, MAX_STEERING_ANGLE, REQUEST_TIMEOUT_MS } from './config';

export type DriveCommand = 'forward' | 'backward' | 'stop';

export interface RobotStatus {
  ok: boolean;
  steeringAngle?: number;
  driving?: DriveCommand;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

function joinUrl(baseUrl: string, path: string): string {
  return baseUrl.replace(/\/+$/, '') + path;
}

async function request<T>(
  baseUrl: string,
  path: string,
  method: 'GET' | 'POST',
  body?: unknown,
): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(joinUrl(baseUrl, path), {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const text = await res.text();
    return { ok: true, data: (text ? JSON.parse(text) : {}) as T };
  } catch (e) {
    // Check our own signal: the error object's type differs between web, phones and Node.
    return { ok: false, error: controller.signal.aborted ? 'timed out' : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

// Every steering/drive command carries an increasing sequence number so the
// robot can ignore requests that arrive out of order (e.g. a late "forward"
// landing after "stop"). Starting from the clock means a restarted app still
// sends higher numbers than before.
let nextSeq = Date.now();

export function clampAngle(angle: number): number {
  return Math.max(-MAX_STEERING_ANGLE, Math.min(MAX_STEERING_ANGLE, Math.round(angle)));
}

/** GET /status — is the robot reachable, and what is it doing? */
export function getStatus(baseUrl: string) {
  return request<RobotStatus>(baseUrl, ENDPOINTS.status, 'GET');
}

/** POST /steering — angle in degrees: negative = left, 0 = straight, positive = right. */
export function setSteering(baseUrl: string, angle: number) {
  return request<RobotStatus>(baseUrl, ENDPOINTS.steering, 'POST', { angle: clampAngle(angle), seq: nextSeq++ });
}

/** POST /drive — "forward"/"backward" run the rear wheels, "stop" halts them. */
export function sendDrive(baseUrl: string, command: DriveCommand) {
  return request<RobotStatus>(baseUrl, ENDPOINTS.drive, 'POST', { command, seq: nextSeq++ });
}
