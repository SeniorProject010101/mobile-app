// The camera link: subscribing to the robot's camera through rosbridge,
// turning CompressedImage messages into pictures, and checking for a camera node.

import { bytesToBase64, CameraLink, frameUri, imageMime } from '../../src/api/camera';
import {
  CAMERA_MSG_TYPE,
  CAMERA_QUEUE_LENGTH,
  CAMERA_THROTTLE_MS,
  CAMERA_TOPIC,
  REQUEST_TIMEOUT_MS,
} from '../../src/api/config';
import { FakeBridge, installFakeBridge, TINY_PNG_BASE64 } from '../helpers/fakeBridge';

const URL = 'ws://robot.local:9090';

let fake: FakeBridge;
let links: CameraLink[];

beforeEach(() => {
  jest.useFakeTimers();
  fake = installFakeBridge();
  links = [];
});

afterEach(() => {
  links.forEach((l) => l.close());
  jest.useRealTimers();
});

const tick = (ms = 0) => jest.advanceTimersByTimeAsync(ms);

function open(topic?: string) {
  const onFrame = jest.fn();
  const link = new CameraLink(URL, { onFrame }, topic);
  links.push(link);
  return { link, onFrame };
}

describe('frameUri: CompressedImage -> picture', () => {
  it('turns base64 JPEG data into a data: URI', () => {
    expect(frameUri({ format: 'jpeg', data: '/9j/4AAQ' })).toBe('data:image/jpeg;base64,/9j/4AAQ');
  });

  it('uses image/png when the format says png', () => {
    expect(frameUri({ format: 'png', data: TINY_PNG_BASE64 })).toBe(`data:image/png;base64,${TINY_PNG_BASE64}`);
  });

  it("understands image_transport's longer format strings", () => {
    expect(imageMime('rgb8; jpeg compressed bgr8')).toBe('image/jpeg');
    expect(imageMime('bgr8; png compressed bgr8')).toBe('image/png');
    expect(imageMime(undefined)).toBe('image/jpeg');
  });

  it('accepts data sent as an array of bytes', () => {
    expect(frameUri({ format: 'jpeg', data: [0xff, 0xd8, 0xff] })).toBe('data:image/jpeg;base64,/9j/');
  });

  it('returns null for a message with no picture in it', () => {
    expect(frameUri({ format: 'jpeg' })).toBeNull();
    expect(frameUri({ format: 'jpeg', data: '' })).toBeNull();
    expect(frameUri(null)).toBeNull();
  });
});

describe('bytesToBase64', () => {
  it.each([[[]], [[1]], [[1, 2]], [[1, 2, 3]], [[255, 254, 253, 0, 128]], [Array.from({ length: 300 }, (_, i) => i % 256)]])(
    'matches the standard encoding for %p',
    (bytes) => {
      expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    },
  );
});

describe('CameraLink', () => {
  it('opens its own connection and subscribes to the camera topic, newest frames only', async () => {
    open();
    await tick();
    expect(fake.cameraSocket()!.url).toBe(URL);
    expect(fake.cameraSubscriptions()).toEqual([
      expect.objectContaining({
        op: 'subscribe',
        topic: CAMERA_TOPIC,
        type: CAMERA_MSG_TYPE,
        throttle_rate: CAMERA_THROTTLE_MS,
        queue_length: CAMERA_QUEUE_LENGTH,
      }),
    ]);
  });

  it('never advertises or publishes anything (it only watches)', async () => {
    open();
    await tick();
    fake.sendFrame();
    expect(fake.sent.filter((m) => m.op === 'advertise' || m.op === 'publish')).toEqual([]);
  });

  it('can use another topic', async () => {
    open('/image_raw/compressed');
    await tick();
    expect(fake.cameraSubscriptions()[0].topic).toBe('/image_raw/compressed');
  });

  it('hands each frame on as a picture', async () => {
    const { onFrame } = open();
    await tick();
    fake.sendFrame({ format: 'png', data: TINY_PNG_BASE64 });
    fake.sendFrame({ format: 'jpeg', data: '/9j/' });
    expect(onFrame.mock.calls).toEqual([[`data:image/png;base64,${TINY_PNG_BASE64}`], ['data:image/jpeg;base64,/9j/']]);
  });

  it('skips messages without a picture', async () => {
    const { onFrame } = open();
    await tick();
    fake.sendFrame({ format: 'jpeg' });
    expect(onFrame).not.toHaveBeenCalled();
  });

  it('subscribes again after the connection drops and comes back', async () => {
    const { onFrame } = open();
    await tick();
    fake.cameraSocket()!.drop();
    await tick(3000);
    expect(fake.cameraSubscriptions()).toHaveLength(2);
    fake.sendFrame();
    expect(onFrame).toHaveBeenCalledTimes(1);
  });

  it('checkPublisher: "yes" when a camera node publishes the topic, "no" when nobody does', async () => {
    const { link } = open();
    await tick();
    const yes = link.checkPublisher();
    await tick();
    expect(await yes).toBe('yes');
    expect(fake.cameraChecks().at(-1)).toMatchObject({ service: '/rosapi/publishers', args: { topic: CAMERA_TOPIC } });

    fake.cameraRunning = false;
    const no = link.checkPublisher();
    await tick();
    expect(await no).toBe('no');
  });

  it('checkPublisher: "unknown" while not connected', async () => {
    fake.goOffline();
    const { link } = open();
    await tick();
    expect(await link.checkPublisher()).toBe('unknown');
  });

  it('a check with no answer throws the dead connection away and connects again', async () => {
    const { link } = open();
    await tick();
    fake.silent = true;
    const result = link.checkPublisher();
    await tick(REQUEST_TIMEOUT_MS + 10);
    expect(await result).toBe('unknown');
    expect(fake.cameraSockets()).toHaveLength(2);
    expect(fake.cameraSockets()[0].readyState).toBe(3);
  });

  it('close() unsubscribes and closes for good', async () => {
    const { link } = open();
    await tick();
    link.close();
    expect(fake.sent.at(-1)).toMatchObject({ op: 'unsubscribe', topic: CAMERA_TOPIC });
    await tick(10_000);
    expect(fake.sockets).toHaveLength(1);
    expect(link.isOpen).toBe(false);
  });
});
