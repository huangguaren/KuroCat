import type { TailKeyMode } from '../catEngine';

/** All three appearances consume this same action state. */
export type LovebirdStyle = '2d' | '3d' | 'realistic3d';
export type BirdSide = 'L' | 'R';

export interface BirdPlanePoint {
  x: number;
  z: number;
}

/**
 * The bird faces +Z (towards the viewer). Its anatomical right is therefore -X,
 * which is also where the existing desk mouse lives. Feet are independent from
 * wings: using the mouse never reserves or displaces a typing foot.
 */
export const ANATOMICAL_RIGHT_X = -1;

export function normalizeLovebirdStyle(value: unknown): LovebirdStyle {
  return value === '2d' || value === 'realistic3d' ? value : '3d';
}

/** Select by real keyboard-plane distance, not by a hard-coded left/right half. */
export function selectNearestFoot(
  key: BirdPlanePoint,
  leftFoot: BirdPlanePoint,
  rightFoot: BirdPlanePoint,
  previous: BirdSide | null = null,
): BirdSide {
  const dl = (key.x - leftFoot.x) ** 2 + (key.z - leftFoot.z) ** 2;
  const dr = (key.x - rightFoot.x) ** 2 + (key.z - rightFoot.z) ** 2;
  // Keep the previous foot on near-ties. This prevents rapid side flicker around
  // the centre column while still allowing an explicitly closer foot to win.
  const tieSlack = 0.0025;
  if (previous && Math.abs(dl - dr) <= tieSlack) return previous;
  return dl < dr ? 'L' : 'R';
}

/** Tail-key settings are retained as stored configuration, but routed to a beak peck. */
export function shouldPeckKey(
  keyId: string,
  mode: TailKeyMode,
  customKeyIds: ReadonlySet<string>,
  isRightEdgeKey: boolean,
  crossMood: boolean,
): boolean {
  if (mode === 'off' || crossMood) return false;
  if (mode === 'custom') return customKeyIds.has(keyId);
  if (mode === 'edge') return isRightEdgeKey;
  // Cat-facing layouts mirror the keyboard horizontally, so the old screen-edge
  // heuristic can classify ordinary letters as tail keys. Smart bird mode is
  // deliberately limited to the two explicit action keys.
  return keyId === 'space' || keyId === 'enter';
}
