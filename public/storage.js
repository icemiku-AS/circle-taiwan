// The browser's storage, or null when site data is blocked: just reading window.localStorage throws then, and the game has to
// carry on without remembering anything. Used as the default store of every module that saves something on the device.
export const localStore = () => {
  try { return globalThis.localStorage ?? null; } catch { return null; }
};
