import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { MAX_STEERING_ANGLE } from './src/api/config';
import { getDefaultRobotUrl } from './src/api/defaultRobotUrl';
import { isLoopbackUrl, normalizeRobotUrl } from './src/api/robotAddress';
import { DPad } from './src/components/DPad';
import { SteeringSlider } from './src/components/SteeringSlider';
import { WheelIndicator } from './src/components/WheelIndicator';
import { ConnectionState, useRobotController } from './src/hooks/useRobotController';
import type { DriveCommand } from './src/api/robotApi';

const CONNECTION_LABEL: Record<ConnectionState, { text: string; color: string }> = {
  checking: { text: 'Checking…', color: '#f59e0b' },
  connected: { text: 'Connected', color: '#16a34a' },
  'no-driver': { text: 'Connected to rosbridge, but the car driver is not running', color: '#f59e0b' },
  disconnected: { text: 'Not connected', color: '#dc2626' },
};

const DRIVE_LABEL: Record<DriveCommand, string> = {
  forward: 'DRIVING FORWARD',
  backward: 'REVERSING',
  stop: 'STOPPED',
};

export default function App() {
  const [defaultUrl] = useState(getDefaultRobotUrl);
  const [robotUrl, setRobotUrl] = useState(defaultUrl);
  const [urlDraft, setUrlDraft] = useState(defaultUrl);
  const robot = useRobotController(robotUrl);
  const status = CONNECTION_LABEL[robot.connection];
  // On a phone, "localhost" is the phone itself, so it can never reach the robot.
  const phoneLoopback = Platform.OS !== 'web' && isLoopbackUrl(robotUrl);

  const applyUrl = () => {
    const next = normalizeRobotUrl(urlDraft) || defaultUrl;
    setUrlDraft(next);
    setRobotUrl(next);
  };

  return (
    // Scrolling is locked while an arrow is held, so the page can't steal the touch.
    <ScrollView contentContainerStyle={styles.container} scrollEnabled={!robot.active}>
      <Text style={styles.title}>Robot Car Controller</Text>

      <View style={styles.connectionRow}>
        <View style={[styles.dot, { backgroundColor: status.color }]} />
        <Text style={styles.connectionText}>{status.text}</Text>
      </View>
      <TextInput
        style={styles.urlInput}
        value={urlDraft}
        onChangeText={setUrlDraft}
        onSubmitEditing={applyUrl}
        onBlur={applyUrl}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        placeholder="ws://robot-ip:9090"
      />
      {phoneLoopback && (
        <Text style={styles.warning}>
          On a phone, "localhost" means the phone itself. Enter the robot's IP address, or your
          computer's IP address if you're using the mock robot.
        </Text>
      )}
      {robot.lastError && <Text style={styles.error}>Robot error: {robot.lastError}</Text>}

      <View style={styles.indicator}>
        <WheelIndicator angle={robot.steeringAngle} drive={robot.drive} />
      </View>

      <View style={styles.section}>
        <SteeringSlider value={robot.steeringAngle} max={MAX_STEERING_ANGLE} />
      </View>

      <Text style={[styles.driveStatus, robot.driving && styles.driveStatusActive]}>
        {DRIVE_LABEL[robot.drive]}
      </Text>

      <DPad onChange={robot.setArrows} />
      <Text style={styles.hint}>
        Hold ▲ or ▼ to drive. Use a second finger on ◀ ▶ to steer, or hold Center to straighten.
      </Text>

      <StatusBar style="auto" />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    alignItems: 'center',
    padding: 24,
    paddingTop: 56,
    backgroundColor: '#f9fafb',
  },
  title: { fontSize: 26, fontWeight: 'bold', color: '#111827' },
  connectionRow: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 6 },
  connectionText: { color: '#374151' },
  urlInput: {
    marginTop: 8,
    width: '100%',
    maxWidth: 420,
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#fff',
    textAlign: 'center',
  },
  error: { marginTop: 6, color: '#dc2626', fontSize: 12 },
  warning: { marginTop: 6, maxWidth: 420, color: '#b45309', fontSize: 12, textAlign: 'center' },
  indicator: { marginTop: 16, marginBottom: 8 },
  section: { width: '100%', maxWidth: 420 },
  driveStatus: { marginTop: 12, marginBottom: 8, fontWeight: '800', letterSpacing: 1, color: '#9ca3af' },
  driveStatusActive: { color: '#111827' },
  hint: { marginTop: 8, color: '#6b7280', fontSize: 12, textAlign: 'center' },
});
