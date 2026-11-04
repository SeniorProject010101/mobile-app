// The steering gauge (display-only slider) and the wheel diagram.

import { fireEvent, render, screen } from '@testing-library/react-native';
import { SteeringSlider, THUMB_SIZE, thumbOffset } from '../../src/components/SteeringSlider';
import { WheelIndicator } from '../../src/components/WheelIndicator';

const MAX = 45;
const TRACK_WIDTH = 300;

const gauge = () => screen.getByRole('progressbar', { name: 'Steering' });
const layoutTrack = () =>
  fireEvent(gauge(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: TRACK_WIDTH, height: 36 } } });

describe('steering gauge', () => {
  it('places the thumb at the track position for the angle', () => {
    expect(thumbOffset(-45, MAX, TRACK_WIDTH)).toBe(-THUMB_SIZE / 2);
    expect(thumbOffset(0, MAX, TRACK_WIDTH)).toBe(150 - THUMB_SIZE / 2);
    expect(thumbOffset(45, MAX, TRACK_WIDTH)).toBe(300 - THUMB_SIZE / 2);
  });

  it.each([
    [0, 'Straight'],
    [-20, 'Left 20°'],
    [45, 'Right 45°'],
  ])('angle %p reads "%s"', async (angle, text) => {
    await render(<SteeringSlider value={angle} max={MAX} />);
    expect(screen.getByText(text, { exact: false })).toBeOnTheScreen();
  });

  it('shows the ±45° end labels', async () => {
    await render(<SteeringSlider value={0} max={MAX} />);
    expect(screen.getByText('◀ 45° L')).toBeOnTheScreen();
    expect(screen.getByText('R 45° ▶')).toBeOnTheScreen();
  });

  it('hides the thumb until the track size is known', async () => {
    await render(<SteeringSlider value={0} max={MAX} />);
    expect(screen.queryByTestId('steering-thumb')).not.toBeOnTheScreen();
  });

  it.each([
    [0, 150],
    [-45, 0],
    [45, 300],
  ])('moves the thumb to the right spot for %p°', async (angle, center) => {
    await render(<SteeringSlider value={angle} max={MAX} />);
    await layoutTrack();
    expect(screen.getByTestId('steering-thumb')).toHaveStyle({ left: center - THUMB_SIZE / 2 });
  });

  it('reports the angle to screen readers', async () => {
    await render(<SteeringSlider value={-10} max={MAX} />);
    expect(gauge()).toHaveAccessibilityValue({ min: -45, max: 45, now: -10, text: 'Left 10 degrees' });
  });

  it('cannot be dragged: it has no touch handling of its own', async () => {
    await render(<SteeringSlider value={0} max={MAX} />);
    expect(gauge().props.onStartShouldSetResponder).toBeUndefined();
    expect(gauge().props.onResponderGrant).toBeUndefined();
  });
});

describe('wheel diagram', () => {
  it.each([0, -45, 30])('turns both front wheels to %p°', async (angle) => {
    await render(<WheelIndicator angle={angle} drive="stop" />);
    const front = screen.getAllByTestId('front-wheel');
    expect(front).toHaveLength(2);
    front.forEach((w) => expect(w).toHaveStyle({ transform: [{ rotate: `${angle}deg` }] }));
  });

  it('never turns the rear wheels (rear-wheel drive, front-wheel steering)', async () => {
    await render(<WheelIndicator angle={40} drive="forward" />);
    screen.getAllByTestId('rear-wheel').forEach((w) => expect(w).not.toHaveStyle({ transform: [{ rotate: '40deg' }] }));
  });

  it.each([
    ['forward', '#16a34a'],
    ['backward', '#ea580c'],
  ] as const)('lights the rear (drive) wheels while driving %s', async (drive, color) => {
    await render(<WheelIndicator angle={0} drive={drive} />);
    screen.getAllByTestId('rear-wheel').forEach((w) => expect(w).toHaveStyle({ backgroundColor: color }));
    screen.getAllByTestId('front-wheel').forEach((w) => expect(w).not.toHaveStyle({ backgroundColor: color }));
  });

  it('leaves the rear wheels unlit when stopped', async () => {
    await render(<WheelIndicator angle={0} drive="stop" />);
    screen.getAllByTestId('rear-wheel').forEach((w) => expect(w).toHaveStyle({ backgroundColor: '#374151' }));
  });
});
