// Types for camera.js so the TypeScript tests can import it.

export interface Pose {
  /** Metres. */
  x: number;
  y: number;
  /** Radians, 0 = along +x, positive = turned left. */
  heading: number;
}

/** Draws what the car's camera sees from `pose`. Returns PNG file bytes. */
export function renderFrame(pose: Pose, width?: number, height?: number): Buffer;
/** RGB pixels (width * height * 3 bytes) -> PNG file bytes. */
export function encodePng(width: number, height: number, rgb: Buffer): Buffer;
/** Moves the car for dt seconds at `speed` m/s, turning at `yawRate` rad/s (only while moving). */
export function advancePose(pose: Pose, speed: number, yawRate: number, dt: number): Pose;
export function crc32(buf: Uint8Array): number;
