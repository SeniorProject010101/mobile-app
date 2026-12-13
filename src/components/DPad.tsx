// D-pad: forward, backward, left and right arrows, plus a Center button in
// the middle. Every button acts while held. Center turns the wheels back toward
// straight at the same steady rate as left/right and stops at straight, so
// the steering never jumps.
//
// Multi-touch: React Native lets only one control respond to touches at a
// time, so two separate buttons can't be held together. Instead, the whole pad
// is ONE touch area that tracks every finger on it and works out which arrow
// each finger is over. Hold ▲ with one finger and ◀/▶ with another to steer
// while driving. Sliding a finger onto another arrow switches to it, and
// sliding off the pad releases it.

import { useRef, useState } from 'react';
import { GestureResponderEvent, NativeTouchEvent, Platform, StyleSheet, Text, View } from 'react-native';
import { Arrow, ArrowState, NO_ARROWS } from '../hooks/useRobotController';

export const CELL = 80; // the pad is a 3 × 3 grid of these
export const PAD_SIZE = CELL * 3;

// [column, row] of each button in the 3 × 3 grid.
const CELLS: Record<Arrow, [number, number]> = {
  up: [1, 0],
  left: [0, 1],
  center: [1, 1],
  right: [2, 1],
  down: [1, 2],
};

/** Which button is at (x, y), measured from the pad's top-left corner. Corners are empty. */
export function targetAt(x: number, y: number, cell = CELL): Arrow | null {
  if (x < 0 || y < 0) return null;
  const col = Math.floor(x / cell);
  const row = Math.floor(y / cell);
  for (const [target, [c, r]] of Object.entries(CELLS)) {
    if (c === col && r === row) return target as Arrow;
  }
  return null;
}

/** Which buttons are held, given every finger's position on the pad. */
export function arrowsAt(points: Iterable<{ x: number; y: number }>, cell = CELL): ArrowState {
  const held = { ...NO_ARROWS };
  for (const { x, y } of points) {
    const target = targetAt(x, y, cell);
    if (target) held[target] = true;
  }
  return held;
}

const sameArrows = (a: ArrowState, b: ArrowState) =>
  (Object.keys(a) as Arrow[]).every((k) => a[k] === b[k]);

const BUTTONS: { target: Arrow; symbol: string; label: string; caption?: string }[] = [
  { target: 'up', symbol: '▲', label: 'Forward', caption: 'FWD' },
  { target: 'left', symbol: '◀', label: 'Steer left' },
  { target: 'center', symbol: '', label: 'Center steering', caption: 'CENTER' },
  { target: 'right', symbol: '▶', label: 'Steer right' },
  { target: 'down', symbol: '▼', label: 'Backward', caption: 'REV' },
];

interface Props {
  /** Called whenever the set of held buttons changes. */
  onChange: (arrows: ArrowState) => void;
  /** Size of one grid cell (the pad is 3 × 3 cells). Smaller on narrow screens. */
  cell?: number;
}

export function DPad({ onChange, cell = CELL }: Props) {
  const [held, setHeld] = useState<ArrowState>(NO_ARROWS);
  const heldRef = useRef(NO_ARROWS);
  // Every finger on the pad, by touch id, in pad coordinates.
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  // Where the pad's top-left corner is on the page, found when the first finger lands.
  const origin = useRef({ x: 0, y: 0 });

  const publish = () => {
    const next = arrowsAt(fingers.current.values(), cell);
    if (sameArrows(next, heldRef.current)) return;
    heldRef.current = next;
    setHeld(next);
    onChange(next);
  };

  const toPad = (t: NativeTouchEvent) => ({ x: t.pageX - origin.current.x, y: t.pageY - origin.current.y });

  // Fingers that landed or moved: record where they are.
  const track = (e: GestureResponderEvent) => {
    const { touches = [], changedTouches = [] } = e.nativeEvent;
    for (const t of [...touches, ...changedTouches]) fingers.current.set(t.identifier, toPad(t));
    forgetLifted(e);
    publish();
  };

  // Drop any finger the system no longer reports, so an arrow can't get stuck "held".
  const forgetLifted = (e: GestureResponderEvent) => {
    const { touches } = e.nativeEvent;
    if (!touches) return;
    const down = new Set(touches.map((t) => t.identifier));
    for (const id of fingers.current.keys()) if (!down.has(id)) fingers.current.delete(id);
  };

  // A finger lifted (others may still be down).
  const lift = (e: GestureResponderEvent) => {
    for (const t of e.nativeEvent.changedTouches ?? []) fingers.current.delete(t.identifier);
    forgetLifted(e);
    publish();
  };

  // Every finger lifted, or the system took the touch away: release everything.
  const releaseAll = () => {
    fingers.current.clear();
    publish();
  };

  return (
    <View
      testID="dpad"
      style={[styles.pad, { width: cell * 3, height: cell * 3 }, Platform.OS === 'web' && webNoScroll]}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => {
        // The first finger's target is the pad itself, so locationX/Y are relative to it.
        origin.current = {
          x: e.nativeEvent.pageX - e.nativeEvent.locationX,
          y: e.nativeEvent.pageY - e.nativeEvent.locationY,
        };
        fingers.current.clear();
        track(e);
      }}
      onResponderStart={track}
      onResponderMove={track}
      onResponderEnd={lift}
      onResponderRelease={releaseAll}
      onResponderTerminate={releaseAll}
    >
      {BUTTONS.map(({ target, symbol, label, caption }) => {
        const [col, row] = CELLS[target];
        const pressed = held[target];
        return (
          // pointerEvents="none": the pad handles all touches, so locationX/Y stay relative to it.
          <View
            key={target}
            pointerEvents="none"
            accessible
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected: pressed }}
            style={[
              styles.button,
              target === 'center' ? styles.center : styles[target],
              { left: col * cell + GAP, top: row * cell + GAP, width: cell - GAP * 2, height: cell - GAP * 2 },
              target === 'center' && { borderRadius: (cell - GAP * 2) / 2 },
              pressed && styles.pressed,
            ]}
          >
            {symbol !== '' && (
              <Text style={styles.symbol} selectable={false}>
                {symbol}
              </Text>
            )}
            {caption && (
              <Text style={[styles.caption, target === 'center' && styles.centerCaption]} selectable={false}>
                {caption}
              </Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

const GAP = 4;
// Stops a mobile browser from scrolling or zooming when the pad is touched.
const webNoScroll = { touchAction: 'none' } as object;

const styles = StyleSheet.create({
  pad: { userSelect: 'none' },
  button: {
    position: 'absolute',
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  up: { backgroundColor: '#16a34a' },
  down: { backgroundColor: '#ea580c' },
  left: { backgroundColor: '#2563eb' },
  right: { backgroundColor: '#2563eb' },
  center: { backgroundColor: '#e5e7eb', elevation: 1 },
  pressed: { opacity: 0.7, transform: [{ scale: 0.92 }] },
  symbol: { fontSize: 32, color: '#fff', lineHeight: 36 },
  caption: { color: '#fff', fontWeight: '700', fontSize: 11, letterSpacing: 1 },
  centerCaption: { color: '#374151' },
});
