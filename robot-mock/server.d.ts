// Types for server.js so the TypeScript tests can import it.
import type { Server } from 'http';

export interface RobotServerOptions {
  /** Stop the motor if no drive message arrives within this many ms (default 500). */
  watchdogMs?: number;
  /** Where log lines go (default: console). */
  log?: (msg: string) => void;
  /** Simulated camera: frames per second and picture size (default 15 fps, 640 × 480). */
  camera?: { fps?: number; width?: number; height?: number };
}

export interface MockRobot {
  /** What the simulated car is doing. steeringAngle is in degrees, negative = left. */
  state: { steeringAngle: number; speed: number; driving: 'forward' | 'backward' | 'stop' };
  /** Where the simulated car is. Metres, and radians with positive = turned left. Moves while the camera is watched. */
  pose: { x: number; y: number; heading: number };
  /** Set false to simulate the car's driver node not running. */
  driverRunning: boolean;
  /** Set false to simulate the camera node not running. */
  cameraRunning: boolean;
  /** Drops every client connection (like the Wi-Fi cutting out). */
  disconnectAll(): void;
  /** Current connections stay open but go silent (a dead link). New connections work normally. */
  freezeClients(): void;
}

export function createRobotServer(options?: RobotServerOptions): Server & { robot: MockRobot };
export const MAX_STEERING_ANGLE: number;
export const TURN_RATE_AT_FULL_LOCK: number;
export const DRIVE_TOPIC: string;
export const DRIVE_MSG_TYPE: string;
export const CAMERA_TOPIC: string;
export const CAMERA_MSG_TYPE: string;

/** This computer's IPv4 addresses on the local network. */
export function lanAddresses(): string[];
