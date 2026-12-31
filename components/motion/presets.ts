/** Shared motion tokens for the admin side. Keep motion subtle and short. */
export const MOTION = {
  fast: 0.15,
  base: 0.25,
  slow: 0.4,
  /** Delay between siblings in a staggered group. */
  stagger: 0.06,
  /** Entrance rise distance in px. */
  rise: 8,
  /** Expo-out feel, same family as the top loading bar. */
  ease: [0.22, 1, 0.36, 1] as [number, number, number, number],
} as const;
