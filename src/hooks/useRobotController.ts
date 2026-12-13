// Connects the controller UI to the robot (through rosbridge): turns held
// arrows into steering and drive commands, rate-limits steering updates, keeps
// the drive command alive while an arrow is held, and checks the connection.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { ApiResult, clampAngle, DriveCommand, RobotLink, RobotStatus } from '../api/robotApi';
import {
  DRIVE_HEARTBEAT_MS,
  STATUS_POLL_MS,
  STEERING_SEND_INTERVAL_MS,
  STEERING_STEP_DEG,
  STEERING_TICK_MS,
} from '../api/config';

export type ConnectionState = 'checking' | RobotStatus;

export type Arrow = 'up' | 'down' | 'left' | 'right' | 'center';
/** Which D-pad buttons are being held right now. Several can be held at once. */
export type ArrowState = Record<Arrow, boolean>;
export const NO_ARROWS: ArrowState = { up: false, down: false, left: false, right: false, center: false };

/** Up drives forward, down drives backward. Both (or neither) = stop. */
export function driveFor(arrows: ArrowState): DriveCommand {
  if (arrows.up === arrows.down) return 'stop';
  return arrows.up ? 'forward' : 'backward';
}

export type SteerMode = 'left' | 'right' | 'center' | null;

/**
 * Which steering button is in charge: left, right, or center (turn back toward
 * straight). Holding more than one cancels out, like holding left and right.
 */
export function steerFor(arrows: ArrowState): SteerMode {
  const held = (['left', 'right', 'center'] as const).filter((a) => arrows[a]);
  return held.length === 1 ? held[0] : null;
}

/**
 * The wheel angle after one steering step. Center moves toward 0° at the same
 * rate as left/right and stops exactly at 0°, so the wheels never jump.
 */
export function nextAngle(angle: number, mode: SteerMode, step = STEERING_STEP_DEG): number {
  if (mode === 'left') return angle - step;
  if (mode === 'right') return angle + step;
  if (mode === 'center') return angle > 0 ? Math.max(0, angle - step) : Math.min(0, angle + step);
  return angle;
}

export function useRobotController(robotUrl: string) {
  const [steeringAngle, setSteeringAngleState] = useState(0);
  const [connection, setConnection] = useState<ConnectionState>('checking');
  const [lastError, setLastError] = useState<string | null>(null);
  const [arrows, setArrows] = useState<ArrowState>(NO_ARROWS);

  const saving = useRef(false);
  const [savingCenter, setSavingCenter] = useState(false);
  const [centerMessage, setCenterMessage] = useState<string | null>(null);

  // ---- Connection (one rosbridge link per robot address) ----
  const driveRef = useRef<DriveCommand>('stop');
  const ready = useRef(false);
  const linkRef = useRef<RobotLink | null>(null);

  useEffect(() => {
    let cancelled = false;
    ready.current = false;
    setArrows(NO_ARROWS);
    saving.current = false;
    setSavingCenter(false);
    setCenterMessage(null);
    setConnection('checking');
    setLastError(null);
    const check = async () => {
      const status = await link.checkStatus();
      if (cancelled) return;
      const connected = status === 'connected';
      if (ready.current !== connected) setArrows(NO_ARROWS);
      ready.current = connected;
      setConnection(status);
    };
    const link = new RobotLink(robotUrl, {
      onOpen: () => {
        if (cancelled) return;
        setLastError(null);
        check();
      },
      onClose: () => {
        if (cancelled) return;
        driveRef.current = 'stop';
        ready.current = false;
        setArrows(NO_ARROWS);
        setConnection('disconnected');
      },
      onError: (message) => {
        if (!cancelled) setLastError(message);
      },
    });
    linkRef.current = link;
    const id = setInterval(() => {
      if (link.isOpen) check();
    }, STATUS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
      link.close(); // also tells the car to stop if it was moving
      if (linkRef.current === link) linkRef.current = null;
    };
  }, [robotUrl]);

  // Errors stay on screen until the connection is re-made or rosbridge reports another one.
  const report = useCallback((result: ApiResult<unknown>) => {
    if (!result.ok) setLastError(result.error);
  }, []);

  // Every message carries both the wheel angle and the drive direction.
  const latestAngle = useRef(0);
  const send = useCallback(
    (drive: DriveCommand) => {
      const link = linkRef.current;
      if (!ready.current && link?.isOpen && drive !== 'stop') return;
      if (link) report(link.sendCommand(latestAngle.current, drive));
    },
    [report],
  );

  // ---- Steering (rate-limited, always sends the final value) ----
  const lastSteerSent = useRef(0);
  const pendingSteer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushSteering = useCallback(() => {
    pendingSteer.current = null;
    lastSteerSent.current = Date.now();
    send(driveRef.current);
  }, [send]);

  const setSteeringAngle = useCallback(
    (angle: number) => {
      if (saving.current) return;
      setCenterMessage(null);
      const clamped = clampAngle(angle);
      if (clamped === latestAngle.current) return;
      latestAngle.current = clamped;
      setSteeringAngleState(clamped);

      const wait = STEERING_SEND_INTERVAL_MS - (Date.now() - lastSteerSent.current);
      if (wait <= 0) {
        if (pendingSteer.current) clearTimeout(pendingSteer.current);
        flushSteering();
      } else if (!pendingSteer.current) {
        pendingSteer.current = setTimeout(flushSteering, wait);
      }
    },
    [flushSteering],
  );

  // While left, right or center is held, turn the wheels at a fixed rate.
  // The first step happens right away, so a quick tap nudges the wheels.
  const steer = steerFor(arrows);
  useEffect(() => {
    if (steer === null) return;
    const step = () => setSteeringAngle(nextAngle(latestAngle.current, steer));
    step();
    const id = setInterval(step, STEERING_TICK_MS);
    return () => clearInterval(id);
  }, [steer, setSteeringAngle]);
  // Which way the wheels are moving right now: -1 left, 1 right, 0 still.
  const target = clampAngle(nextAngle(steeringAngle, steer));
  const turning = target < steeringAngle ? -1 : target > steeringAngle ? 1 : 0;

  // ---- Drive ----
  const drive = driveFor(arrows);
  driveRef.current = drive;
  const stopAll = useCallback(() => setArrows(NO_ARROWS), []);

  const active = Object.values(arrows).some(Boolean);
  const canCalibrate = connection === 'connected' && !active && !savingCenter;
  const saveCenter = async () => {
    const link = linkRef.current;
    if (!canCalibrate || !link || !ready.current || saving.current) return;
    if (pendingSteer.current || Date.now() - lastSteerSent.current < 200) {
      setCenterMessage('Let the wheels settle, then tap again.');
      return;
    }
    saving.current = true;
    setSavingCenter(true);
    setCenterMessage(null);
    const result = await link.saveCenter();
    if (linkRef.current !== link) return;
    saving.current = false;
    setSavingCenter(false);
    if (!result.ok) {
      setCenterMessage(result.error);
      return;
    }
    // The driver already holds this position. Rebase the display without sending another turn.
    latestAngle.current = 0;
    setSteeringAngleState(0);
    setCenterMessage(result.data);
  };

  // While driving, re-send the command now and then as a heartbeat.
  // When driving ends, changes direction, or the screen unmounts, send "stop".
  useEffect(() => {
    if (drive === 'stop') return;
    send(drive);
    const id = setInterval(() => send(driveRef.current), DRIVE_HEARTBEAT_MS);
    return () => {
      clearInterval(id);
      send('stop');
    };
  }, [drive, send]);

  // Stop the car if the app is backgrounded.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') stopAll();
    });
    return () => {
      sub.remove();
      if (pendingSteer.current) clearTimeout(pendingSteer.current);
    };
  }, [stopAll]);

  return {
    steeringAngle,
    setSteeringAngle,
    arrows,
    setArrows: (next: ArrowState) => {
      if (!saving.current) setArrows(next);
    },
    saveCenter,
    savingCenter,
    centerMessage,
    canCalibrate,
    drive,
    driving: drive !== 'stop',
    steer,
    turning,
    /** True while any button is held. */
    active,
    stopAll,
    connection,
    lastError,
  };
}
