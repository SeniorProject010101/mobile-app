// Types for server.js so the TypeScript tests can import it.
import type { Server } from 'http';

export interface RobotServerOptions {
  /** Stop driving if no "forward"/"backward" arrives within this many ms (default 500). */
  watchdogMs?: number;
  /** Where log lines go (default: console). */
  log?: (msg: string) => void;
}

export function createRobotServer(options?: RobotServerOptions): Server;
export const MAX_STEERING_ANGLE: number;

/** This computer's IPv4 addresses on the local network. */
export function lanAddresses(): string[];
