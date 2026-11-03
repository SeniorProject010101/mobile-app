// The steering slider: readout, Center button, accessibility controls,
// thumb position and drag gestures.

import { fireEvent, render, screen } from '@testing-library/react-native';
import { PanResponder, PanResponderCallbacks } from 'react-native';
import {
  SteeringSlider,
  THUMB_SIZE,
  angleFromPosition,
  thumbOffset,
} from '../../src/components/SteeringSlider';

const MAX = 45;
const TRACK_WIDTH = 300;

afterEach(() => jest.restoreAllMocks());

async function renderSlider(value = 0, onChange = jest.fn()) {
  await render(<SteeringSlider value={value} max={MAX} onChange={onChange} />);
  return { onChange, slider: screen.getByRole('adjustable', { name: 'Steering' }) };
}

async function layoutTrack(slider: ReturnType<typeof screen.getByRole>, width = TRACK_WIDTH) {
  await fireEvent(slider, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width, height: 52 } } });
}

describe('angleFromPosition', () => {
  it('maps the left edge, middle and right edge to -45°, 0° and +45°', () => {
    expect(angleFromPosition(0, TRACK_WIDTH, MAX)).toBe(-45);
    expect(angleFromPosition(150, TRACK_WIDTH, MAX)).toBe(0);
    expect(angleFromPosition(300, TRACK_WIDTH, MAX)).toBe(45);
    expect(angleFromPosition(75, TRACK_WIDTH, MAX)).toBe(-22.5);
  });

  it('stays within ±45° when the finger slides past either end', () => {
    expect(angleFromPosition(-100, TRACK_WIDTH, MAX)).toBe(-45);
    expect(angleFromPosition(900, TRACK_WIDTH, MAX)).toBe(45);
  });

  it('returns straight (0°) before the track has been measured', () => {
    expect(angleFromPosition(50, 0, MAX)).toBe(0);
  });
});

describe('thumbOffset', () => {
  it('centers the thumb on the track position for the angle', () => {
    expect(thumbOffset(-45, MAX, TRACK_WIDTH)).toBe(-THUMB_SIZE / 2);
    expect(thumbOffset(0, MAX, TRACK_WIDTH)).toBe(150 - THUMB_SIZE / 2);
    expect(thumbOffset(45, MAX, TRACK_WIDTH)).toBe(300 - THUMB_SIZE / 2);
  });
});

describe('readout', () => {
  it.each([
    [0, 'Straight'],
    [-20, 'Left 20°'],
    [45, 'Right 45°'],
  ])('angle %p reads "%s"', async (angle, text) => {
    await renderSlider(angle);
    expect(screen.getByText(text, { exact: false })).toBeOnTheScreen();
  });

  it('shows the ±45° end labels', async () => {
    await renderSlider();
    expect(screen.getByText('◀ 45° L')).toBeOnTheScreen();
    expect(screen.getByText('R 45° ▶')).toBeOnTheScreen();
  });
});

describe('Center button', () => {
  it('sets the wheels back to straight', async () => {
    const { onChange } = await renderSlider(30);
    await fireEvent.press(screen.getByText('Center'));
    expect(onChange).toHaveBeenCalledWith(0);
  });
});

describe('accessibility', () => {
  it('reports its range and current angle to screen readers', async () => {
    const { slider } = await renderSlider(-10);
    expect(slider).toHaveAccessibilityValue({ min: -45, max: 45, now: -10, text: 'Left 10 degrees' });
  });

  it('screen-reader swipe up/down turns 5° right/left', async () => {
    const { slider, onChange } = await renderSlider(10);
    await fireEvent(slider, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(onChange).toHaveBeenLastCalledWith(15);
    await fireEvent(slider, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
    expect(onChange).toHaveBeenLastCalledWith(5);
  });
});

describe('thumb', () => {
  it('is hidden until the track size is known', async () => {
    await renderSlider();
    expect(screen.queryByTestId('steering-thumb')).not.toBeOnTheScreen();
  });

  it.each([
    [0, 150],
    [-45, 0],
    [45, 300],
  ])('sits at the right spot for %p°', async (angle, center) => {
    const { slider } = await renderSlider(angle);
    await layoutTrack(slider);
    expect(screen.getByTestId('steering-thumb')).toHaveStyle({ left: center - THUMB_SIZE / 2 });
  });
});

describe('dragging', () => {
  // Capture the gesture handlers the slider registers, then play a drag through them.
  let gesture: PanResponderCallbacks;
  beforeEach(() => {
    const realCreate = PanResponder.create;
    jest.spyOn(PanResponder, 'create').mockImplementation((config) => {
      gesture = config;
      return realCreate(config);
    });
  });

  const touchDown = (locationX: number) =>
    gesture.onPanResponderGrant!({ nativeEvent: { locationX } } as any, { dx: 0 } as any);
  const moveBy = (dx: number) => gesture.onPanResponderMove!({ nativeEvent: {} } as any, { dx } as any);

  it('jumps to where the finger first touches the track', async () => {
    const { slider, onChange } = await renderSlider();
    await layoutTrack(slider);
    touchDown(0);
    expect(onChange).toHaveBeenLastCalledWith(-45);
    touchDown(225);
    expect(onChange).toHaveBeenLastCalledWith(22.5);
  });

  it('follows the finger as it moves', async () => {
    const { slider, onChange } = await renderSlider();
    await layoutTrack(slider);
    touchDown(150);
    moveBy(-75);
    expect(onChange).toHaveBeenLastCalledWith(-22.5);
    moveBy(150);
    expect(onChange).toHaveBeenLastCalledWith(45);
    moveBy(500); // past the end
    expect(onChange).toHaveBeenLastCalledWith(45);
  });

  it('keeps hold of the drag so the page cannot scroll it away', async () => {
    await renderSlider();
    expect(gesture.onStartShouldSetPanResponder!({} as any, {} as any)).toBe(true);
    expect(gesture.onMoveShouldSetPanResponder!({} as any, {} as any)).toBe(true);
    expect(gesture.onPanResponderTerminationRequest!({} as any, {} as any)).toBe(false);
  });

  it('uses the latest onChange after re-render', async () => {
    const first = jest.fn();
    const second = jest.fn();
    const { rerender } = await render(<SteeringSlider value={0} max={MAX} onChange={first} />);
    await rerender(<SteeringSlider value={0} max={MAX} onChange={second} />);
    await layoutTrack(screen.getByRole('adjustable'));
    touchDown(300);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(45);
  });
});
