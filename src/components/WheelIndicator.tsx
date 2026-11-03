// Top-down sketch of the car showing which way the front wheels point.

import { StyleSheet, View } from 'react-native';

export function WheelIndicator({ angle, driving }: { angle: number; driving: boolean }) {
  const frontWheel = [styles.wheel, { transform: [{ rotate: `${angle}deg` }] }];
  const rearWheel = [styles.wheel, driving && styles.wheelDriving];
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
    width: 90,
    height: 140,
    borderRadius: 16,
    borderWidth: 3,
    borderColor: '#9ca3af',
    justifyContent: 'space-between',
    paddingVertical: 14,
  },
  axle: { flexDirection: 'row', justifyContent: 'space-between', marginHorizontal: -12 },
  wheel: { width: 16, height: 34, borderRadius: 4, backgroundColor: '#374151' },
  wheelDriving: { backgroundColor: '#16a34a' },
});
