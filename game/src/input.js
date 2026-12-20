// input.js — keyboard, mouse-drag steering, wheel throttle and touch.
// The game reads one plain object each frame; buttons in the page (throttle,
// drop) write into the same object so every control path behaves alike.

export function createInput(canvas, hooks) {
  const keys = new Set();
  const state = {
    pitch: 0,
    bank: 0,
    throttleDelta: 0,
    brake: false,
    touchThrottle: 0,
  };
  let dragging = false;
  let dragX = 0;
  let dragY = 0;
  let dragBank = 0;
  let dragPitch = 0;

  const down = (e) => {
    const k = e.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
      e.preventDefault();
    }
    if (e.repeat) return;
    keys.add(k);
    if (k === ' ') hooks.onDrop();
    if (k === 'enter') hooks.onConfirm();
    if (k === 'c') hooks.onCamera();
    if (k === 'p' || k === 'escape') hooks.onPause();
    if (k === 'm') hooks.onMute();
    if (k === 'h' && hooks.onHelp) hooks.onHelp();
    if (['1', '2', '3'].includes(k) && hooks.onNumber) hooks.onNumber(Number(k));
  };
  const up = (e) => keys.delete(e.key.toLowerCase());
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', () => keys.clear());

  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    dragX = e.clientX;
    dragY = e.clientY;
    dragBank = 0;
    dragPitch = 0;
    canvas.setPointerCapture(e.pointerId);
    hooks.onGesture();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    dragBank = Math.max(-1, Math.min(1, (e.clientX - dragX) / 140));
    dragPitch = Math.max(-1, Math.min(1, (dragY - e.clientY) / 120));
  });
  const endDrag = () => {
    dragging = false;
    dragBank = 0;
    dragPitch = 0;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    state.throttleDelta += e.deltaY < 0 ? 0.05 : -0.05;
  }, { passive: false });

  // Called once per frame with dt; folds every device into the stick.
  function read(dt) {
    let pitch = 0;
    let bank = 0;
    if (keys.has('arrowup') || keys.has('w')) pitch += 1;
    if (keys.has('arrowdown') || keys.has('s')) pitch -= 1;
    if (keys.has('arrowright') || keys.has('d')) bank += 1;
    if (keys.has('arrowleft') || keys.has('a')) bank -= 1;
    if (dragging) {
      bank += dragBank;
      pitch += dragPitch;
    }
    state.pitch = Math.max(-1, Math.min(1, pitch));
    state.bank = Math.max(-1, Math.min(1, bank));
    state.brake = keys.has('b');
    let throttle = state.throttleDelta;
    state.throttleDelta = 0;
    if (keys.has('r') || keys.has('shift')) throttle += dt * 0.55;
    if (keys.has('f') || keys.has('control')) throttle -= dt * 0.55;
    throttle += state.touchThrottle * dt * 0.7;
    return { pitch: state.pitch, bank: state.bank, throttleDelta: throttle, brake: state.brake };
  }

  return { state, read };
}
