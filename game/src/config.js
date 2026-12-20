// config.js — every tuning number for Dawn Courier in one place.
// Distances are metres, speeds metres per second, angles radians unless a
// name says otherwise. The HUD converts to knots, feet and degrees.

export const PLANE = {
  start: { x: 0, y: 330, z: -700 },
  startHeading: 0, // due north, toward the first ring and the home island
  startSpeed: 58,
  startThrottle: 0.62,
  minSpeed: 14,
  maxSpeed: 112,
  stallSpeed: 27, // below this the wing lets go and the nose drops (flight.js)
  maxPitch: 0.52,
  maxBank: 1.05,
  pitchRate: 1.15,
  bankRate: 2.6,
  turnRate: 0.52, // radians of heading per second at full bank
  fuelBurnIdle: 0.16,
  fuelBurnFull: 0.5, // per second at full throttle, on top of idle
  startFuel: 100,
  startHull: 100,
};

export const WORLD = {
  seaLevel: 0,
  ceiling: 950,
  runway: { x: 0, z: 2650, length: 560, width: 84, height: 14, heading: 0 },
  cargoTarget: { x: 780, z: 1750, radius: 95 },
  viewDistance: 3200,
};

export const SCORE = {
  ring: 300,
  ringCentreBonus: 200,
  cargoBullseye: 900,
  cargoNear: 450,
  cargoFar: 150,
  landing: 800,
  smoothLanding: 400,
  pickup: 150,
  star: 250,
  levelClear: 500,
};

// The three jobs of every sortie, in order. Later sorties add rings, wind
// and drones (see missions.js) but the shape of a sortie never changes:
// thread the rings, drop the crate, bring her home.
export const MISSIONS = [
  {
    id: 'rings',
    name: 'RING RUN',
    brief: 'Thread every golden ring. Dead-centre passes pay a bonus.',
  },
  {
    id: 'cargo',
    name: 'CARGO DROP',
    brief: 'Line up on the village target and press SPACE to drop the crate.',
  },
  {
    id: 'landing',
    name: 'BRING HER HOME',
    brief: 'Land on the home runway: slow, gentle, lined up with the strip.',
  },
];

// The nine-sortie campaign: each landing earns a refit, the wind rises,
// and from sortie 4 the storm fronts roll in over the archipelago.
export const SORTIES = [
  {
    name: 'FIRST LIGHT', weather: 'calm dawn',
    briefing: 'Medicine for the village, and the sky is kind. Learn her manners.',
  },
  {
    name: 'TRADE WINDS', weather: 'crosswind',
    briefing: 'The trades are up. Crab into the wind and mind the drift on final.',
  },
  {
    name: 'THE LONG LAGOON', weather: 'gusting',
    briefing: 'A longer run today, and the gusts have opinions. Keep the speed up.',
  },
  {
    name: 'SQUALL LINE', weather: 'storm front',
    briefing: 'First front of the season. Rain on the glass, rough air in the cells.',
  },
  {
    name: 'NIGHT MAIL', weather: 'storm front',
    briefing: 'Letters that cannot wait for morning. The strip lights will guide you.',
  },
  {
    name: 'THE NARROW SEA', weather: 'hard gusts',
    briefing: 'Hard gusts between the islands. Small banks, patient hands.',
  },
  {
    name: 'TYPHOON EDGE', weather: 'storm front',
    briefing: 'The typhoon brushes the archipelago. Route around the grey on the map.',
  },
  {
    name: 'LAST FUEL', weather: 'storm front',
    briefing: 'The depot is nearly dry. Every litre counts; glide when you can.',
  },
  {
    name: 'HOME BY DAWN', weather: 'the big blow',
    briefing: 'The big blow, and the last mail of the season. Bring her home.',
  },
];

export const REFITS = [
  { id: 'tank', name: 'LONG-RANGE TANK', desc: '+25 fuel every sortie' },
  { id: 'hull', name: 'REINFORCED HULL', desc: '+20 hull every sortie' },
  { id: 'rings', name: 'WIDE RINGS', desc: 'rings grow by 5 m' },
  { id: 'engine', name: 'TUNED ENGINE', desc: 'faster at full throttle' },
];

export const FEATS = [
  { id: 'deadeye', name: 'DEAD-EYE', desc: '3 dead-centre rings in a sortie' },
  { id: 'bullseye', name: 'BULLSEYE', desc: 'crate in the inner target' },
  { id: 'greaser', name: 'GREASER', desc: 'a smooth touchdown' },
  { id: 'untouchable', name: 'UNTOUCHABLE', desc: 'land with hull at 95%+' },
  { id: 'miser', name: 'FUEL MISER', desc: 'land with half the tank left' },
  { id: 'stormrider', name: 'STORM RIDER', desc: 'finish a storm-front sortie' },
];

export const KEYS_HELP = [
  ['← → / A D', 'bank and turn'],
  ['↑ ↓ / W S', 'climb and dive'],
  ['R / F or wheel', 'throttle'],
  ['drag mouse', 'steer'],
  ['SPACE', 'drop crate'],
  ['B', 'air brake'],
  ['C', 'chase / cockpit camera'],
  ['P', 'pause'],
  ['M', 'mute'],
  ['H', 'controls card'],
];

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const wrapAngle = (a) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};
export const headingDeg = (h) => ((Math.round((h * 180) / Math.PI) % 360) + 360) % 360;
export const knots = (ms) => Math.round(ms * 1.944);
export const feet = (m) => Math.round(m * 3.281);
