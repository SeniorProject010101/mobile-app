// The hold-to-drive arrow, the drive toggle and the wheel diagram.

import { fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { DriveButton } from '../../src/components/DriveButton';
import { DriveToggle } from '../../src/components/DriveToggle';
import { WheelIndicator } from '../../src/components/WheelIndicator';

describe('DriveButton (hold to drive)', () => {
  const renderButton = (props: Partial<Parameters<typeof DriveButton>[0]> = {}) => {
    const handlers = { onPressIn: jest.fn(), onPressOut: jest.fn() };
    return render(<DriveButton pressed={false} driving={false} {...handlers} {...props} />).then(() => ({
      ...handlers,
      button: screen.getByRole('button', { name: 'Drive forward (hold)' }),
    }));
  };

  it('shows a forward arrow and "HOLD TO DRIVE" when stopped', async () => {
    await renderButton();
    expect(screen.getByText('▲')).toBeOnTheScreen();
    expect(screen.getByText('HOLD TO DRIVE')).toBeOnTheScreen();
  });

  it('shows "DRIVING" while the car is moving', async () => {
    await renderButton({ driving: true });
    expect(screen.getByText('DRIVING')).toBeOnTheScreen();
  });

  it('starts on finger down and does not stop until finger up', async () => {
    const { button, onPressIn, onPressOut } = await renderButton();
    await fireEvent(button, 'pressIn');
    expect(onPressIn).toHaveBeenCalledTimes(1);
    expect(onPressOut).not.toHaveBeenCalled();

    await fireEvent(button, 'pressOut');
    expect(onPressOut).toHaveBeenCalledTimes(1);
  });

  it('a long press calls start, then stop once', async () => {
    const { button, onPressIn, onPressOut } = await renderButton();
    const user = userEvent.setup();
    await user.longPress(button, { duration: 1500 });
    expect(onPressIn).toHaveBeenCalledTimes(1);
    expect(onPressOut).toHaveBeenCalledTimes(1);
    expect(onPressIn.mock.invocationCallOrder[0]).toBeLessThan(onPressOut.mock.invocationCallOrder[0]);
  });
});

describe('DriveToggle', () => {
  it('when off, invites the user to start hands-free driving', async () => {
    await render(<DriveToggle on={false} onToggle={jest.fn()} />);
    const toggle = screen.getByRole('switch', { name: 'Drive forward toggle' });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText('▲ DRIVE: OFF')).toBeOnTheScreen();
    expect(screen.getByText('Tap to drive forward hands-free')).toBeOnTheScreen();
  });

  it('when on, becomes a STOP button', async () => {
    await render(<DriveToggle on onToggle={jest.fn()} />);
    expect(screen.getByRole('switch')).toBeChecked();
    expect(screen.getByText('■ STOP')).toBeOnTheScreen();
    expect(screen.getByText('Driving forward. Tap to stop')).toBeOnTheScreen();
  });

  it('a tap calls onToggle once', async () => {
    const onToggle = jest.fn();
    await render(<DriveToggle on={false} onToggle={onToggle} />);
    await userEvent.setup().press(screen.getByRole('switch'));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});

describe('WheelIndicator', () => {
  it.each([0, -45, 30])('turns both front wheels to %p°', async (angle) => {
    await render(<WheelIndicator angle={angle} driving={false} />);
    const front = screen.getAllByTestId('front-wheel');
    expect(front).toHaveLength(2);
    front.forEach((w) => expect(w).toHaveStyle({ transform: [{ rotate: `${angle}deg` }] }));
  });

  it('never turns the rear wheels (rear-wheel drive, front-wheel steering)', async () => {
    await render(<WheelIndicator angle={40} driving />);
    screen.getAllByTestId('rear-wheel').forEach((w) => expect(w).not.toHaveStyle({ transform: [{ rotate: '40deg' }] }));
  });

  it('lights the rear (drive) wheels green only while driving', async () => {
    const { rerender } = await render(<WheelIndicator angle={0} driving={false} />);
    screen.getAllByTestId('rear-wheel').forEach((w) => expect(w).not.toHaveStyle({ backgroundColor: '#16a34a' }));

    await rerender(<WheelIndicator angle={0} driving />);
    screen.getAllByTestId('rear-wheel').forEach((w) => expect(w).toHaveStyle({ backgroundColor: '#16a34a' }));
    screen.getAllByTestId('front-wheel').forEach((w) => expect(w).not.toHaveStyle({ backgroundColor: '#16a34a' }));
  });
});
