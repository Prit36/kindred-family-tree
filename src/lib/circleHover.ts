import { useSyncExternalStore } from 'react';

/**
 * The home pointed at in the circle, on the map or in its list. Kept outside React's
 * state so that moving the pointer draws again only the home left and the one reached,
 * not a map and a list of hundreds.
 */
let hovered: string | null = null;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function hoverHome(id: string | null) {
  if (id === hovered) return;
  hovered = id;
  for (const listener of listeners) listener();
}

export const useHoveredHome = () => useSyncExternalStore(subscribe, () => hovered);

/** Whether this home is the one pointed at. */
export const useIsHovered = (id: string | null) => useSyncExternalStore(subscribe, () => id !== null && hovered === id);
