import type { PointerEvent } from "react";

/** Tells a `.press` button where the pointer came in, so that it fills from there. */
export const fill = {
  onPointerEnter(e: PointerEvent<HTMLElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--mx", `${e.clientX - box.left}px`);
    e.currentTarget.style.setProperty("--my", `${e.clientY - box.top}px`);
  },
};
