// Steering gauge, drawn as a slider: left end = full left, middle = straight,
// right end = full right. Display only. The D-pad's arrows move it.

import { useState } from 'react';
import { LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';

export const THUMB_SIZE = 28;

/** Where the thumb's left edge goes for a given angle. */
export function thumbOffset(angle: number, max: number, trackWidth: number): number {
  return ((angle + max) / (2 * max)) * trackWidth - THUMB_SIZE / 2;
}

interface Props {
  value: number; // degrees, -max..max
  max: number;
}

export function SteeringSlider({ value, max }: Props) {
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  const thumbLeft = thumbOffset(value, max, width);
  const direction = value === 0 ? 'Straight' : value < 0 ? 'Left' : 'Right';

  return (
    <View style={styles.wrapper}>
      <Text style={styles.readout}>
        {direction} {value !== 0 ? `${Math.abs(value)}°` : ''}
      </Text>

      <View
        testID="steering-gauge"
        style={styles.trackArea}
        onLayout={onLayout}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel="Steering"
        accessibilityValue={{ min: -max, max, now: value, text: `${direction} ${Math.abs(value)} degrees` }}
      >
        <View style={styles.track} />
        <View style={styles.centerMark} />
        {width > 0 && <View testID="steering-thumb" style={[styles.thumb, { left: thumbLeft }]} />}
      </View>

      <View style={styles.labels}>
        <Text style={styles.label}>◀ {max}° L</Text>
        <Text style={styles.label}>R {max}° ▶</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { width: '100%' },
  readout: { textAlign: 'center', fontSize: 18, fontWeight: '600', marginBottom: 4, color: '#1f2937' },
  trackArea: {
    height: THUMB_SIZE + 8,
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
  labels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  label: { color: '#6b7280', fontSize: 13 },
});
