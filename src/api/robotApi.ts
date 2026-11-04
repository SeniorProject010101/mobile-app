// Talks to the robot car through rosbridge.
//
// Every command is one ackermann_msgs/msg/AckermannDrive message on DRIVE_TOPIC,
// carrying both the steering angle and the drive speed. One WebSocket keeps
// messages in order, so no sequence numbers are needed.

import {
  DRIVE_MSG_TYPE,
  DRIVE_SPEED_MPS,
  DRIVE_TOPIC,
  MAX_STEERING_ANGLE,
  REQUEST_TIMEOUT_MS,
  SUBSCRIBERS_SERVICE,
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

/** The fields of ackermann_msgs/msg/AckermannDrive the app sets. rosbridge fills the rest with 0. */
export interface AckermannDrive {
  steering_angle: number; // radians, positive = LEFT (ROS convention)
  speed: number; // metres per second, negative = backward
}

export function clampAngle(angle: number): number {
  return Math.max(-MAX_STEERING_ANGLE, Math.min(MAX_STEERING_ANGLE, Math.round(angle)));
}

const RADIANS_PER_DEGREE = Math.PI / 180;

/**
 * App units -> ROS units.
 * The app uses degrees with negative = left. ROS uses radians with positive = left,
 * so the sign flips.
 */
export function toAckermann(angleDeg: number, drive: DriveCommand): AckermannDrive {
  const speed = drive === 'forward' ? DRIVE_SPEED_MPS : drive === 'backward' ? -DRIVE_SPEED_MPS : 0;
  return { steering_angle: clampAngle(angleDeg) * -RADIANS_PER_DEGREE || 0, speed };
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
    if (!this.bridge.publish(DRIVE_TOPIC, toAckermann(angleDeg, drive))) {
      return { ok: false, error: 'not connected' };
    }
    this.lastSent = { angle: angleDeg, drive };
    return { ok: true, data: null };
  }

  /** Is rosbridge reachable, and is the car's driver node subscribed to the drive topic? */
  async checkStatus(): Promise<RobotStatus> {
    if (!this.bridge.isOpen) return 'disconnected';
    const result = await this.bridge.callService<{ subscribers?: string[] }>(
      SUBSCRIBERS_SERVICE,
      { topic: DRIVE_TOPIC },
      REQUEST_TIMEOUT_MS,
    );
    if (result.ok) return result.data?.subscribers?.length ? 'connected' : 'no-driver';
    // rosbridge answered but the lookup failed (e.g. rosapi isn't running): the robot is
    // reachable, we just can't tell whether the driver is up.
    return result.answered ? 'connected' : 'disconnected';
  }

  /** Closes the connection. If the car was last told to move, tells it to stop first. */
  close() {
    if (this.lastSent && this.lastSent.drive !== 'stop') {
      this.bridge.publish(DRIVE_TOPIC, toAckermann(this.lastSent.angle, 'stop'));
    }
    this.bridge.close();
  }
}
