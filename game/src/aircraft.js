// aircraft.js — drawing the courier plane herself: a cream-and-coral
// high-wing monoplane seen from the chase camera, banking with the stick,
// control surfaces deflecting, nav lights blinking, propeller a blur disc.
// The cockpit view draws her nose and canopy frame instead.
//
// Everything here is pure presentation: given the flight state, a screen
// position and a scale, paint the plane. No physics, no input handling —
// the stick object is only read so the ailerons and elevator can answer
// the pilot visually.

const CREAM = '#f7ead2';
const CORAL = '#e4572e';
const TEAL = '#14666e';
const DARK = '#26313a';
const SUN = '#ffd166';

// Fill a closed polygon through `points` ([x, y] pairs, plane-local units
// already scaled by the caller) with a colour or gradient.
function poly(ctx, points, fill) {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

// plane: flight state; cx, cy: where her centre sits on screen; scale: px.
export function drawAircraft(ctx, plane, cx, cy, scale, time, stick) {
  ctx.save();
  ctx.translate(cx, cy);
  // The drawing banks almost as far as the plane does; holding back that
  // last fraction keeps her readable at steep angles.
  ctx.rotate(plane.bank * 0.92);
  const s = scale;
  const gearDown = plane.y < 190 || plane.speed < 46;

  // Main wing, behind the fuselage, tips swept slightly back.
  poly(ctx, [
    [-2.55 * s, -0.28 * s], [-0.32 * s, -0.52 * s], [0.32 * s, -0.52 * s],
    [2.55 * s, -0.28 * s], [2.42 * s, 0.02 * s], [0.3 * s, -0.1 * s],
    [-0.3 * s, -0.1 * s], [-2.42 * s, 0.02 * s],
  ], CREAM);
  // Coral wing bands and ailerons that answer the stick: left and right
  // surfaces deflect in opposite directions, as they should.
  poly(ctx, [[-2.55 * s, -0.28 * s], [-1.95 * s, -0.34 * s], [-1.9 * s, -0.04 * s], [-2.42 * s, 0.02 * s]], CORAL);
  poly(ctx, [[2.55 * s, -0.28 * s], [1.95 * s, -0.34 * s], [1.9 * s, -0.04 * s], [2.42 * s, 0.02 * s]], CORAL);
  const ail = stick.bank * 0.09 * s;
  poly(ctx, [[-1.85 * s, -0.05 * s], [-0.7 * s, -0.12 * s], [-0.7 * s, 0.02 * s + ail], [-1.85 * s, 0.05 * s + ail]], TEAL);
  poly(ctx, [[1.85 * s, -0.05 * s], [0.7 * s, -0.12 * s], [0.7 * s, 0.02 * s - ail], [1.85 * s, 0.05 * s - ail]], TEAL);
  // Wing struts down to the fuselage.
  ctx.strokeStyle = DARK;
  ctx.lineWidth = 0.045 * s;
  ctx.beginPath();
  ctx.moveTo(-1.25 * s, -0.18 * s); ctx.lineTo(-0.24 * s, 0.34 * s);
  ctx.moveTo(1.25 * s, -0.18 * s); ctx.lineTo(0.24 * s, 0.34 * s);
  ctx.stroke();

  // Tailplane and elevator, deflecting with pitch input.
  const elev = stick.pitch * 0.08 * s;
  poly(ctx, [
    [-0.95 * s, 0.62 * s], [-0.14 * s, 0.5 * s], [0.14 * s, 0.5 * s],
    [0.95 * s, 0.62 * s], [0.88 * s, 0.78 * s + elev], [-0.88 * s, 0.78 * s + elev],
  ], CREAM);
  poly(ctx, [[-0.95 * s, 0.62 * s], [-0.62 * s, 0.58 * s], [-0.6 * s, 0.76 * s + elev], [-0.88 * s, 0.78 * s + elev]], CORAL);
  poly(ctx, [[0.95 * s, 0.62 * s], [0.62 * s, 0.58 * s], [0.6 * s, 0.76 * s + elev], [0.88 * s, 0.78 * s + elev]], CORAL);

  // Fuselage: a tapered body from tail (near us) to the engine cowling,
  // shaded across its width so it reads as round rather than flat.
  const body = ctx.createLinearGradient(-0.42 * s, 0, 0.42 * s, 0);
  body.addColorStop(0, '#d9c39c');
  body.addColorStop(0.45, CREAM);
  body.addColorStop(1, '#cbb086');
  poly(ctx, [
    [-0.16 * s, 0.78 * s], [-0.4 * s, 0.05 * s], [-0.34 * s, -0.62 * s],
    [-0.2 * s, -1.02 * s], [0.2 * s, -1.02 * s], [0.34 * s, -0.62 * s],
    [0.4 * s, 0.05 * s], [0.16 * s, 0.78 * s],
  ], body);
  // Coral cheatline along the body.
  poly(ctx, [[-0.39 * s, 0.02 * s], [0.39 * s, 0.02 * s], [0.35 * s, 0.2 * s], [-0.35 * s, 0.2 * s]], CORAL);

  // Canopy glass with a dawn glint.
  const glass = ctx.createLinearGradient(0, -0.85 * s, 0, -0.3 * s);
  glass.addColorStop(0, '#bfe6ef');
  glass.addColorStop(0.55, '#3d7f96');
  glass.addColorStop(1, '#1d4b5c');
  ctx.beginPath();
  ctx.ellipse(0, -0.52 * s, 0.27 * s, 0.34 * s, 0, 0, Math.PI * 2);
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(-0.1 * s, -0.66 * s, 0.09 * s, 0.16 * s, -0.4, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fill();

  // Vertical fin with the courier sun badge and a rudder.
  poly(ctx, [
    [-0.07 * s, 0.82 * s], [-0.06 * s, 0.18 * s], [0.1 * s, 0.05 * s],
    [0.16 * s, 0.5 * s], [0.14 * s, 0.82 * s],
  ], CORAL);
  ctx.beginPath();
  ctx.arc(0.03 * s, 0.34 * s, 0.085 * s, 0, Math.PI * 2);
  ctx.fillStyle = SUN;
  ctx.fill();

  // Engine cowling and the blurred propeller disc ahead of her. The disc
  // brightens with throttle, and a single darker blade line sweeps across
  // it so the spin stays visible at low power.
  ctx.beginPath();
  ctx.ellipse(0, -1.04 * s, 0.24 * s, 0.13 * s, 0, 0, Math.PI * 2);
  ctx.fillStyle = TEAL;
  ctx.fill();
  ctx.save();
  ctx.globalAlpha = 0.16 + plane.throttle * 0.14;
  ctx.beginPath();
  ctx.ellipse(0, -1.12 * s, 0.78 * s, 0.2 * s, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#e8f2f4';
  ctx.fill();
  ctx.restore();
  const blade = Math.sin(plane.propAngle) * 0.72 * s;
  ctx.strokeStyle = 'rgba(38,49,58,0.55)';
  ctx.lineWidth = 0.05 * s;
  ctx.beginPath();
  ctx.moveTo(-blade, -1.12 * s);
  ctx.lineTo(blade, -1.12 * s);
  ctx.stroke();

  // Landing gear when slow or low: legs and spatted wheels. It tucks away
  // in cruise so the silhouette stays clean.
  if (gearDown) {
    ctx.strokeStyle = DARK;
    ctx.lineWidth = 0.05 * s;
    ctx.beginPath();
    ctx.moveTo(-0.3 * s, 0.3 * s); ctx.lineTo(-0.52 * s, 0.72 * s);
    ctx.moveTo(0.3 * s, 0.3 * s); ctx.lineTo(0.52 * s, 0.72 * s);
    ctx.stroke();
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * 0.54 * s, 0.8 * s, 0.11 * s, 0.17 * s, 0, 0, Math.PI * 2);
      ctx.fillStyle = DARK;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(side * 0.54 * s, 0.76 * s, 0.07 * s, 0.1 * s, 0, 0, Math.PI * 2);
      ctx.fillStyle = CORAL;
      ctx.fill();
    }
  }

  // Navigation lights: red port, green starboard, white strobe on the
  // tail. Each lamp gets a soft halo so it still reads at dawn distance.
  const blink = Math.sin(time * 5.2) > 0.55;
  const light = (x, y, colour, r) => {
    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.beginPath();
    ctx.arc(x, y, r * 2.1, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.fill();
  };
  light(-2.52 * s, -0.14 * s, '#ff4b3e', 0.055 * s);
  light(2.52 * s, -0.14 * s, '#37e08b', 0.055 * s);
  if (blink) light(0, 0.84 * s, '#ffffff', 0.06 * s);
  ctx.restore();
}

// Cockpit view: canopy frame, nose and prop blur. The instrument panel is
// drawn by hud.js, larger in this view.
export function drawCockpitFrame(ctx, plane, w, h) {
  ctx.save();
  ctx.translate(w / 2, h / 2);
  // The nose rolls with the plane, but only part-way: the pilot's head
  // compensates, and a full roll here would be seasick-making.
  ctx.rotate(plane.bank * 0.35);
  // Nose and cowling low in the frame.
  const nose = ctx.createLinearGradient(0, h * 0.08, 0, h * 0.42);
  nose.addColorStop(0, TEAL);
  nose.addColorStop(1, '#0d454e');
  poly(ctx, [
    [-w * 0.062, h * 0.42], [-w * 0.04, h * 0.19], [0, h * 0.155],
    [w * 0.04, h * 0.19], [w * 0.062, h * 0.42],
  ], nose);
  poly(ctx, [[-w * 0.052, h * 0.32], [w * 0.052, h * 0.32], [w * 0.058, h * 0.375], [-w * 0.058, h * 0.375]], CORAL);
  // Propeller blur arc, brightening with throttle like the chase view.
  ctx.save();
  ctx.globalAlpha = 0.13 + plane.throttle * 0.12;
  ctx.beginPath();
  ctx.ellipse(0, h * 0.12, w * 0.17, h * 0.045, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#eef6f8';
  ctx.fill();
  ctx.restore();
  ctx.restore();

  // Canopy pillars and header, fixed to the screen.
  ctx.fillStyle = 'rgba(24,34,42,0.92)';
  poly(ctx, [[0, 0], [w * 0.045, 0], [w * 0.11, h], [0, h]], 'rgba(24,34,42,0.88)');
  poly(ctx, [[w, 0], [w * 0.955, 0], [w * 0.89, h], [w, h]], 'rgba(24,34,42,0.88)');
  ctx.fillRect(0, 0, w, h * 0.035);
  // Centre reticle the pilot aims the crate with: ring, ticks, and a
  // small centre dot for the exact aim point.
  ctx.strokeStyle = 'rgba(255,209,102,0.9)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 16, 0, Math.PI * 2);
  ctx.moveTo(w / 2 - 30, h / 2); ctx.lineTo(w / 2 - 20, h / 2);
  ctx.moveTo(w / 2 + 20, h / 2); ctx.lineTo(w / 2 + 30, h / 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,209,102,0.9)';
  ctx.fill();
}
