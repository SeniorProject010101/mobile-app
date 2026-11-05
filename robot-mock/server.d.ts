// Types for server.js so the TypeScript tests can import it.
import type { Server } from 'http';

export interface RobotServerOptions {
  /** Stop the motor if no drive message arrives within this many ms (default 500). */
  watchdogMs?: number;
  /** Where log lines go (default: console). */
  log?: (msg: string) => void;
}

export interface MockRobot {
  /** What the simulated car is doing. steeringAngle is in degrees, negative = left. */
  state: { steeringAngle: number; speed: number; driving: 'forward' | 'backward' | 'stop' };
  /** Set false to simulate the car's driver node not running. */
  driverRunning: boolean;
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

/** This computer's IPv4 addresses on the local network. */
export function lanAddresses(): string[];
