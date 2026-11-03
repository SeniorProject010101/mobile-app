import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { MAX_STEERING_ANGLE } from './src/api/config';
import { getDefaultRobotUrl } from './src/api/defaultRobotUrl';
import { isLoopbackUrl } from './src/api/robotAddress';
import { DriveButton } from './src/components/DriveButton';
import { DriveToggle } from './src/components/DriveToggle';
import { SteeringSlider } from './src/components/SteeringSlider';
import { WheelIndicator } from './src/components/WheelIndicator';
import { ConnectionState, useRobotController } from './src/hooks/useRobotController';

const CONNECTION_LABEL: Record<ConnectionState, { text: string; color: string }> = {
  checking: { text: 'Checking…', color: '#f59e0b' },
  connected: { text: 'Connected', color: '#16a34a' },
  disconnected: { text: 'Not connected', color: '#dc2626' },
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
    const next = urlDraft.trim() || defaultUrl;
    setUrlDraft(next);
    setRobotUrl(next);
  };

  return (
    <ScrollView contentContainerStyle={styles.container} scrollEnabled={!robot.driving}>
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
        placeholder="http://robot-ip:8000"
      />
      {phoneLoopback && (
        <Text style={styles.warning}>
          On a phone, "localhost" means the phone itself. Enter the robot's IP address, or your
          computer's IP address if you're using the mock robot.
        </Text>
      )}
      {robot.lastError && <Text style={styles.error}>Last request failed: {robot.lastError}</Text>}

      <View style={styles.indicator}>
        <WheelIndicator angle={robot.steeringAngle} driving={robot.driving} />
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Steering</Text>
        <SteeringSlider
          value={robot.steeringAngle}
          max={MAX_STEERING_ANGLE}
          onChange={robot.setSteeringAngle}
        />
      </View>

      <View style={styles.driveSection}>
        <DriveButton
          pressed={robot.held}
          driving={robot.driving}
          onPressIn={robot.startHold}
          onPressOut={robot.endHold}
        />
      </View>

      <DriveToggle on={robot.toggledOn} onToggle={robot.toggleDrive} />

      <StatusBar style="auto" />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    alignItems: 'center',
    padding: 24,
    paddingTop: 64,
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
  indicator: { marginVertical: 24 },
  section: { width: '100%', maxWidth: 420 },
  sectionTitle: { fontSize: 14, fontWeight: '700', color: '#6b7280', marginBottom: 4, textTransform: 'uppercase' },
  driveSection: { marginTop: 32, marginBottom: 20 },
});
