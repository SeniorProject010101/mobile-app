// The live camera panel: what the robot car sees, with a status badge
// (LIVE · fps, waiting, signal lost...) and a button to turn video off and on.
//
// Frames are shown without flicker: React Native blanks an <Image> while it
// decodes a new picture, so each frame is loaded into a second, hidden image
// behind the visible one and swapped to the front once it's ready. If frames
// arrive faster than the phone can decode them, the in-between ones are skipped
// and the newest one is shown next, so the picture never falls behind.

import { ReactNode, useEffect, useReducer, useRef, useState } from 'react';
import { Image, ImageLoadEvent, LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import { usePiCamera } from '../hooks/usePiCamera';
import { CAMERA_DEFAULT_ASPECT } from '../api/config';
import { CameraStatus, useCameraFeed } from '../hooks/useCameraFeed';

type Slot = 'a' | 'b';
/** A picture that hasn't loaded (or failed) after this long is given up on, so the view can't get stuck. */
const DECODE_GIVE_UP_MS = 1000;
const other = (s: Slot): Slot => (s === 'a' ? 'b' : 'a');

/** Size of a loaded picture, from an Image onLoad event (native and web report it differently). */
export function loadedSize(e: ImageLoadEvent | { nativeEvent?: any }): { width: number; height: number } | null {
  const n: any = e?.nativeEvent ?? {};
  const width = n.source?.width ?? n.width;
  const height = n.source?.height ?? n.height;
  return width > 0 && height > 0 ? { width, height } : null;
}

/** Double-buffered picture: always shows the newest frame that has finished loading. */
export function FrameView({ uri, onAspect }: { uri: string | null; onAspect?: (aspect: number) => void }) {
  // Which frame each image holds, which one is in front, and which (if any) is loading.
  const buf = useRef({
    a: null as string | null,
    b: null as string | null,
    front: 'a' as Slot,
    loading: null as Slot | null,
    loadingSince: 0,
    failed: null as string | null, // the last frame that couldn't be decoded: not tried again
  });
  const latest = useRef(uri);
  latest.current = uri;
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  const show = (next: string | null) => {
    const b = buf.current;
    if (next === null) {
      Object.assign(b, { a: null, b: null, front: 'a', loading: null, failed: null });
      return rerender();
    }
    if (b.loading && Date.now() - b.loadingSince > DECODE_GIVE_UP_MS) b.loading = null;
    // Busy (the newest frame is picked up when it's done), already showing, or known to be broken.
    if (b.loading || next === b[b.front] || next === b.failed) return;
    const back = other(b.front);
    if (b[back] === next) {
      b.front = back; // already decoded in the back image
    } else {
      b[back] = next;
      b.loading = back;
      b.loadingSince = Date.now();
    }
    rerender();
  };

  useEffect(() => show(uri), [uri]); // eslint-disable-line react-hooks/exhaustive-deps

  const loaded = (slot: Slot, ok: boolean) => (e: ImageLoadEvent | object) => {
    const b = buf.current;
    if (b.loading !== slot) return;
    b.loading = null;
    if (ok) {
      b.front = slot;
      const size = loadedSize(e as ImageLoadEvent);
      if (size) onAspect?.(size.width / size.height);
    } else {
      b.failed = b[slot];
      b[slot] = null;
    }
    rerender();
    if (latest.current !== b[b.front]) show(latest.current);
  };

  const b = buf.current;
  return (
    <>
      {(['a', 'b'] as const).map((slot) =>
        b[slot] ? (
          <Image
            key={slot}
            testID={`camera-frame-${slot}`}
            source={{ uri: b[slot]! }}
            style={[StyleSheet.absoluteFill, { zIndex: b.front === slot ? 1 : 0 }]}
            resizeMode="contain"
            fadeDuration={0} // Android fades each new picture in by default, which flickers
            onLoad={loaded(slot, true)}
            onError={loaded(slot, false)}
            accessible={b.front === slot}
            accessibilityRole="image"
            accessibilityLabel={b.front === slot ? 'Live camera view' : undefined}
          />
        ) : null,
      )}
    </>
  );
}

const BADGE: Record<CameraStatus, { text: string; color: string }> = {
  live: { text: 'LIVE', color: '#dc2626' },
  connecting: { text: 'CONNECTING', color: '#f59e0b' },
  waiting: { text: 'WAITING', color: '#f59e0b' },
  'no-camera': { text: 'NO CAMERA', color: '#9ca3af' },
  stale: { text: 'SIGNAL LOST', color: '#f59e0b' },
  off: { text: 'VIDEO OFF', color: '#9ca3af' },
};

function message(status: CameraStatus, topic: string): string | null {
  switch (status) {
    case 'connecting':
      return "Connecting to the robot's camera…";
    case 'waiting':
      return `Waiting for video on ${topic}`;
    case 'no-camera':
      return `No camera is publishing ${topic}.\nStart the camera node on the robot.`;
    case 'stale':
      return 'Signal lost: showing the last picture';
    case 'off':
      return 'Video is off';
    default:
      return null;
  }
}

interface Props {
  /** The robot's rosbridge address (the same one the controls use). */
  url: string;
  streamUrl?: string;
  /** The panel is never taller than this. */
  maxHeight?: number;
  /** Extra things drawn on top of the video, e.g. a heads-up display. */
  children?: ReactNode;
}

export function CameraView({ url, streamUrl, maxHeight, children }: Props) {
  const [enabled, setEnabled] = useState(true);
  const ros = useCameraFeed(url, enabled && !streamUrl);
  const pi = usePiCamera(enabled ? streamUrl : undefined);
  const frame = streamUrl ? pi.frame : ros.frame;
  const status = enabled && streamUrl ? (frame ? 'live' : 'connecting') : ros.status;
  const [aspect, setAspect] = useState(CAMERA_DEFAULT_ASPECT);
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  // As wide as the space allows, unless that would be taller than maxHeight.
  let size: object = { width: '100%', aspectRatio: aspect };
  if (width > 0) {
    const w = maxHeight ? Math.min(width, maxHeight * aspect) : width;
    size = { width: w, height: w / aspect };
  }

  const badge = BADGE[status];
  const note = enabled && streamUrl && pi.error ? pi.error : message(status, ros.topic);
  const showingFrame = frame !== null && status !== 'off';

  return (
    <View testID="camera-area" style={styles.wrapper} onLayout={onLayout}>
      <View testID="camera-view" style={[styles.panel, size]}>
        <FrameView uri={showingFrame ? frame : null} onAspect={setAspect} />

        {note && (
          <View style={[styles.messageBox, showingFrame && styles.messageOverFrame]} pointerEvents="none">
            {!showingFrame && <Text style={styles.cameraIcon}>📷</Text>}
            <Text style={styles.message}>{note}</Text>
          </View>
        )}

        <View style={styles.hud} pointerEvents="box-none">
          <View style={styles.topRow} pointerEvents="box-none">
            <View style={styles.badge} accessibilityLabel={`Camera: ${badge.text.toLowerCase()}`}>
              <View style={[styles.badgeDot, { backgroundColor: badge.color }]} />
              <Text style={styles.badgeText}>
                {badge.text}
                {status === 'live' && ros.fps > 0 ? ` · ${ros.fps} fps` : ''}
              </Text>
            </View>
            <Pressable
              style={({ pressed }) => [styles.toggle, pressed && styles.togglePressed]}
              onPress={() => setEnabled((on) => !on)}
              accessibilityRole="button"
              accessibilityLabel={enabled ? 'Turn video off' : 'Turn video on'}
              hitSlop={8}
            >
              <Text style={styles.toggleText}>{enabled ? 'Hide video' : 'Show video'}</Text>
            </Pressable>
          </View>
          {children}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { width: '100%', alignItems: 'center' },
  panel: {
    backgroundColor: '#111827',
    borderRadius: 14,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  messageBox: { position: 'absolute', left: 16, right: 16, alignItems: 'center', zIndex: 2 },
  messageOverFrame: {
    backgroundColor: 'rgba(17, 24, 39, 0.75)',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    alignSelf: 'center',
  },
  cameraIcon: { fontSize: 28, marginBottom: 6, opacity: 0.6 },
  message: { color: '#e5e7eb', fontSize: 13, textAlign: 'center' },
  hud: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, padding: 8, justifyContent: 'space-between', zIndex: 3 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  badgeDot: { width: 8, height: 8, borderRadius: 4, marginRight: 6 },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  toggle: {
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  togglePressed: { opacity: 0.6 },
  toggleText: { color: '#fff', fontSize: 12, fontWeight: '600' },
});
