import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { MAX_SERVO_OFFSET, MAX_STEERING_ANGLE } from './src/api/config';
import { getDefaultRobotUrl } from './src/api/defaultRobotUrl';
import { hostFromHostUri, isLoopbackUrl, normalizeRobotUrl } from './src/api/robotAddress';
import { CameraView } from './src/components/CameraView';
import { CELL, DPad } from './src/components/DPad';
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

// Layout
//   Portrait (phones):  header and address, camera, steering gauge, then the
//                       wheel diagram beside the D-pad.
//   Landscape / wide:   camera on the left, controls on the right, so the
//                       video can be as big as possible while driving.
const WIDE_MIN_WIDTH = 700;
const PAD = 16;
const MAX_CONTENT_WIDTH = 560;
const CAR_COLUMN_WIDTH = 96;
const DRIVE_ROW_GAP = 16;

/** D-pad cell size: full size if the wheel diagram and pad fit side by side, else smaller. */
export function dpadCellFor(screenWidth: number): number {
  const content = Math.min(screenWidth - PAD * 2, MAX_CONTENT_WIDTH);
  const room = content - CAR_COLUMN_WIDTH - DRIVE_ROW_GAP;
  return Math.max(56, Math.min(CELL, Math.floor(room / 3)));
}

export default function App() {
  const [defaultUrl] = useState(getDefaultRobotUrl);
  const [robotUrl, setRobotUrl] = useState(defaultUrl);
  const [urlDraft, setUrlDraft] = useState(defaultUrl);
  const robot = useRobotController(robotUrl);
  const status = CONNECTION_LABEL[robot.connection];
  // On a phone, "localhost" is the phone itself, so it can never reach the robot.
  const phoneLoopback = Platform.OS !== 'web' && isLoopbackUrl(robotUrl);

  const { width, height } = useWindowDimensions();
  const wide = width > height && width >= WIDE_MIN_WIDTH;
  // Shrink the D-pad on narrow phones so the wheel diagram still fits beside it.
  const cell = wide ? CELL : dpadCellFor(width);
  // Portrait: leave room under the video for the controls. Wide: the video gets the full height.
  const cameraMaxHeight = wide ? Math.max(200, height - 150) : Math.max(180, height * 0.36);

  const applyUrl = () => {
    const next = normalizeRobotUrl(urlDraft) || defaultUrl;
    setUrlDraft(next);
    setRobotUrl(next);
  };

  // Portrait keeps everything in one centred column; wide lets the video fill its side.
  const block = wide ? styles.fill : styles.block;

  const header = (
    <View style={block}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Robot Car Controller</Text>
        <View style={styles.connectionPill}>
          <View style={[styles.dot, { backgroundColor: status.color }]} />
          <Text style={styles.connectionText}>{status.text}</Text>
        </View>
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
    </View>
  );

  const host = hostFromHostUri(robotUrl);
  const usePiCamera = Platform.OS !== 'web' && process.env.EXPO_PUBLIC_ROBOT_URL !== 'mock'
    && !process.env.EXPO_PUBLIC_CAMERA_TOPIC;
  const streamUrl = usePiCamera && host ? `http://${host}:8000/stream.mjpg` : undefined;
  const camera = (
    <View style={[block, styles.camera]}>
      <CameraView url={robotUrl} streamUrl={streamUrl} maxHeight={cameraMaxHeight} />
    </View>
  );

  const calibrationAngle = Math.max(-MAX_SERVO_OFFSET, Math.min(MAX_SERVO_OFFSET, robot.steeringAngle));
  const controls = (
    <View style={[styles.block, styles.controls]}>
      <SteeringSlider value={robot.steeringAngle} max={MAX_STEERING_ANGLE} />

      <View style={styles.driveRow}>
        <View style={styles.carColumn}>
          <WheelIndicator angle={robot.steeringAngle} drive={robot.drive} />
          <Text style={[styles.driveStatus, robot.driving && styles.driveStatusActive]}>
            {DRIVE_LABEL[robot.drive]}
          </Text>
        </View>
        <View pointerEvents={robot.savingCenter ? 'none' : 'auto'}>
          <DPad onChange={robot.setArrows} cell={cell} />
        </View>
      </View>

      <Text style={styles.hint}>
        Hold ▲ or ▼ to drive. Use a second finger on ◀ ▶ to steer, or hold Center to straighten.
      </Text>

      <View style={styles.calibration}>
        <Text style={styles.calibrationTitle}>Steering calibration</Text>
        <Text style={styles.hint}>Stop and align the wheels straight. Save this position as 0°.</Text>
        <View style={styles.calibrationRow}>
          {([-1, 1] as const).map(step => (
            <Pressable
              key={step}
              accessibilityRole="button"
              accessibilityLabel={step < 0 ? 'Adjust left one degree' : 'Adjust right one degree'}
              disabled={!robot.canCalibrate || calibrationAngle * step >= MAX_SERVO_OFFSET}
              style={styles.adjust}
              onPress={() => robot.setSteeringAngle(calibrationAngle + step)}
            >
              <Text style={styles.calibrationTitle}>{step < 0 ? '◀ 1°' : '1° ▶'}</Text>
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="button"
            disabled={!robot.canCalibrate}
            onPress={() => { void robot.saveCenter(); }}
            style={[styles.saveCenter, !robot.canCalibrate && styles.disabled]}
          >
            <Text style={styles.saveLabel}>{robot.savingCenter ? 'Saving…' : 'Set as Center'}</Text>
          </Pressable>
        </View>
        <Text style={styles.hint} accessibilityLiveRegion="polite">
          {robot.centerMessage ?? `Commanded offset ${calibrationAngle > 0 ? '+' : ''}${calibrationAngle}°`}
        </Text>
      </View>
    </View>
  );

  return (
    // Scrolling is locked while an arrow is held, so the page can't steal the touch.
    <ScrollView
      contentContainerStyle={[styles.container, wide && styles.containerWide]}
      scrollEnabled={!robot.active}
    >
      {wide ? (
        <View testID="wide-layout" style={styles.wideRow}>
          <View testID="wide-video" style={styles.wideLeft}>
            {header}
            {camera}
          </View>
          <View testID="wide-controls" style={styles.wideRight}>
            {controls}
          </View>
        </View>
      ) : (
        <>
          {header}
          {camera}
          {controls}
        </>
      )}

      <StatusBar style="auto" />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    alignItems: 'center',
    padding: PAD,
    paddingTop: 52,
    backgroundColor: '#f9fafb',
  },
  containerWide: { paddingTop: 24 },
  block: { width: '100%', maxWidth: MAX_CONTENT_WIDTH },
  fill: { width: '100%' },
  wideRow: { flexDirection: 'row', width: '100%', gap: 24, alignItems: 'center' },
  wideLeft: { flex: 1, minWidth: 0 },
  wideRight: { width: 380 },

  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  title: { fontSize: 22, fontWeight: 'bold', color: '#111827' },
  connectionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 6 },
  connectionText: { color: '#374151', fontSize: 13, flexShrink: 1 },
  urlInput: {
    marginTop: 8,
    width: '100%',
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#fff',
    textAlign: 'center',
  },
  error: { marginTop: 6, color: '#dc2626', fontSize: 12, textAlign: 'center' },
  warning: { marginTop: 6, color: '#b45309', fontSize: 12, textAlign: 'center' },

  camera: { marginTop: 12 },

  calibration: { marginTop: 16, borderTopWidth: 1, borderColor: '#d1d5db', paddingTop: 12, alignItems: 'center' },
  calibrationTitle: { fontSize: 14, fontWeight: '600', color: '#1f2937' },
  calibrationRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 10 },
  adjust: { padding: 13, borderRadius: 8, backgroundColor: '#e5e7eb' },
  saveCenter: { padding: 13, borderRadius: 8, backgroundColor: '#1d4ed8' },
  saveLabel: { color: 'white', fontWeight: '600' },
  disabled: { opacity: 0.45 },
  controls: { marginTop: 12, alignItems: 'center' },
  driveRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: DRIVE_ROW_GAP, marginTop: 8 },
  carColumn: { width: CAR_COLUMN_WIDTH, alignItems: 'center' },
  driveStatus: {
    marginTop: 12,
    fontWeight: '800',
    fontSize: 12,
    letterSpacing: 1,
    color: '#9ca3af',
    textAlign: 'center',
  },
  driveStatusActive: { color: '#111827' },
  hint: { marginTop: 8, color: '#6b7280', fontSize: 12, textAlign: 'center' },
});
