// The D-pad: which button is where, and multi-finger touches
// (hold forward with one finger while steering with another).

import { fireEvent, render, screen } from '@testing-library/react-native';
import { CELL, DPad, arrowsAt, targetAt } from '../../src/components/DPad';
import { ArrowState, NO_ARROWS } from '../../src/hooks/useRobotController';
import { SPOT, fingers } from '../helpers/fingers';

const held = (...arrows: (keyof ArrowState)[]): ArrowState => ({
  ...NO_ARROWS,
  ...Object.fromEntries(arrows.map((a) => [a, true])),
});

async function renderPad() {
  const onChange = jest.fn();
  await render(<DPad onChange={onChange} />);
  /** The arrows held after the most recent change. */
  const current = () => onChange.mock.calls.at(-1)?.[0] ?? NO_ARROWS;
  return { onChange, current, finger: fingers() };
}

describe('targetAt (button layout)', () => {
  it('lays the arrows out as a D-pad with Center in the middle', () => {
    expect(targetAt(SPOT.up.x, SPOT.up.y)).toBe('up');
    expect(targetAt(SPOT.down.x, SPOT.down.y)).toBe('down');
    expect(targetAt(SPOT.left.x, SPOT.left.y)).toBe('left');
    expect(targetAt(SPOT.right.x, SPOT.right.y)).toBe('right');
    expect(targetAt(SPOT.center.x, SPOT.center.y)).toBe('center');
  });

  it('has nothing in the corners or outside the pad', () => {
    for (const [x, y] of [[0, 0], [CELL * 2.5, CELL * 0.5], [CELL * 0.5, CELL * 2.5], [CELL * 2.9, CELL * 2.9]]) {
      expect(targetAt(x, y)).toBeNull();
    }
    expect(targetAt(-1, CELL * 1.5)).toBeNull();
    expect(targetAt(CELL * 3, CELL * 1.5)).toBeNull();
    expect(targetAt(CELL * 1.5, CELL * 3)).toBeNull();
  });

  it('counts a whole grid cell as the button, edges included', () => {
    expect(targetAt(CELL, 0)).toBe('up');
    expect(targetAt(CELL * 2 - 0.1, CELL - 0.1)).toBe('up');
  });
});

describe('arrowsAt', () => {
  it('reports every button that has a finger on it', () => {
    expect(arrowsAt([SPOT.up, SPOT.right])).toEqual(held('up', 'right'));
    expect(arrowsAt([SPOT.center, SPOT.corner])).toEqual(held('center'));
    expect(arrowsAt([SPOT.corner])).toEqual(NO_ARROWS);
    expect(arrowsAt([])).toEqual(NO_ARROWS);
  });
});

describe('screen reader labels', () => {
  it('names each button', async () => {
    await renderPad();
    for (const name of ['Forward', 'Backward', 'Steer left', 'Steer right', 'Center steering']) {
      expect(screen.getByRole('button', { name })).toBeOnTheScreen();
    }
  });
});

describe('one finger', () => {
  it.each(['up', 'down', 'left', 'right', 'center'] as const)('holding %s reports it until the finger lifts', async (arrow) => {
    const { current, finger } = await renderPad();
    await finger.press(1, arrow);
    expect(current()).toEqual(held(arrow));
    expect(screen.getByRole('button', { selected: true })).toBeOnTheScreen();

    await finger.lift(1);
    expect(current()).toEqual(NO_ARROWS);
    expect(screen.queryByRole('button', { selected: true })).not.toBeOnTheScreen();
  });

  it('sliding onto another arrow switches to it', async () => {
    const { current, finger } = await renderPad();
    await finger.press(1, 'left');
    await finger.slide(1, 'right');
    expect(current()).toEqual(held('right'));
  });

  it('sliding off the pad lets go', async () => {
    const { current, finger } = await renderPad();
    await finger.press(1, 'up');
    await finger.slide(1, 'offPad');
    expect(current()).toEqual(NO_ARROWS);
    await finger.slide(1, 'up'); // and back on again
    expect(current()).toEqual(held('up'));
  });

  it('only reports changes, not every small movement', async () => {
    const { onChange, finger } = await renderPad();
    await finger.press(1, 'up');
    await finger.slide(1, 'up');
    await finger.slide(1, 'up');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('touching a corner does nothing', async () => {
    const { onChange, finger } = await renderPad();
    await finger.press(1, 'corner');
    await finger.lift(1);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Center button', () => {
  it('is held like the arrows, not a one-shot tap', async () => {
    const { current, finger } = await renderPad();
    await finger.press(1, 'center');
    await finger.slide(1, 'center');
    expect(current()).toEqual(held('center'));
    expect(screen.getByRole('button', { name: 'Center steering', selected: true })).toBeOnTheScreen();
    await finger.lift(1);
    expect(current()).toEqual(NO_ARROWS);
  });

  it('can be held while driving with another finger', async () => {
    const { current, finger } = await renderPad();
    await finger.press(1, 'up');
    await finger.press(2, 'center');
    expect(current()).toEqual(held('up', 'center'));
  });
});

describe('two fingers', () => {
  it('drive forward with one finger and steer with the other', async () => {
    const { current, finger } = await renderPad();
    await finger.press(1, 'up');
    await finger.press(2, 'left');
    expect(current()).toEqual(held('up', 'left'));

    await finger.slide(2, 'right'); // steer the other way, still driving
    expect(current()).toEqual(held('up', 'right'));

    await finger.lift(2); // stop steering, keep driving
    expect(current()).toEqual(held('up'));

    await finger.lift(1);
    expect(current()).toEqual(NO_ARROWS);
  });

  it('the first finger can lift while the second keeps holding', async () => {
    const { current, finger } = await renderPad();
    await finger.press(1, 'down');
    await finger.press(2, 'right');
    await finger.lift(1);
    expect(current()).toEqual(held('right'));
  });

  it('highlights every held arrow', async () => {
    const { finger } = await renderPad();
    await finger.press(1, 'up');
    await finger.press(2, 'right');
    const selected = screen.getAllByRole('button', { selected: true }).map((b) => b.props.accessibilityLabel);
    expect(selected.sort()).toEqual(['Forward', 'Steer right']);
  });
});

describe('safety: nothing stays held by mistake', () => {
  it('releases everything if the system interrupts the touch', async () => {
    const { current, finger } = await renderPad();
    await finger.press(1, 'up');
    await finger.press(2, 'left');
    await finger.interrupt();
    expect(current()).toEqual(NO_ARROWS);
  });

  it('releases a lifted finger even if the system still lists it among the touches', async () => {
    const { current, finger } = await renderPad();
    await finger.press(1, 'up');
    await finger.press(2, 'left');
    const at = { pageX: 0, pageY: 0, locationX: 0, locationY: 0 };
    await fireEvent(screen.getByTestId('dpad'), 'responderEnd', {
      nativeEvent: {
        changedTouches: [{ identifier: 1, ...at }],
        touches: [{ identifier: 1, ...at }, { identifier: 2, ...at }],
      },
    });
    expect(current().up).toBe(false);
  });

  it('forgets a finger that the system stops reporting', async () => {
    const { current, finger } = await renderPad();
    await finger.press(1, 'up');
    await finger.press(2, 'left');
    // A move event that only lists finger 2: finger 1 must have lifted.
    await fireEvent(screen.getByTestId('dpad'), 'responderMove', {
      nativeEvent: { changedTouches: [], touches: [{ identifier: 2, pageX: 30 + SPOT.left.x, pageY: 500 + SPOT.left.y }] },
    });
    expect(current()).toEqual(held('left'));
  });

  it('keeps hold of the touch so the page cannot take it away', async () => {
    await renderPad();
    const pad = screen.getByTestId('dpad');
    expect(pad.props.onStartShouldSetResponder()).toBe(true);
    expect(pad.props.onResponderTerminationRequest()).toBe(false);
  });

  it('works out positions from where the pad is on the page', async () => {
    const { current } = await renderPad();
    const pad = screen.getByTestId('dpad');
    // Pad at page (100, 200); first finger on Left.
    const first = { identifier: 7, pageX: 100 + SPOT.left.x, pageY: 200 + SPOT.left.y, locationX: SPOT.left.x, locationY: SPOT.left.y };
    await fireEvent(pad, 'responderGrant', { nativeEvent: { ...first, touches: [first], changedTouches: [first] } });
    // Second finger lands on Up. Its locationX may be unreliable, so only page coordinates are used.
    const second = { identifier: 8, pageX: 100 + SPOT.up.x, pageY: 200 + SPOT.up.y, locationX: 999, locationY: 999 };
    await fireEvent(pad, 'responderStart', { nativeEvent: { ...second, touches: [first, second], changedTouches: [second] } });
    expect(current()).toEqual(held('left', 'up'));
  });
});
