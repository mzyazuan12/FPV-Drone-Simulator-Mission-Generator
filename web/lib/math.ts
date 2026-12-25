export const clamp = (x: number, low = 0, high = 1) => Math.min(high, Math.max(low, x));
export const mix = (a: number, b: number, w: number) => a + (b - a) * w;

/** 0 before `from`, 1 after `to`, and smooth between them. */
export const ramp = (from: number, to: number, x: number) => {
  const w = clamp((x - from) / (to - from));
  return w * w * (3 - 2 * w);
};

/** How far to move toward a target in `dt` seconds so that the frame rate makes no difference. */
export const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
