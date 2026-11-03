// Reads the current device's details and picks the starting robot address.
// See robotAddress.ts for the rules.

import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { defaultRobotUrl } from './robotAddress';

export function getDefaultRobotUrl(): string {
  return defaultRobotUrl({
    envUrl: process.env.EXPO_PUBLIC_ROBOT_URL,
    platform: Platform.OS,
    hostUri: Constants.expoConfig?.hostUri ?? Constants.expoGoConfig?.debuggerHost,
    webHostname: typeof window !== 'undefined' ? window.location?.hostname : undefined,
  });
}
