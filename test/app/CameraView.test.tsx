// The live camera panel: what it tells the driver in each situation, showing
// frames without flicker, the video on/off button, and closing the connection.

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, AppStateStatus } from 'react-native';
import { CAMERA_STALE_MS, CAMERA_TOPIC, RECONNECT_MS } from '../../src/api/config';
import { CameraView, loadedSize } from '../../src/components/CameraView';
import { cameraStatus, CAMERA_TICK_MS } from '../../src/hooks/useCameraFeed';
import { FakeBridge, installFakeBridge } from '../helpers/fakeBridge';

const URL = 'ws://robot.local:9090';

let fake: FakeBridge;

beforeEach(() => {
  jest.useFakeTimers();
  fake = installFakeBridge();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const advance = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

async function renderCamera() {
  const view = await render(<CameraView url={URL} />);
  await advance(10); // connect, subscribe, check for a camera node
  return view;
}

/** The camera node sends a frame whose picture data is `data`. */
const frame = (data: string) => act(async () => void fake.sendFrame({ format: 'jpeg', data }));
const uriOf = (data: string) => `data:image/jpeg;base64,${data}`;
const images = () => screen.queryAllByTestId(/^camera-frame-/);
const imageWith = (data: string) => images().find((i) => i.props.source?.uri === uriOf(data));
/** The phone finishes decoding the picture `data`. */
const decode = (data: string, size = { width: 640, height: 480 }) =>
  act(async () => void fireEvent(imageWith(data)!, 'load', { nativeEvent: { source: size } }));
const visible = () => screen.queryByLabelText('Live camera view');
const visibleData = () => visible()?.props.source?.uri.replace('data:image/jpeg;base64,', '');

describe('status', () => {
  it('says it is connecting until rosbridge answers', async () => {
    fake.unreachable = true;
    await renderCamera();
    expect(screen.getByText("Connecting to the robot's camera…")).toBeOnTheScreen();
    expect(screen.getByText('CONNECTING')).toBeOnTheScreen();
  });

  it('waits for video once connected, naming the topic', async () => {
    await renderCamera();
    expect(screen.getByText(`Waiting for video on ${CAMERA_TOPIC}`)).toBeOnTheScreen();
    expect(screen.getByText('WAITING')).toBeOnTheScreen();
  });

  it('says so when no camera node publishes the topic', async () => {
    fake.cameraRunning = false;
    await renderCamera();
    expect(screen.getByText(new RegExp(`No camera is publishing ${CAMERA_TOPIC}`))).toBeOnTheScreen();
    expect(screen.getByText('NO CAMERA')).toBeOnTheScreen();
  });

  it('goes LIVE with a frame rate when frames arrive', async () => {
    await renderCamera();
    for (let i = 0; i < 5; i++) {
      await frame(`f${i}`);
      await advance(100);
    }
    await advance(CAMERA_TICK_MS);
    expect(screen.getByText(/^LIVE · \d+ fps$/)).toBeOnTheScreen();
    expect(screen.queryByText(/Waiting for video/)).not.toBeOnTheScreen();
  });

  it('shows "signal lost" over the last picture when frames stop', async () => {
    await renderCamera();
    await frame('last');
    await decode('last');
    await advance(CAMERA_STALE_MS + CAMERA_TICK_MS);
    expect(screen.getByText('Signal lost: showing the last picture')).toBeOnTheScreen();
    expect(screen.getByText('SIGNAL LOST')).toBeOnTheScreen();
    expect(visibleData()).toBe('last');

    await frame('back');
    expect(screen.getByText(/^LIVE/)).toBeOnTheScreen();
    expect(screen.queryByText(/Signal lost/)).not.toBeOnTheScreen();
  });

  it('cameraStatus covers every case', () => {
    const base = { enabled: true, open: true, lastFrameAt: null, now: 10_000, publisher: 'yes' as const };
    expect(cameraStatus({ ...base, enabled: false })).toBe('off');
    expect(cameraStatus({ ...base, open: false })).toBe('connecting');
    expect(cameraStatus(base)).toBe('waiting');
    expect(cameraStatus({ ...base, publisher: 'unknown' })).toBe('waiting');
    expect(cameraStatus({ ...base, publisher: 'no' })).toBe('no-camera');
    expect(cameraStatus({ ...base, lastFrameAt: 9_000 })).toBe('live');
    expect(cameraStatus({ ...base, lastFrameAt: 10_000 - CAMERA_STALE_MS })).toBe('stale');
    expect(cameraStatus({ ...base, lastFrameAt: 1_000, open: false })).toBe('stale');
  });
});

describe('showing frames without flicker', () => {
  it('shows a frame once it has been decoded', async () => {
    await renderCamera();
    await frame('one');
    expect(visible()).toBeNull(); // still decoding
    await decode('one');
    expect(visibleData()).toBe('one');
  });

  it('keeps the current picture on screen while the next one decodes, then swaps', async () => {
    await renderCamera();
    await frame('one');
    await decode('one');
    await frame('two');
    expect(visibleData()).toBe('one');
    expect(imageWith('two')).toBeDefined(); // loading behind it
    await decode('two');
    expect(visibleData()).toBe('two');
  });

  it('skips frames that arrive while one is decoding, and shows the newest next', async () => {
    await renderCamera();
    await frame('one');
    await frame('two');
    await frame('three');
    expect(imageWith('two')).toBeUndefined(); // never loaded
    await decode('one');
    expect(visibleData()).toBe('one');
    expect(imageWith('three')).toBeDefined();
    await decode('three');
    expect(visibleData()).toBe('three');
  });

  it('a frame that fails to decode is skipped; the last good picture stays', async () => {
    await renderCamera();
    await frame('good');
    await decode('good');
    await frame('broken');
    await act(async () => void fireEvent(imageWith('broken')!, 'error', { nativeEvent: { error: 'bad data' } }));
    expect(visibleData()).toBe('good');
    await frame('next');
    await decode('next');
    expect(visibleData()).toBe('next');
  });

  it('an identical frame (nothing moved) is not loaded again', async () => {
    await renderCamera();
    await frame('same');
    await decode('same');
    await frame('same');
    expect(images()).toHaveLength(1);
    await frame('new');
    expect(imageWith('new')).toBeDefined();
  });

  it('turns off Android\'s fade-in, which would flicker every frame', async () => {
    await renderCamera();
    await frame('one');
    expect(imageWith('one')).toHaveProp('fadeDuration', 0);
  });

  it('takes the shape of the camera picture', async () => {
    await renderCamera();
    expect(screen.getByTestId('camera-view')).toHaveStyle({ aspectRatio: 4 / 3 });
    await frame('wide');
    await decode('wide', { width: 1280, height: 720 });
    expect(screen.getByTestId('camera-view')).toHaveStyle({ aspectRatio: 16 / 9 });
  });

  it('loadedSize reads the size the way native and web report it', () => {
    expect(loadedSize({ nativeEvent: { source: { width: 640, height: 480 } } })).toEqual({ width: 640, height: 480 });
    expect(loadedSize({ nativeEvent: { width: 320, height: 240 } })).toEqual({ width: 320, height: 240 });
    expect(loadedSize({ nativeEvent: {} })).toBeNull();
  });
});

describe('video on / off', () => {
  it('"Hide video" closes the camera connection; "Show video" opens a new one', async () => {
    await renderCamera();
    await frame('one');
    await decode('one');
    const first = fake.cameraSocket()!;

    await fireEvent.press(screen.getByRole('button', { name: 'Turn video off' }));
    await advance(10);
    expect(first.readyState).toBe(3);
    expect(screen.getByText('Video is off')).toBeOnTheScreen();
    expect(screen.getByText('VIDEO OFF')).toBeOnTheScreen();
    expect(images()).toHaveLength(0);
    await advance(RECONNECT_MS * 3);
    expect(fake.cameraSockets()).toHaveLength(1); // stays off

    await fireEvent.press(screen.getByRole('button', { name: 'Turn video on' }));
    await advance(10);
    expect(fake.cameraSockets()).toHaveLength(2);
    expect(fake.cameraSocket()!.readyState).toBe(1);
    expect(screen.getByText(`Waiting for video on ${CAMERA_TOPIC}`)).toBeOnTheScreen();
  });

  it('turns video off while the app is in the background, and back on after', async () => {
    let listener: ((s: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_t, l) => {
      listener = l as (s: AppStateStatus) => void;
      return { remove: jest.fn() } as any;
    });
    await renderCamera();
    const first = fake.cameraSocket()!;

    await act(async () => listener!('background'));
    await advance(10);
    expect(first.readyState).toBe(3);

    await act(async () => listener!('active'));
    await advance(10);
    expect(fake.cameraSockets()).toHaveLength(2);
    expect(fake.cameraSocket()!.readyState).toBe(1);
  });

  it('closes the camera connection when the screen goes away', async () => {
    const { unmount } = await renderCamera();
    await unmount();
    await advance(RECONNECT_MS * 3);
    expect(fake.cameraSockets()).toHaveLength(1);
    expect(fake.cameraSocket()!.readyState).toBe(3);
  });
});

describe('changing the robot address', () => {
  it('moves the video to the new address and clears the old picture', async () => {
    const view = await renderCamera();
    await frame('old');
    await decode('old');
    await view.rerender(<CameraView url="ws://10.0.0.9:9090" />);
    await advance(10);
    expect(fake.cameraSocket()!.url).toBe('ws://10.0.0.9:9090');
    expect(fake.cameraSockets()[0].readyState).toBe(3);
    expect(images()).toHaveLength(0);
    expect(screen.getByText(`Waiting for video on ${CAMERA_TOPIC}`)).toBeOnTheScreen();
  });
});
