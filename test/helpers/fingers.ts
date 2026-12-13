// Plays multi-finger touches on the D-pad the way React Native delivers them:
// first finger down = responderGrant + responderStart, more fingers = responderStart,
// moves = responderMove, a finger up = responderEnd, last finger up = responderRelease.

import { fireEvent, screen } from '@testing-library/react-native';
import { CELL } from '../../src/components/DPad';
import type { Arrow } from '../../src/hooks/useRobotController';

// Where the pad sits on the page. Touches carry page coordinates, like on a phone.
const PAD_PAGE_X = 30;
const PAD_PAGE_Y = 500;

/** The middle of each D-pad button, in pad coordinates, for a pad made of `cell`-sized cells. */
export const spots = (cell = CELL): Record<Arrow | 'center' | 'corner' | 'offPad', { x: number; y: number }> => ({
  up: { x: cell * 1.5, y: cell * 0.5 },
  left: { x: cell * 0.5, y: cell * 1.5 },
  center: { x: cell * 1.5, y: cell * 1.5 },
  right: { x: cell * 2.5, y: cell * 1.5 },
  down: { x: cell * 1.5, y: cell * 2.5 },
  corner: { x: cell * 0.5, y: cell * 0.5 },
  offPad: { x: cell * 5, y: -cell },
});

/** The middle of each button on a standard-size pad. */
export const SPOT = spots();

type Spot = keyof typeof SPOT;

/** Fingers on the D-pad. Pass `cell` if the pad was drawn smaller than standard. */
export function fingers(cell = CELL) {
  const SPOT = spots(cell);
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
