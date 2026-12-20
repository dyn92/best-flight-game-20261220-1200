// audio.js — procedural sound, no files: a puttering engine whose pitch
// follows the throttle, wind that rises with speed, and little chimes for
// rings, pickups, the crate and the landing. Starts on the first gesture,
// as browsers require; M mutes.

export function createAudio() {
  let ctx = null;
  let master = null;
  let engineOsc = null;
  let engineGain = null;
  let windGain = null;
  let rainGain = null;
  let muted = false;

  function ensure() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);

    engineOsc = ctx.createOscillator();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.value = 62;
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineOsc.connect(engineFilter).connect(engineGain).connect(master);
    engineOsc.start();

    const noiseLength = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, noiseLength, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < noiseLength; i++) data[i] = Math.random() * 2 - 1;
    const wind = ctx.createBufferSource();
    wind.buffer = buffer;
    wind.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 700;
    windGain = ctx.createGain();
    windGain.gain.value = 0;
    wind.connect(windFilter).connect(windGain).connect(master);
    wind.start();

    // Rain hiss: the same noise buffer through a highpass, so it sits
    // above the engine as a fine patter on the canopy. Gain follows the
    // weather module's rain factor, set every frame from main.js.
    const rain = ctx.createBufferSource();
    rain.buffer = buffer;
    rain.loop = true;
    rain.playbackRate.value = 1.7;
    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'highpass';
    rainFilter.frequency.value = 2400;
    rainGain = ctx.createGain();
    rainGain.gain.value = 0;
    rain.connect(rainFilter).connect(rainGain).connect(master);
    rain.start();
    return true;
  }

  function tone(freq, at, dur, type = 'sine', vol = 0.22) {
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t = ctx.currentTime + at;
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(vol, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain).connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  return {
    unlock: ensure,
    setMuted(value) {
      muted = value;
      if (master) master.gain.value = muted ? 0 : 0.5;
      return muted;
    },
    isMuted: () => muted,
    // Called every frame while flying.
    engine(throttle, speed, flying) {
      if (!ctx) return;
      const t = ctx.currentTime;
      engineOsc.frequency.setTargetAtTime(48 + throttle * 88, t, 0.08);
      engineGain.gain.setTargetAtTime(flying ? 0.035 + throttle * 0.075 : 0, t, 0.1);
      windGain.gain.setTargetAtTime(flying ? Math.min(0.11, speed / 900) : 0, t, 0.15);
    },
    ring(centre) {
      tone(centre ? 1046 : 880, 0, 0.35);
      tone(centre ? 1568 : 1174, 0.09, 0.45);
    },
    pickup() {
      tone(659, 0, 0.2);
      tone(988, 0.08, 0.3);
    },
    drop() {
      tone(520, 0, 0.5, 'sine', 0.16);
      tone(340, 0.12, 0.6, 'sine', 0.14);
    },
    thud() {
      tone(72, 0, 0.4, 'triangle', 0.5);
      tone(48, 0.02, 0.55, 'sine', 0.5);
    },
    alarm() {
      tone(1244, 0, 0.16, 'square', 0.07);
    },
    fanfare() {
      [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.13, 0.55, 'triangle', 0.24));
    },
    // Rain level, 0..1, smoothed so entering a squall swells instead of
    // switching. Called every frame beside engine().
    rain(level) {
      if (!ctx || !rainGain) return;
      rainGain.gain.setTargetAtTime(level * 0.14, ctx.currentTime, 0.4);
    },
    // A gull cry: two falling chirps, slightly detuned, the sound of
    // every harbour at dawn. Fired when a flock scatters past the wing.
    gull() {
      if (!ctx) return;
      for (const [at, base] of [[0, 1560], [0.22, 1320]]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t = ctx.currentTime + at;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(base, t);
        osc.frequency.exponentialRampToValueAtTime(base * 0.62, t + 0.18);
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.05, t + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
        osc.connect(gain).connect(master);
        osc.start(t);
        osc.stop(t + 0.24);
      }
    },
    // Thunder: a low filtered noise roll that arrives a beat after the
    // flash. Nearer strikes (heavier rain) crack louder and shorter;
    // distant ones just mutter over the lagoon.
    thunder(rain = 0.5) {
      if (!ctx) return;
      const delay = 0.25 + (1 - rain) * 1.4;
      const length = ctx.sampleRate * (1.6 + rain);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        // One-pole lowpass baked into the buffer: brown-ish rumble.
        last = last * 0.96 + white * 0.04;
        const envelope = Math.pow(1 - i / length, 1.8);
        data[i] = last * 6 * envelope;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 160 + rain * 220;
      const gain = ctx.createGain();
      gain.gain.value = 0.25 + rain * 0.55;
      source.connect(filter).connect(gain).connect(master);
      source.start(ctx.currentTime + delay);
    },
  };
}
