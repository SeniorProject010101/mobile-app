// The screen's layout on different screen sizes: phones in portrait put the
// video above the controls, landscape and wide screens put them side by side,
// and narrow phones get a smaller D-pad that still works.

import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import App, { dpadCellFor } from '../../App';
import { CELL, PAD_SIZE } from '../../src/components/DPad';
import { installFakeBridge } from '../helpers/fakeBridge';
import { fingers } from '../helpers/fingers';

const windowSize = { width: 390, height: 844, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => windowSize,
}));

let fake: ReturnType<typeof installFakeBridge>;

beforeEach(() => {
  jest.useFakeTimers();
  fake = installFakeBridge();
});

afterEach(() => jest.useRealTimers());

async function renderAt(width: number, height: number) {
  Object.assign(windowSize, { width, height });
  await render(<App />);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(10);
  });
}

/** The camera area is measured at `width` wide (what onLayout reports on a device). */
const layOutCamera = (width: number) =>
  act(async () =>
    void fireEvent(screen.getByTestId('camera-area'), 'layout', { nativeEvent: { layout: { width, height: 0, x: 0, y: 0 } } }),
  );

describe('phone, portrait', () => {
  it('stacks header, video and controls in one column', async () => {
    await renderAt(390, 844);
    expect(screen.queryByTestId('wide-layout')).not.toBeOnTheScreen();
    expect(screen.getByTestId('camera-view')).toBeOnTheScreen();
    expect(screen.getByTestId('dpad')).toBeOnTheScreen();
  });

  it('fills the width with 4:3 video, leaving room for the controls below', async () => {
    await renderAt(390, 844);
    await layOutCamera(358);
    const { width, height } = screen.getByTestId('camera-view').props.style.at(-1);
    expect(width).toBe(358);
    expect(height).toBeCloseTo(358 * (3 / 4));
    expect(height).toBeLessThanOrEqual(844 * 0.36);
  });

  it('on a short phone the video shrinks to stay under its height limit, keeping its shape', async () => {
    await renderAt(390, 600);
    await layOutCamera(358);
    const { width, height } = screen.getByTestId('camera-view').props.style.at(-1);
    expect(height).toBeCloseTo(600 * 0.36);
    expect(width / height).toBeCloseTo(4 / 3);
  });

  it('the wheel diagram and D-pad always fit side by side (down to small phones)', () => {
    for (const w of [320, 360, 375, 390, 430]) {
      const cell = dpadCellFor(w);
      expect(96 + 16 + cell * 3).toBeLessThanOrEqual(Math.max(w - 32, 96 + 16 + 56 * 3));
    }
    expect(dpadCellFor(390)).toBe(CELL);
    expect(dpadCellFor(1000)).toBe(CELL);
  });

  it('keeps the standard D-pad on a regular phone', async () => {
    await renderAt(390, 844);
    expect(screen.getByTestId('dpad')).toHaveStyle({ width: PAD_SIZE, height: PAD_SIZE });
  });

  it('uses a smaller D-pad on a narrow phone, and touches still land on the right arrows', async () => {
    await renderAt(360, 740);
    const pad = screen.getByTestId('dpad');
    const cell = pad.props.style.find((s: any) => s && s.width).width / 3;
    expect(cell).toBeLessThan(CELL);

    const finger = fingers(cell);
    await finger.press(1, 'up');
    await finger.press(2, 'right');
    expect(screen.getByText('DRIVING FORWARD')).toBeOnTheScreen();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(200);
    });
    expect(screen.getByText(/^Right/)).toBeOnTheScreen();
    await finger.lift(2);
    await finger.lift(1);
    expect(fake.driveCommands().at(-1)).toBe('stop');
  });
});

describe.each([
  ['phone in landscape', 844, 390],
  ['tablet / browser window', 1280, 800],
])('%s', (_name, width, height) => {
  it('puts the video on the left and the controls on the right', async () => {
    await renderAt(width, height);
    expect(screen.getByTestId('wide-layout')).toBeOnTheScreen();
    const left = within(screen.getByTestId('wide-video'));
    const right = within(screen.getByTestId('wide-controls'));
    expect(left.getByTestId('camera-view')).toBeOnTheScreen();
    expect(left.getByPlaceholderText('ws://robot-ip:9090')).toBeOnTheScreen();
    expect(right.getByTestId('dpad')).toBeOnTheScreen();
    expect(right.getByRole('progressbar', { name: 'Steering' })).toBeOnTheScreen();
    expect(right.queryByTestId('camera-view')).not.toBeOnTheScreen();
  });

  it('makes the video as big as the screen height allows', async () => {
    await renderAt(width, height);
    await layOutCamera(width - 420);
    const style = screen.getByTestId('camera-view').props.style.at(-1);
    expect(style.height).toBeLessThanOrEqual(Math.max(200, height - 150) + 0.001);
    expect(style.width / style.height).toBeCloseTo(4 / 3);
  });

  it('the D-pad still drives', async () => {
    await renderAt(width, height);
    const finger = fingers();
    await finger.press(1, 'down');
    expect(screen.getByText('REVERSING')).toBeOnTheScreen();
    await finger.lift(1);
    expect(fake.driveCommands()).toEqual(['backward', 'stop']);
  });
});

it('a portrait tablet (tall, wide) keeps the single column', async () => {
  await renderAt(820, 1180);
  expect(screen.queryByTestId('wide-layout')).not.toBeOnTheScreen();
});
