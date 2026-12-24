// Which theme each space wears on this device: the one picked for that space, or else the usual one.

const USUAL = 'heartmap-theme', NOW = 'heartmap-look-now', own = (space) => `heartmap-look:${space}`;
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* private mode */ } };

export const usualLook = () => get(USUAL);
export const ownLook = (space) => (space ? get(own(space)) : null);
export const lookOf = (space) => ownLook(space) || usualLook();
export const setUsual = (theme) => put(USUAL, theme);
/** `theme` null: the space goes back to the usual one. */
export const setOwn = (space, theme) => put(own(space), theme);
/** What was on screen last, to start with it before the app knows which space it opens. */
export const lastLook = () => get(NOW) || usualLook();
export const keepLook = (theme) => put(NOW, theme);
