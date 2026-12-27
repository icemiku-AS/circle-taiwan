// Install only for the drawing test. Other maps exercise the fallback without Path2D.
export function mockPath2D(t) {
  if (globalThis.Path2D != null) return;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Path2D');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'Path2D', previous);
    else delete globalThis.Path2D;
  });
  globalThis.Path2D = class {
    moveTo() {}
    lineTo() {}
    closePath() {}
  };
}
