// Connects the controller UI to the robot API: rate-limits steering updates,
// keeps "forward" alive while the button is held, and checks the connection.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { clampAngle, getStatus, sendDrive, setSteering } from '../api/robotApi';
import { DRIVE_HEARTBEAT_MS, STATUS_POLL_MS, STEERING_SEND_INTERVAL_MS } from '../api/config';

export type ConnectionState = 'checking' | 'connected' | 'disconnected';

export function useRobotController(robotUrl: string) {
  const [steeringAngle, setSteeringAngleState] = useState(0);
  const [connection, setConnection] = useState<ConnectionState>('checking');
  const [lastError, setLastError] = useState<string | null>(null);

  const urlRef = useRef(robotUrl);
  urlRef.current = robotUrl;

  const report = useCallback((result: { ok: boolean; error?: string }) => {
    setLastError(result.ok ? null : result.error ?? 'request failed');
  }, []);

  // ---- Steering (rate-limited, always sends the final value) ----
  const lastSteerSent = useRef(0);
  const pendingSteer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestAngle = useRef(0);

  const flushSteering = useCallback(() => {
    pendingSteer.current = null;
    lastSteerSent.current = Date.now();
    setSteering(urlRef.current, latestAngle.current).then(report);
  }, [report]);

  const setSteeringAngle = useCallback(
    (angle: number) => {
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

  // ---- Drive ----
  // The car drives while the arrow is held OR the drive toggle is on.
  // The toggle frees the user's finger so they can steer while moving.
  const [held, setHeld] = useState(false);
  const [toggledOn, setToggledOn] = useState(false);
  const driving = held || toggledOn;

  const startHold = useCallback(() => setHeld(true), []);
  const endHold = useCallback(() => setHeld(false), []);
  const toggleDrive = useCallback(() => setToggledOn((on) => !on), []);
  const stopAll = useCallback(() => {
    setHeld(false);
    setToggledOn(false);
  }, []);

  // While driving, send "forward" now and then as a heartbeat.
  // When driving ends (or the screen unmounts), send "stop".
  useEffect(() => {
    if (!driving) return;
    sendDrive(urlRef.current, 'forward').then(report);
    const id = setInterval(() => {
      sendDrive(urlRef.current, 'forward').then(report);
    }, DRIVE_HEARTBEAT_MS);
    return () => {
      clearInterval(id);
      sendDrive(urlRef.current, 'stop').then(report);
    };
  }, [driving, report]);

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

  // ---- Connection check ----
  useEffect(() => {
    let cancelled = false;
    setConnection('checking');
    const check = async () => {
      const result = await getStatus(robotUrl);
      if (!cancelled) setConnection(result.ok ? 'connected' : 'disconnected');
    };
    check();
    const id = setInterval(check, STATUS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [robotUrl]);

  return {
    steeringAngle,
    setSteeringAngle,
    driving,
    held,
    toggledOn,
    startHold,
    endHold,
    toggleDrive,
    stopAll,
    connection,
    lastError,
  };
}
