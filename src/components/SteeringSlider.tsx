// Horizontal steering slider: left end = full left, middle = straight,
// right end = full right. Built with PanResponder so it works the same on
// web and in Expo Go without extra libraries.

import { useRef, useState } from 'react';
import { LayoutChangeEvent, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';

export const THUMB_SIZE = 36;

/** Converts a finger position on the track (0 = left edge) into a steering angle. */
export function angleFromPosition(x: number, trackWidth: number, max: number): number {
  if (trackWidth <= 0) return 0;
  const fraction = Math.max(0, Math.min(1, x / trackWidth));
  return (fraction * 2 - 1) * max;
}

/** Where the thumb's left edge goes for a given angle. */
export function thumbOffset(angle: number, max: number, trackWidth: number): number {
  return ((angle + max) / (2 * max)) * trackWidth - THUMB_SIZE / 2;
}

interface Props {
  value: number; // degrees, -max..max
  max: number;
  onChange: (angle: number) => void;
}

export function SteeringSlider({ value, max, onChange }: Props) {
  const [width, setWidth] = useState(0);
  const widthRef = useRef(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const startX = useRef(0);

  const xToAngle = (x: number) => angleFromPosition(x, widthRef.current, max);

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt) => {
        startX.current = evt.nativeEvent.locationX;
        onChangeRef.current(xToAngle(startX.current));
      },
      onPanResponderMove: (_evt, gesture) => {
        onChangeRef.current(xToAngle(startX.current + gesture.dx));
      },
    }),
  ).current;

  const onLayout = (e: LayoutChangeEvent) => {
    widthRef.current = e.nativeEvent.layout.width;
    setWidth(e.nativeEvent.layout.width);
  };

  const thumbLeft = thumbOffset(value, max, width);
  const direction = value === 0 ? 'Straight' : value < 0 ? 'Left' : 'Right';

  return (
    <View style={styles.wrapper}>
      <Text style={styles.readout}>
        {direction} {value !== 0 ? `${Math.abs(value)}°` : ''}
      </Text>

      <View
        style={styles.touchArea}
        onLayout={onLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Steering"
        accessibilityValue={{ min: -max, max, now: value, text: `${direction} ${Math.abs(value)} degrees` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) =>
          onChange(value + (e.nativeEvent.actionName === 'increment' ? 5 : -5))
        }
        {...pan.panHandlers}
      >
        {/* Children ignore touches so locationX is measured from the track's left edge. */}
        <View pointerEvents="none" style={styles.track} />
        <View pointerEvents="none" style={styles.centerMark} />
        {width > 0 && (
          <View testID="steering-thumb" pointerEvents="none" style={[styles.thumb, { left: thumbLeft }]} />
        )}
      </View>

      <View style={styles.labels}>
        <Text style={styles.label}>◀ {max}° L</Text>
        <Pressable onPress={() => onChange(0)} style={styles.centerButton}>
          <Text style={styles.centerButtonText}>Center</Text>
        </Pressable>
        <Text style={styles.label}>R {max}° ▶</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { width: '100%' },
  readout: { textAlign: 'center', fontSize: 20, fontWeight: '600', marginBottom: 8, color: '#1f2937' },
  touchArea: {
    height: THUMB_SIZE + 16,
    justifyContent: 'center',
    marginHorizontal: THUMB_SIZE / 2,
  },
  track: { height: 8, borderRadius: 4, backgroundColor: '#d1d5db' },
  centerMark: {
    position: 'absolute',
    left: '50%',
    marginLeft: -1,
    width: 2,
    height: 20,
    backgroundColor: '#6b7280',
  },
  thumb: {
    position: 'absolute',
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    backgroundColor: '#2563eb',
    borderWidth: 3,
    borderColor: '#fff',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 3,
  },
  labels: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
  label: { color: '#6b7280', fontSize: 13 },
  centerButton: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 14, backgroundColor: '#e5e7eb' },
  centerButtonText: { fontWeight: '600', color: '#374151' },
});
