// Top-down sketch of the car showing which way the front wheels point.
// The rear (drive) wheels light up green going forward, orange in reverse.

import { StyleSheet, View } from 'react-native';
import type { DriveCommand } from '../api/robotApi';

export function WheelIndicator({ angle, drive }: { angle: number; drive: DriveCommand }) {
  const frontWheel = [styles.wheel, { transform: [{ rotate: `${angle}deg` }] }];
  const rearWheel = [styles.wheel, drive === 'forward' && styles.forward, drive === 'backward' && styles.backward];
  return (
    <View style={styles.body}>
      <View style={styles.axle}>
        <View testID="front-wheel" style={frontWheel} />
        <View testID="front-wheel" style={frontWheel} />
      </View>
      <View style={styles.axle}>
        <View testID="rear-wheel" style={rearWheel} />
        <View testID="rear-wheel" style={rearWheel} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    width: 70,
    height: 110,
    borderRadius: 14,
    borderWidth: 3,
    borderColor: '#9ca3af',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  axle: { flexDirection: 'row', justifyContent: 'space-between', marginHorizontal: -10 },
  wheel: { width: 14, height: 28, borderRadius: 4, backgroundColor: '#374151' },
  forward: { backgroundColor: '#16a34a' },
  backward: { backgroundColor: '#ea580c' },
});
