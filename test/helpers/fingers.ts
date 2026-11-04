// Plays multi-finger touches on the D-pad the way React Native delivers them:
// first finger down = responderGrant + responderStart, more fingers = responderStart,
// moves = responderMove, a finger up = responderEnd, last finger up = responderRelease.

import { fireEvent, screen } from '@testing-library/react-native';
import { CELL } from '../../src/components/DPad';
import type { Arrow } from '../../src/hooks/useRobotController';

// Where the pad sits on the page. Touches carry page coordinates, like on a phone.
const PAD_PAGE_X = 30;
const PAD_PAGE_Y = 500;

/** The middle of each D-pad button, in pad coordinates. */
export const SPOT: Record<Arrow | 'center' | 'corner' | 'offPad', { x: number; y: number }> = {
  up: { x: CELL * 1.5, y: CELL * 0.5 },
  left: { x: CELL * 0.5, y: CELL * 1.5 },
  center: { x: CELL * 1.5, y: CELL * 1.5 },
  right: { x: CELL * 2.5, y: CELL * 1.5 },
  down: { x: CELL * 1.5, y: CELL * 2.5 },
  corner: { x: CELL * 0.5, y: CELL * 0.5 },
  offPad: { x: CELL * 5, y: -CELL },
};

type Spot = keyof typeof SPOT;

export function fingers() {
  const pad = () => screen.getByTestId('dpad');
  const down = new Map<number, { x: number; y: number }>();

  const touch = (id: number, { x, y }: { x: number; y: number }) => ({
    identifier: id,
    pageX: PAD_PAGE_X + x,
    pageY: PAD_PAGE_Y + y,
    locationX: x,
    locationY: y,
  });
  const event = (id: number, at: { x: number; y: number }) => {
    const changed = touch(id, at);
    return {
      nativeEvent: {
        ...changed,
        changedTouches: [changed],
        touches: [...down].map(([i, p]) => touch(i, p)),
      },
    };
  };

  return {
    /** Finger `id` touches the pad at a spot. */
    async press(id: number, spot: Spot) {
      const first = down.size === 0;
      down.set(id, SPOT[spot]);
      if (first) await fireEvent(pad(), 'responderGrant', event(id, SPOT[spot]));
      await fireEvent(pad(), 'responderStart', event(id, SPOT[spot]));
    },
    /** Finger `id` slides to another spot without lifting. */
    async slide(id: number, spot: Spot) {
      down.set(id, SPOT[spot]);
      await fireEvent(pad(), 'responderMove', event(id, SPOT[spot]));
    },
    /** Finger `id` lifts off. */
    async lift(id: number) {
      const at = down.get(id)!;
      down.delete(id);
      await fireEvent(pad(), 'responderEnd', event(id, at));
      if (down.size === 0) await fireEvent(pad(), 'responderRelease', event(id, at));
    },
    /** The system takes the touch away (e.g. an incoming call). */
    async interrupt() {
      down.clear();
      await fireEvent(pad(), 'responderTerminate', { nativeEvent: { touches: [], changedTouches: [] } });
    },
  };
}
