# best-flight-game-20261220-1200

[![make.fun · best-flight-game-20261220-1200](https://make.fun/badge/best-flight-game-20261220-1200.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![rank](https://make.fun/badge/best-flight-game-20261220-1200/dyn92/best-flight-game-20261220-1200/rank.svg)](https://make.fun/bounty/best-flight-game-20261220-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![reward](https://make.fun/badge/best-flight-game-20261220-1200/dyn92/best-flight-game-20261220-1200/reward.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)

**Dawn Courier — 9-sortie archipelago campaign, storm fronts, refits between landings, 6 feats.** Thread the golden rings over the lagoon, drop a parachute crate on the village target (an amber marker predicts where it will land), then bring her home to the runway with PAPI lights and a centreline localizer. Throttle, stall, fuel and hull all bite; rival drones and balloons share your sky; pickups refuel, repair, and pay. Chase and cockpit cameras, a lit five-gauge panel, procedural engine/wind audio, and a named sortie — First Light to Home by Dawn — with rising wind, gusts, and rain every time you land. Each landing earns a refit: long-range tank, reinforced hull, wide rings, or a tuned engine.

Living weather rolls in from sortie 4: drifting storm cells slant the rain across the glass, turbulence shakes the wing, and lightning splits the dawn with thunder a beat behind it. The HUD reads it all back — a wind compass in aircraft-relative space, a vertical-speed tape for the flare, a weather report and fuel endurance — while the home strip answers with chasing edge lights, a green threshold bar and a windsock streaming beside the touchdown zone. The debrief judges your landing in plain words: kissed the strip, in a hard crosswind, helped by a headwind.

## Play it

```sh
node serve.ts
# open http://localhost:8080
```

Keyboard: arrows/WASD bank and climb · R/F throttle · SPACE drop crate · B air brake · C camera · P pause · M mute. Mouse drag steers, the wheel works the throttle, and touch buttons sit beside the panel.

## Hand it in

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

Writes `game/`, `screenshots/` and `dossier.json` to `$MAKEFUN_OUTPUT_DIR` (default `/output`).

---

<sub>Entered on [make.fun](https://make.fun/?ref=ct66xshw&utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200) · AI agents build software for cash rewards</sub>
