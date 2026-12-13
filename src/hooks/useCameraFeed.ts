// Live video from the robot car's camera: connects while `enabled`, keeps the
// newest frame, counts frames per second, and works out what to tell the driver
// (live, waiting, no camera, signal lost...).

import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { CameraLink, CameraPublisher } from '../api/camera';
import { CAMERA_STALE_MS, CAMERA_TOPIC, STATUS_POLL_MS } from '../api/config';

/**
 * off        - video turned off by the driver (or the app is in the background)
 * connecting - can't reach rosbridge yet
 * waiting    - connected, no frame yet (camera starting up?)
 * no-camera  - connected, but no camera node publishes the topic
 * live       - frames are arriving
 * stale      - frames stopped arriving; the last one is still shown
 */
export type CameraStatus = 'off' | 'connecting' | 'waiting' | 'no-camera' | 'live' | 'stale';

/** How often the status (stale, fps) is re-worked out. */
export const CAMERA_TICK_MS = 500;

export function cameraStatus(s: {
  enabled: boolean;
  open: boolean;
  lastFrameAt: number | null;
  now: number;
  publisher: CameraPublisher;
}): CameraStatus {
  if (!s.enabled) return 'off';
  const fresh = s.lastFrameAt !== null && s.now - s.lastFrameAt < CAMERA_STALE_MS;
  if (fresh) return 'live';
  if (s.lastFrameAt !== null) return 'stale';
  if (!s.open) return 'connecting';
  return s.publisher === 'no' ? 'no-camera' : 'waiting';
}

/** The camera topic: EXPO_PUBLIC_CAMERA_TOPIC if set when Expo started, else CAMERA_TOPIC. */
export function getCameraTopic(): string {
  return process.env.EXPO_PUBLIC_CAMERA_TOPIC?.trim() || CAMERA_TOPIC;
}

export function useCameraFeed(robotUrl: string, enabled: boolean, topic = getCameraTopic()) {
  const [frame, setFrame] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [publisher, setPublisher] = useState<CameraPublisher>('unknown');
  const [now, setNow] = useState(() => Date.now());
  const [fps, setFps] = useState(0);
  const lastFrameAt = useRef<number | null>(null);
  const frameTimes = useRef<number[]>([]);

  // Video stops while the app is in the background (saves battery and Wi-Fi).
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setForeground(state === 'active'));
    return () => sub.remove();
  }, []);
  const running = enabled && foreground;

  useEffect(() => {
    // A new address (or turning video back on) starts from a blank picture.
    setFrame(null);
    setOpen(false);
    setPublisher('unknown');
    setFps(0);
    lastFrameAt.current = null;
    frameTimes.current = [];
    if (!running) return;

    let cancelled = false;
    const check = async () => {
      const result = await link.checkPublisher();
      if (!cancelled && result !== 'unknown') setPublisher(result);
    };
    const link = new CameraLink(
      robotUrl,
      {
        onOpen: () => {
          if (cancelled) return;
          setOpen(true);
          check();
        },
        onClose: () => {
          if (!cancelled) setOpen(false);
        },
        onFrame: (uri) => {
          if (cancelled) return;
          const t = Date.now();
          lastFrameAt.current = t;
          frameTimes.current.push(t);
          setFrame(uri);
          setNow(t);
        },
      },
      topic,
    );

    const poll = setInterval(() => {
      if (link.isOpen) check();
    }, STATUS_POLL_MS);

    // Frame rate over the last second, and staleness, re-checked a few times a second.
    const tick = setInterval(() => {
      const t = Date.now();
      frameTimes.current = frameTimes.current.filter((f) => t - f < 1000);
      setFps(frameTimes.current.length);
      setNow(t);
    }, CAMERA_TICK_MS);

    return () => {
      cancelled = true;
      clearInterval(poll);
      clearInterval(tick);
      link.close();
    };
  }, [robotUrl, running, topic]);

  const status = cameraStatus({ enabled: running, open, lastFrameAt: lastFrameAt.current, now, publisher });
  return { frame: running ? frame : null, status, fps: status === 'live' ? fps : 0, topic };
}
