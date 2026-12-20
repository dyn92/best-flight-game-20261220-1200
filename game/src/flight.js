// flight.js — the aeroplane: throttle, pitch, bank-to-turn, stall, fuel,
// wind and damage. Arcade-honest: speed is earned with throttle and height,
// turns come from banking, and flying too slowly drops the nose.

import { PLANE, WORLD, clamp, lerp, wrapAngle } from './config.js';
import { heightAt, onRunway } from './world.js';

export function newPlane() {
  return {
    x: PLANE.start.x,
    y: PLANE.start.y,
    z: PLANE.start.z,
    heading: PLANE.startHeading,
    pitch: 0.02,
    bank: 0,
    speed: PLANE.startSpeed,
    throttle: PLANE.startThrottle,
    vy: 0,
    fuel: PLANE.startFuel,
    hull: PLANE.startHull,
    stalled: false,
    braking: false,
    invuln: 0,
    shake: 0,
    propAngle: 0,
    landed: false,
  };
}

export const forwardOf = (heading) => ({ x: Math.sin(heading), z: Math.cos(heading) });
export const rightOf = (heading) => ({ x: Math.cos(heading), z: -Math.sin(heading) });

// input: { pitch: -1..1 (1 = climb), bank: -1..1 (1 = bank right),
//          throttleDelta, brake }
export function stepPlane(plane, input, dt, wind) {
  if (plane.landed) {
    plane.speed = Math.max(0, plane.speed - 22 * dt);
    const f = forwardOf(plane.heading);
    plane.x += f.x * plane.speed * dt;
    plane.z += f.z * plane.speed * dt;
    plane.propAngle += dt * (4 + plane.throttle * 30);
    return;
  }

  plane.throttle = clamp(plane.throttle + input.throttleDelta, 0, 1);
  plane.braking = input.brake;

  // Bank toward the stick, ease back to level when released.
  const bankTarget = input.bank * PLANE.maxBank;
  const bankStep = PLANE.bankRate * dt;
  plane.bank += clamp(bankTarget - plane.bank, -bankStep, bankStep);
  if (input.bank === 0) plane.bank = lerp(plane.bank, 0, Math.min(1, dt * 1.6));

  // Pitch toward the stick; a stalled wing forces the nose down.
  plane.stalled = plane.speed < PLANE.stallSpeed;
  const pitchTarget = plane.stalled
    ? -0.38
    : clamp(input.pitch, -1, 1) * PLANE.maxPitch;
  const pitchStep = PLANE.pitchRate * dt;
  plane.pitch += clamp(pitchTarget - plane.pitch, -pitchStep, pitchStep);
  if (input.pitch === 0 && !plane.stalled) {
    plane.pitch = lerp(plane.pitch, 0.01, Math.min(1, dt * 1.1));
  }

  // Turning comes from banking, and bites harder at speed.
  const turnAuthority = clamp(plane.speed / 55, 0.35, 1.25);
  plane.heading = wrapAngle(
    plane.heading + Math.sin(plane.bank) * PLANE.turnRate * turnAuthority * dt,
  );

  // Speed: throttle sets the target, climbing bleeds it, diving feeds it,
  // the air brake dumps it. No fuel, no thrust — glide home or ditch.
  const thrust = plane.fuel > 0 ? plane.throttle : 0;
  let target = 16 + thrust * (PLANE.maxSpeed - 16);
  target -= Math.sin(plane.pitch) * 34;
  if (plane.braking) target *= 0.55;
  const accel = target > plane.speed ? 7.5 : 11;
  plane.speed += clamp(target - plane.speed, -accel * dt, accel * dt);
  plane.speed = clamp(plane.speed, PLANE.minSpeed, PLANE.maxSpeed + 18);

  // Vertical: flight path from pitch, minus sink when slow or banked hard.
  const lift = clamp((plane.speed - 18) / 30, 0, 1);
  const bankSink = Math.abs(Math.sin(plane.bank)) * 3.2;
  plane.vy = Math.sin(plane.pitch) * plane.speed * lift - (1 - lift) * 9 - bankSink;
  // Ground effect: the wing floats in the last metres, so a flare settles
  // her on instead of dropping her. Only with the nose near level.
  const clearance = plane.y - heightAt(plane.x, plane.z);
  if (clearance < 32 && plane.pitch > -0.16 && plane.vy < 0) {
    plane.vy = Math.max(plane.vy, -2.6 - clearance * 0.22);
  }

  const f = forwardOf(plane.heading);
  const groundSpeed = Math.cos(plane.pitch) * plane.speed;
  plane.x += (f.x * groundSpeed + wind.x) * dt;
  plane.z += (f.z * groundSpeed + wind.z) * dt;
  plane.y += plane.vy * dt;
  plane.y = Math.min(plane.y, WORLD.ceiling);
  if (plane.y >= WORLD.ceiling) plane.pitch = Math.min(plane.pitch, 0);

  if (plane.fuel > 0) {
    plane.fuel = Math.max(
      0,
      plane.fuel - (PLANE.fuelBurnIdle + thrust * PLANE.fuelBurnFull) * dt,
    );
  }
  plane.invuln = Math.max(0, plane.invuln - dt);
  plane.shake = Math.max(0, plane.shake - dt * 2.2);
  plane.propAngle += dt * (10 + thrust * 90);
}

// What the ground does to the plane this frame: 'flying', 'landed',
// 'rough' (survivable arrival, hull damage) or 'crashed'.
export function groundContact(plane) {
  const ground = heightAt(plane.x, plane.z);
  const clearance = plane.y - ground;
  if (clearance > 3) return { kind: 'flying', clearance, ground };
  const aligned = Math.abs(wrapAngle(plane.heading - WORLD.runway.heading)) < 0.55 ||
    Math.abs(wrapAngle(plane.heading - WORLD.runway.heading - Math.PI)) < 0.55;
  if (onRunway(plane.x, plane.z, 6) && aligned) {
    if (plane.speed <= 55 && plane.vy >= -10 && Math.abs(plane.bank) < 0.4) {
      return { kind: 'landed', clearance, ground, smooth: plane.vy >= -3.5 && plane.speed <= 44 };
    }
    if (plane.speed <= 72 && plane.vy >= -16) {
      return { kind: 'rough', clearance, ground };
    }
    return { kind: 'crashed', clearance, ground, reason: 'You hit the strip too fast and too hard.' };
  }
  // A gentle arrival on the grass beside the strip, or an overrun past its
  // end, is a rough landing — bent, not buried.
  if (ground >= 2 && plane.speed <= 52 && plane.vy >= -8 && Math.abs(plane.bank) < 0.4) {
    return { kind: 'rough', clearance, ground, offStrip: true };
  }
  if (ground < 2 && plane.speed <= 40 && plane.vy >= -6) {
    return { kind: 'crashed', clearance, ground, reason: 'A gentle ditching — the courier swims home.' };
  }
  return {
    kind: 'crashed',
    clearance,
    ground,
    reason: ground < 2 ? 'You flew into the sea.' : 'You flew into the island.',
  };
}

export function damage(plane, amount) {
  if (plane.invuln > 0) return false;
  plane.hull = Math.max(0, plane.hull - amount);
  plane.invuln = 1.6;
  plane.shake = 1;
  return true;
}

// Wind components relative to the nose, for the HUD and for landing
// judgement: headwind is the part of the wind blowing against the
// direction of travel (positive slows the groundspeed and shortens the
// landing roll), crosswind is the part pushing her sideways off the
// centreline (positive pushes right). Both in metres per second.
export function windComponents(plane, wind) {
  const f = forwardOf(plane.heading);
  const r = rightOf(plane.heading);
  return {
    headwind: -(wind.x * f.x + wind.z * f.z),
    crosswind: wind.x * r.x + wind.z * r.z,
  };
}

// Groundspeed along the heading: airspeed plus whatever the wind adds
// or steals. This is the number that decides how much strip the landing
// roll eats, and why a headwind landing feels like cheating.
export function groundSpeedOf(plane, wind) {
  const { headwind } = windComponents(plane, wind);
  return Math.cos(plane.pitch) * plane.speed - headwind;
}

// Crab angle, in radians, that cancels the crosswind: point the nose
// this far into the wind and the ground track stays straight. Capped so
// a storm gust never asks for a sideways aeroplane.
export function crabAngle(plane, wind) {
  const { crosswind } = windComponents(plane, wind);
  const ratio = clamp(crosswind / Math.max(plane.speed, 20), -0.45, 0.45);
  return -Math.asin(ratio);
}

// A plain-words landing verdict from the numbers at touchdown, used by
// the debrief so the pilot learns why a landing scored what it did.
export function landingVerdict(plane, wind) {
  const { headwind, crosswind } = windComponents(plane, wind);
  const notes = [];
  if (plane.vy >= -2) notes.push('kissed the strip');
  else if (plane.vy >= -5) notes.push('firm but fair');
  else notes.push('arrived like a dropped piano');
  if (Math.abs(crosswind) > 6) notes.push('in a hard crosswind');
  else if (Math.abs(crosswind) > 3) notes.push('with a crosswind to mind');
  if (headwind > 5) notes.push('helped by a headwind');
  if (headwind < -3) notes.push('despite a tailwind');
  if (Math.abs(plane.bank) > 0.22) notes.push('one wheel first');
  return notes.join(', ');
}
