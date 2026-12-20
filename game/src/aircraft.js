// Dawn Courier — painting the aeroplane.
//
// Two views of the same machine: from behind, where the whole cream-
// and-coral high-wing monoplane is visible banking with the stick, and
// from the pilot's seat, where only the nose, prop blur and canopy
// frame remain. Nothing here flies the plane; the painters read the
// flight state and the stick purely so the control surfaces, lights
// and propeller can answer what the pilot is doing.

// The courier's livery, named once so both views agree on it.
const LIVERY = {
  bodywork: '#f7ead2',
  accent: '#e4572e',
  deep: '#14666e',
  ink: '#26313a',
  badge: '#ffd166',
};

const FULL_TURN = Math.PI * 2;

// ---- shape vocabulary ---------------------------------------------------
// Coordinates for the chase view are given in "plane units" — roughly
// metres, origin at the fuselage centre, nose toward negative y — and
// scaled to pixels by the caller-supplied factor.

function paintPolygon(pen, corners, paint) {
  pen.fillStyle = paint;
  pen.beginPath();
  pen.moveTo(corners[0][0], corners[0][1]);
  for (let i = 1; i < corners.length; i++) {
    pen.lineTo(corners[i][0], corners[i][1]);
  }
  pen.closePath();
  pen.fill();
}

// Scale a list of [x, y] plane-unit points into screen pixels.
function inPixels(points, factor) {
  return points.map(([x, y]) => [x * factor, y * factor]);
}

function paintOval(pen, cx, cy, rx, ry, paint, tilt = 0) {
  pen.fillStyle = paint;
  pen.beginPath();
  pen.ellipse(cx, cy, rx, ry, tilt, 0, FULL_TURN);
  pen.fill();
}

// Stroke independent segments given as [[x0, y0, x1, y1], ...] in pixels.
function paintSegments(pen, segments, paint, thickness) {
  pen.strokeStyle = paint;
  pen.lineWidth = thickness;
  pen.beginPath();
  for (const [x0, y0, x1, y1] of segments) {
    pen.moveTo(x0, y0);
    pen.lineTo(x1, y1);
  }
  pen.stroke();
}

// A navigation lamp: bright core inside a soft halo, so it still reads
// against a bright dawn sky.
function paintLamp(pen, cx, cy, colour, radius) {
  pen.save();
  pen.globalAlpha = 0.28;
  paintOval(pen, cx, cy, radius * 2.1, radius * 2.1, colour);
  pen.restore();
  paintOval(pen, cx, cy, radius, radius, colour);
}

// ---- chase view ---------------------------------------------------------

/**
 * Draw the plane centred at (centreX, centreY) with `pixelsPerUnit`
 * setting her size. `input` is the stick, read only to deflect the
 * ailerons and elevator.
 */
export function drawAircraft(pen, craft, centreX, centreY, pixelsPerUnit, elapsed, input) {
  const u = pixelsPerUnit;
  const shape = (points, paint) => paintPolygon(pen, inPixels(points, u), paint);
  const segments = (list, paint, thickness) =>
    paintSegments(pen, list.map(([x0, y0, x1, y1]) => [x0 * u, y0 * u, x1 * u, y1 * u]), paint, thickness);

  pen.save();
  pen.translate(centreX, centreY);
  // She banks with the flight model, held back a fraction so the
  // silhouette stays readable at steep angles.
  pen.rotate(craft.bank * 0.92);

  // Main wing first — everything else overlaps it. Tips sweep back.
  shape([
    [-2.55, -0.28], [-0.32, -0.52], [0.32, -0.52], [2.55, -0.28],
    [2.42, 0.02], [0.3, -0.1], [-0.3, -0.1], [-2.42, 0.02],
  ], LIVERY.bodywork);

  // Coral tip bands, mirrored.
  for (const side of [-1, 1]) {
    shape([
      [side * 2.55, -0.28], [side * 1.95, -0.34],
      [side * 1.9, -0.04], [side * 2.42, 0.02],
    ], LIVERY.accent);
  }

  // Ailerons deflect against each other, as the real surfaces do.
  const aileronThrow = input.bank * 0.09;
  shape([[-1.85, -0.05], [-0.7, -0.12], [-0.7, 0.02 + aileronThrow], [-1.85, 0.05 + aileronThrow]], LIVERY.deep);
  shape([[1.85, -0.05], [0.7, -0.12], [0.7, 0.02 - aileronThrow], [1.85, 0.05 - aileronThrow]], LIVERY.deep);

  // Struts from wing down to fuselage.
  segments([
    [-1.25, -0.18, -0.24, 0.34],
    [1.25, -0.18, 0.24, 0.34],
  ], LIVERY.ink, 0.045 * u);

  // Tailplane, its trailing edge hinged by the elevator input.
  const elevatorThrow = input.pitch * 0.08;
  shape([
    [-0.95, 0.62], [-0.14, 0.5], [0.14, 0.5], [0.95, 0.62],
    [0.88, 0.78 + elevatorThrow], [-0.88, 0.78 + elevatorThrow],
  ], LIVERY.bodywork);
  for (const side of [-1, 1]) {
    shape([
      [side * 0.95, 0.62], [side * 0.62, 0.58],
      [side * 0.6, 0.76 + elevatorThrow], [side * 0.88, 0.78 + elevatorThrow],
    ], LIVERY.accent);
  }

  // Fuselage, shaded across its width so it reads as a rounded body
  // rather than a flat cut-out.
  const fuselageShade = pen.createLinearGradient(-0.42 * u, 0, 0.42 * u, 0);
  fuselageShade.addColorStop(0, '#d9c39c');
  fuselageShade.addColorStop(0.45, LIVERY.bodywork);
  fuselageShade.addColorStop(1, '#cbb086');
  shape([
    [-0.16, 0.78], [-0.4, 0.05], [-0.34, -0.62], [-0.2, -1.02],
    [0.2, -1.02], [0.34, -0.62], [0.4, 0.05], [0.16, 0.78],
  ], fuselageShade);

  // Coral cheatline around the cabin.
  shape([[-0.39, 0.02], [0.39, 0.02], [0.35, 0.2], [-0.35, 0.2]], LIVERY.accent);

  // Canopy glass, darker toward the sill, with a dawn glint.
  const glassShade = pen.createLinearGradient(0, -0.85 * u, 0, -0.3 * u);
  glassShade.addColorStop(0, '#bfe6ef');
  glassShade.addColorStop(0.55, '#3d7f96');
  glassShade.addColorStop(1, '#1d4b5c');
  paintOval(pen, 0, -0.52 * u, 0.27 * u, 0.34 * u, glassShade);
  paintOval(pen, -0.1 * u, -0.66 * u, 0.09 * u, 0.16 * u, 'rgba(255,255,255,0.65)', -0.4);

  // Fin and rudder, carrying the courier's sun badge.
  shape([
    [-0.07, 0.82], [-0.06, 0.18], [0.1, 0.05], [0.16, 0.5], [0.14, 0.82],
  ], LIVERY.accent);
  paintOval(pen, 0.03 * u, 0.34 * u, 0.085 * u, 0.085 * u, LIVERY.badge);

  // Cowling, then the propeller as a translucent disc that brightens
  // with throttle. One darker blade line sweeps across it so the spin
  // is still visible at low power.
  paintOval(pen, 0, -1.04 * u, 0.24 * u, 0.13 * u, LIVERY.deep);
  pen.save();
  pen.globalAlpha = 0.16 + craft.throttle * 0.14;
  paintOval(pen, 0, -1.12 * u, 0.78 * u, 0.2 * u, '#e8f2f4');
  pen.restore();
  const bladeReach = Math.sin(craft.propAngle) * 0.72;
  segments([[-bladeReach, -1.12, bladeReach, -1.12]], 'rgba(38,49,58,0.55)', 0.05 * u);

  // Gear comes down when she is slow or low and tucks away in cruise.
  if (craft.y < 190 || craft.speed < 46) {
    segments([
      [-0.3, 0.3, -0.52, 0.72],
      [0.3, 0.3, 0.52, 0.72],
    ], LIVERY.ink, 0.05 * u);
    for (const side of [-1, 1]) {
      paintOval(pen, side * 0.54 * u, 0.8 * u, 0.11 * u, 0.17 * u, LIVERY.ink);
      paintOval(pen, side * 0.54 * u, 0.76 * u, 0.07 * u, 0.1 * u, LIVERY.accent);
    }
  }

  // Red to port, green to starboard, white strobe on the tail.
  paintLamp(pen, -2.52 * u, -0.14 * u, '#ff4b3e', 0.055 * u);
  paintLamp(pen, 2.52 * u, -0.14 * u, '#37e08b', 0.055 * u);
  if (Math.sin(elapsed * 5.2) > 0.55) {
    paintLamp(pen, 0, 0.84 * u, '#ffffff', 0.06 * u);
  }

  pen.restore();
}

// ---- cockpit view -------------------------------------------------------

/**
 * From the pilot's seat: nose and prop blur low in the frame, canopy
 * pillars fixed to the screen, and the aiming reticle. The instrument
 * panel itself belongs to the HUD.
 */
export function drawCockpitFrame(pen, craft, viewWidth, viewHeight) {
  const w = viewWidth;
  const h = viewHeight;

  pen.save();
  pen.translate(w / 2, h / 2);
  // The nose rolls only part-way with the plane — the pilot's head
  // compensates, and a full roll here would be seasick-making.
  pen.rotate(craft.bank * 0.35);

  const noseShade = pen.createLinearGradient(0, h * 0.08, 0, h * 0.42);
  noseShade.addColorStop(0, LIVERY.deep);
  noseShade.addColorStop(1, '#0d454e');
  paintPolygon(pen, [
    [-w * 0.062, h * 0.42], [-w * 0.04, h * 0.19], [0, h * 0.155],
    [w * 0.04, h * 0.19], [w * 0.062, h * 0.42],
  ], noseShade);
  paintPolygon(pen, [
    [-w * 0.052, h * 0.32], [w * 0.052, h * 0.32],
    [w * 0.058, h * 0.375], [-w * 0.058, h * 0.375],
  ], LIVERY.accent);

  // Prop blur ahead of the cowling, brightening with throttle.
  pen.save();
  pen.globalAlpha = 0.13 + craft.throttle * 0.12;
  paintOval(pen, 0, h * 0.12, w * 0.17, h * 0.045, '#eef6f8');
  pen.restore();
  pen.restore();

  // Canopy pillars and header, fixed to the screen while the world
  // rolls behind them.
  const framePaint = 'rgba(24,34,42,0.88)';
  paintPolygon(pen, [[0, 0], [w * 0.045, 0], [w * 0.11, h], [0, h]], framePaint);
  paintPolygon(pen, [[w, 0], [w * 0.955, 0], [w * 0.89, h], [w, h]], framePaint);
  pen.fillStyle = framePaint;
  pen.fillRect(0, 0, w, h * 0.035);

  // Reticle the pilot aims the crate drop with: ring, side ticks and a
  // centre dot marking the exact aim point.
  pen.strokeStyle = 'rgba(255,209,102,0.9)';
  pen.lineWidth = 2;
  pen.beginPath();
  pen.arc(w / 2, h / 2, 16, 0, FULL_TURN);
  pen.moveTo(w / 2 - 30, h / 2);
  pen.lineTo(w / 2 - 20, h / 2);
  pen.moveTo(w / 2 + 20, h / 2);
  pen.lineTo(w / 2 + 30, h / 2);
  pen.stroke();
  paintOval(pen, w / 2, h / 2, 2.2, 2.2, 'rgba(255,209,102,0.9)');
}
