// shots.js — deterministic scenes for screenshots (?shot=flight|cockpit|
// cargo|debrief). Each stages a real game state through the same sortie
// builder the game uses, then freezes it: the game's own renders, arranged
// at a readable moment — never edited images.

export function stageShot(state, kind) {
  const { plane, sortie } = state;
  state.frozen = true;
  state.time = 74.6;
  state.camHeading = plane.heading;
  state.camPitch = 0;

  if (kind === 'flight') {
    // Banking toward the first golden ring over the lagoon, one ring
    // already threaded, drones and balloons on the course.
    Object.assign(plane, {
      x: -118, y: 368, z: 70, heading: -0.04, pitch: 0.05, bank: -0.24,
      speed: 63, throttle: 0.68, fuel: 84, hull: 96, vy: 3,
    });
    sortie.rings[0].done = false;
    state.score = 0;
    state.message = '';
    state.stick = { pitch: 0.3, bank: -0.55 };
  } else if (kind === 'cockpit') {
    // Final approach from the pilot's seat: runway ahead, PAPI lit,
    // gear down, instruments alive.
    Object.assign(plane, {
      x: 5, y: 122, z: 1935, heading: 0.01, pitch: -0.055, bank: 0.04,
      speed: 39, throttle: 0.34, fuel: 41, hull: 88, vy: -3.4,
    });
    sortie.missionIndex = 2;
    sortie.rings.forEach((ring) => { ring.done = true; });
    sortie.ringIndex = sortie.rings.length;
    sortie.stats.rings = sortie.rings.length;
    sortie.stats.centreHits = 2;
    sortie.stats.cargoScore = 450;
    state.camera = 'cockpit';
    state.score = 2740;
    state.stick = { pitch: -0.1, bank: 0.08 };
  } else if (kind === 'cargo') {
    // The crate under its parachute, drifting toward the village target.
    Object.assign(plane, {
      x: 365, y: 392, z: 1020, heading: 0.5, pitch: 0.03, bank: 0.3,
      speed: 52, throttle: 0.55, fuel: 63, hull: 92, vy: 1,
    });
    sortie.missionIndex = 1;
    sortie.rings.forEach((ring) => { ring.done = true; });
    sortie.ringIndex = sortie.rings.length;
    sortie.stats.rings = sortie.rings.length;
    sortie.stats.centreHits = 3;
    sortie.crateDropped = true;
    sortie.crate = {
      x: 525, y: 302, z: 1255, vx: 8, vy: -13, vz: 14,
      chute: true, landed: false, score: 0,
    };
    state.score = 1960;
    state.message = 'CRATE AWAY!';
    state.messageUntil = state.time + 10;
    state.stick = { pitch: 0.1, bank: 0.5 };
  } else if (kind === 'debrief') {
    // Rolled to a stop on the home strip, sortie complete.
    Object.assign(plane, {
      x: 0, y: 17, z: 2620, heading: 0, pitch: 0, bank: 0,
      speed: 0, throttle: 0, fuel: 34, hull: 86, vy: 0, landed: true,
    });
    sortie.missionIndex = 2;
    sortie.rings.forEach((ring) => { ring.done = true; });
    sortie.ringIndex = sortie.rings.length;
    sortie.stats = { rings: 5, centreHits: 3, cargoScore: 900, landingScore: 1200 };
    state.mode = 'won';
    state.stars = 3;
    state.feats = ['deadeye', 'bullseye', 'greaser'];
    state.sortieFeats = ['deadeye', 'bullseye', 'greaser'];
    state.refitChoices = [
      { id: 'hull', name: 'REINFORCED HULL', desc: '+20 hull every sortie' },
      { id: 'rings', name: 'WIDE RINGS', desc: 'rings grow by 5 m' },
      { id: 'engine', name: 'TUNED ENGINE', desc: 'faster at full throttle' },
    ];
    state.score = 4960;
    state.endReason = 'A greaser of a landing. The village sends its thanks.';
    state.stick = { pitch: 0, bank: 0 };
  }

  state.camHeading = plane.heading;
  state.camPitch = state.camera === 'cockpit' ? plane.pitch : plane.pitch * 0.5 - 0.05;
  // The cargo shot looks down at the village so the target rings read.
  if (kind === 'cargo') state.camPitch = -0.17;
  // A trail of exhaust puffs behind her, as in flight.
  state.particles = [];
  for (let i = 0; i < 14; i++) {
    const back = 8 + i * 7;
    state.particles.push({
      x: plane.x - Math.sin(plane.heading) * back,
      y: plane.y - 2 + i * 0.7,
      z: plane.z - Math.cos(plane.heading) * back,
      vx: 0, vy: 1.5, vz: 0,
      life: 0.85 - i * 0.05,
      size: 0.5 + i * 0.16,
      colour: '#f3e2cd',
    });
  }
  return state;
}
