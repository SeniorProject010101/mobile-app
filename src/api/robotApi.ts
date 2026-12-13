// Talks to the robot car through rosbridge.
//
// Every command is one geometry_msgs/msg/TwistStamped message on DRIVE_TOPIC
// (/cmd_vel), carrying both the steering and the drive speed, in the same form
// as the keyboard teleop script (app.py). One WebSocket keeps messages in
// order, so no sequence numbers are needed.

import {
  DRIVE_MSG_TYPE,
  DRIVE_SPEED_MPS,
  DRIVE_TOPIC,
  MAX_STEERING_ANGLE,
  REQUEST_TIMEOUT_MS,
  SUBSCRIBERS_SERVICE,
  TURN_RATE_AT_FULL_LOCK,
} from './config';

import { ApiResult, RosbridgeClient, RosbridgeEvents } from './rosbridge';

export type { ApiResult } from './rosbridge';

export type DriveCommand = 'forward' | 'backward' | 'stop';

/**
 * connected  - rosbridge answers and the car's driver node is listening
 * no-driver  - rosbridge answers, but nothing subscribes to DRIVE_TOPIC
 * disconnected - rosbridge can't be reached
 */
export type RobotStatus = 'connected' | 'no-driver' | 'disconnected';

interface Vector3 {
  x: number;
  y: number;
  z: number;
}

/** geometry_msgs/msg/TwistStamped, as sent to rosbridge. */
export interface TwistStamped {
  header: { stamp: { sec: number; nanosec: number }; frame_id: string };
  twist: {
    linear: Vector3; // x = speed in m/s, negative = backward
    angular: Vector3; // z = yaw rate in rad/s, positive = turning LEFT (ROS convention)
  };
}

export function clampAngle(angle: number): number {
  return Math.max(-MAX_STEERING_ANGLE, Math.min(MAX_STEERING_ANGLE, Math.round(angle)));
}

/**
 * App units -> ROS units.
 * The app uses a wheel angle in degrees with negative = left. ROS uses a yaw rate
 * with positive = left, so the sign flips. Full lock gives TURN_RATE_AT_FULL_LOCK.
 * When reversing, the yaw rate flips again so the wheels still point the way the
 * driver chose (same rule as app.py).
 */
export function toTwist(angleDeg: number, drive: DriveCommand): TwistStamped {
  const speed = drive === 'forward' ? DRIVE_SPEED_MPS : drive === 'backward' ? -DRIVE_SPEED_MPS : 0;
  let yawRate = (-clampAngle(angleDeg) / MAX_STEERING_ANGLE) * TURN_RATE_AT_FULL_LOCK;
  if (speed < 0) yawRate = -yawRate;
  return {
    header: { stamp: { sec: 0, nanosec: 0 }, frame_id: '' },
    twist: {
      linear: { x: speed, y: 0, z: 0 },
      angular: { x: 0, y: 0, z: yawRate || 0 }, // `|| 0` turns -0 into 0
    },
  };
}

/** One connection to the robot. Create a new one when the address changes. */
export class RobotLink {
  private readonly bridge: RosbridgeClient;
  private lastSent: { angle: number; drive: DriveCommand } | null = null;

  constructor(url: string, events: RosbridgeEvents = {}) {
    this.bridge = new RosbridgeClient(url, events);
    this.bridge.advertise(DRIVE_TOPIC, DRIVE_MSG_TYPE);
  }

  get isOpen(): boolean {
    return this.bridge.isOpen;
  }

  /** Sends the wheel angle (degrees, negative = left) and drive direction. */
  sendCommand(angleDeg: number, drive: DriveCommand): ApiResult<null> {
    if (!this.bridge.publish(DRIVE_TOPIC, toTwist(angleDeg, drive))) {
      return { ok: false, error: 'not connected' };
    }
    this.lastSent = { angle: angleDeg, drive };
    return { ok: true, data: null };
  }

  /** Save the stopped driver's current servo target, without moving it. */
  async saveCenter(): Promise<ApiResult<string>> {
    const result = await this.bridge.callService<{ success: boolean; message: string }>(
      '/driver/set_center', {}, 4000,
    );
    if (!result.ok) return { ok: false, error: `Center unconfirmed. ${result.error}` };
    if (!result.data?.success) return { ok: false, error: result.data?.message || 'Center was not saved' };
    return { ok: true, data: result.data.message };
  }

  /** Is rosbridge reachable, and is the car's driver node subscribed to the drive topic? */
  async checkStatus(): Promise<RobotStatus> {
    if (!this.bridge.isOpen) return 'disconnected';
    const result = await this.bridge.callService<{ subscribers?: string[] }>(
      SUBSCRIBERS_SERVICE,
      { topic: DRIVE_TOPIC },
      REQUEST_TIMEOUT_MS,
    );
    if (result.ok) {
      const listening = result.data?.subscribers?.some((name) => name === '/driver' || name === '/car_driver');
      return listening ? 'connected' : 'no-driver';
    }
    // rosbridge answered but the lookup failed (e.g. rosapi isn't running): the robot is
    // reachable, we just can't tell whether the driver is up.
    if (result.answered) return 'no-driver';
    // The connection looks open but nothing came back: it has gone dead (Wi-Fi dropped,
    // Pi rebooted...). Throw it away and start over rather than keep sending into it.
    if (result.error === 'timed out') this.bridge.reconnect();
    return 'disconnected';
  }

  /** Closes the connection. If the car was last told to move, tells it to stop first. */
  close() {
    if (this.lastSent && this.lastSent.drive !== 'stop') {
      this.bridge.publish(DRIVE_TOPIC, toTwist(this.lastSent.angle, 'stop'));
    }
    this.bridge.close();
  }
}
