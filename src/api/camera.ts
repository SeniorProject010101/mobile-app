// Receives the robot car's camera through rosbridge.
//
// The camera node on the Pi publishes sensor_msgs/msg/CompressedImage (a JPEG
// per frame). rosbridge sends each one as JSON with the image bytes in
// base64, which the app shows as a data: URI, so no video libraries are needed
// (it works in Expo Go and in the browser).
//
// The camera uses its own WebSocket, separate from the drive link: a burst of
// video can then never delay the drive link's status checks, and a stuck video
// stream can be thrown away without touching the controls.

import {
  CAMERA_MSG_TYPE,
  CAMERA_QUEUE_LENGTH,
  CAMERA_THROTTLE_MS,
  CAMERA_TOPIC,
  PUBLISHERS_SERVICE,
  REQUEST_TIMEOUT_MS,
} from './config';
import { RosbridgeClient, RosbridgeEvents } from './rosbridge';

/** sensor_msgs/msg/CompressedImage, as rosbridge sends it. */
export interface CompressedImage {
  header?: { stamp?: { sec: number; nanosec: number }; frame_id?: string };
  /** e.g. "jpeg", "png", or "rgb8; jpeg compressed bgr8" (image_transport). */
  format?: string;
  /** The image file's bytes: base64 (how rosbridge sends uint8[]) or, rarely, a number array. */
  data?: string | number[];
}

/** jpeg unless the format says png. */
export function imageMime(format?: string): 'image/jpeg' | 'image/png' {
  return /png/i.test(format ?? '') ? 'image/png' : 'image/jpeg';
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Bytes -> base64. (btoa isn't available everywhere React Native runs.) */
export function bytesToBase64(bytes: ArrayLike<number>): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] & 255;
    const b = i + 1 < bytes.length ? bytes[i + 1] & 255 : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] & 255 : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
}

/** A frame as something an <Image> can show, or null if the message has no picture in it. */
export function frameUri(msg: CompressedImage | null | undefined): string | null {
  const data = msg?.data;
  let base64: string;
  if (typeof data === 'string') base64 = data;
  else if (Array.isArray(data)) base64 = bytesToBase64(data);
  else return null;
  if (!base64) return null;
  return `data:${imageMime(msg?.format)};base64,${base64}`;
}

/**
 * yes     - a camera node publishes the topic
 * no      - rosbridge answered: nobody publishes it
 * unknown - couldn't tell (e.g. rosapi isn't running)
 */
export type CameraPublisher = 'yes' | 'no' | 'unknown';

export interface CameraEvents extends RosbridgeEvents {
  /** A new frame arrived, ready to show. */
  onFrame?: (uri: string) => void;
}

/** One camera connection. Create a new one when the robot address changes. */
export class CameraLink {
  private readonly bridge: RosbridgeClient;

  constructor(url: string, events: CameraEvents = {}, readonly topic = CAMERA_TOPIC) {
    const { onFrame, ...bridgeEvents } = events;
    this.bridge = new RosbridgeClient(url, bridgeEvents);
    this.bridge.subscribe(
      topic,
      CAMERA_MSG_TYPE,
      (msg: CompressedImage) => {
        const uri = frameUri(msg);
        if (uri) onFrame?.(uri);
      },
      { throttleRate: CAMERA_THROTTLE_MS, queueLength: CAMERA_QUEUE_LENGTH },
    );
  }

  get isOpen(): boolean {
    return this.bridge.isOpen;
  }

  /** Is a camera node publishing the topic? A check with no answer replaces the dead connection. */
  async checkPublisher(): Promise<CameraPublisher> {
    if (!this.bridge.isOpen) return 'unknown';
    const result = await this.bridge.callService<{ publishers?: string[] }>(
      PUBLISHERS_SERVICE,
      { topic: this.topic },
      REQUEST_TIMEOUT_MS,
    );
    if (result.ok) return result.data?.publishers?.length ? 'yes' : 'no';
    if (!result.answered && result.error === 'timed out') this.bridge.reconnect();
    return 'unknown';
  }

  close() {
    this.bridge.unsubscribe(this.topic);
    this.bridge.close();
  }
}
