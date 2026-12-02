export const MOTION_EVENT = "blackwhite-luminous-motion";
export function motionAllowed() {
  return (
    document.documentElement.dataset.luminousMotion !== "paused" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
