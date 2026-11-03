// Tap once to keep driving forward hands-free, tap again to stop.
// Lets the user steer with the slider while the car is moving.

import { Pressable, StyleSheet, Text } from 'react-native';

interface Props {
  on: boolean;
  onToggle: () => void;
}

export function DriveToggle({ on, onToggle }: Props) {
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel="Drive forward toggle"
      style={({ pressed }) => [styles.button, on ? styles.on : styles.off, pressed && styles.pressed]}
    >
      <Text style={[styles.title, on ? styles.titleOn : styles.titleOff]} selectable={false}>
        {on ? '■ STOP' : '▲ DRIVE: OFF'}
      </Text>
      <Text style={[styles.caption, on ? styles.titleOn : styles.captionOff]} selectable={false}>
        {on ? 'Driving forward. Tap to stop' : 'Tap to drive forward hands-free'}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: '100%',
    maxWidth: 420,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 2,
    userSelect: 'none',
  },
  off: { backgroundColor: '#fff', borderColor: '#16a34a' },
  on: { backgroundColor: '#dc2626', borderColor: '#dc2626' },
  pressed: { opacity: 0.8 },
  title: { fontSize: 18, fontWeight: '800', letterSpacing: 1 },
  titleOff: { color: '#16a34a' },
  titleOn: { color: '#fff' },
  caption: { fontSize: 12, marginTop: 2 },
  captionOff: { color: '#6b7280' },
});
