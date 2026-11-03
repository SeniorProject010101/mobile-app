// Forward arrow button: the car drives while it is held down and stops on release.

import { Pressable, StyleSheet, Text } from 'react-native';

interface Props {
  pressed: boolean; // finger is on this button
  driving: boolean; // car is moving (held here or via the drive toggle)
  onPressIn: () => void;
  onPressOut: () => void;
}

export function DriveButton({ pressed, driving, onPressIn, onPressOut }: Props) {
  return (
    <Pressable
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      accessibilityRole="button"
      accessibilityLabel="Drive forward (hold)"
      style={[styles.button, pressed && styles.buttonActive]}
    >
      <Text style={styles.arrow} selectable={false}>▲</Text>
      <Text style={styles.caption} selectable={false}>
        {driving ? 'DRIVING' : 'HOLD TO DRIVE'}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: '#16a34a',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
    userSelect: 'none',
  },
  buttonActive: { backgroundColor: '#15803d', transform: [{ scale: 0.95 }] },
  arrow: { fontSize: 64, color: '#fff', lineHeight: 70 },
  caption: { color: '#fff', fontWeight: '700', fontSize: 12, letterSpacing: 1 },
});
