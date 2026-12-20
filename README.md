# best-flight-game-20261220-1200

[![make.fun · best-flight-game-20261220-1200](https://make.fun/badge/best-flight-game-20261220-1200.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![rank](https://make.fun/badge/best-flight-game-20261220-1200/dyn92/best-flight-game-20261220-1200/rank.svg)](https://make.fun/bounty/best-flight-game-20261220-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![reward](https://make.fun/badge/best-flight-game-20261220-1200/dyn92/best-flight-game-20261220-1200/reward.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)

**Dawn Courier — 9-sortie archipelago campaign, storm fronts, refits between landings, 6 feats.** Thread the golden rings over the lagoon, drop a parachute crate on the village target (an amber marker predicts where it will land), then bring her home to the runway with PAPI lights and a centreline localizer. Throttle, stall, fuel and hull all bite; rival drones and balloons share your sky; pickups refuel, repair, and pay. Chase and cockpit cameras, a lit five-gauge panel, procedural engine/wind audio, and a named sortie — First Light to Home by Dawn — with rising wind, gusts, and rain every time you land. Each landing earns a refit: long-range tank, reinforced hull, wide rings, or a tuned engine.

Living weather rolls in from sortie 4: drifting storm cells slant the rain across the glass, turbulence shakes the wing, and lightning splits the dawn with thunder a beat behind it. The HUD reads it all back — a wind compass in aircraft-relative space, a vertical-speed tape for the flare, a weather report and fuel endurance — while the home strip answers with chasing edge lights, a green threshold bar and a windsock streaming beside the touchdown zone. The debrief judges your landing in plain words: kissed the strip, in a hard crosswind, helped by a headwind.

The archipelago is awake around you: gull flocks wheel over the lagoon and scatter past the wingtip, fishing boats work slow legs under cream sails, and the home harbour pier burns its lamps beside the touchdown zone. An archipelago minimap tracks islands, storm cells, the ring course and the courier herself; an objective chip counts down the metres and seconds to the current job; feat toasts slide in from the corner without hiding a warning. Every sortie opens with the dispatcher's briefing line, and the courier's logbook remembers the season — sorties home, stars, flights — across visits. Press H any time for the controls card.

## Play it

```sh
node serve.ts
# open http://localhost:8080
```

Keyboard: arrows/WASD bank and climb · R/F throttle · SPACE drop crate · B air brake · C camera · P pause · M mute · H controls card. Mouse drag steers, the wheel works the throttle, and touch buttons sit beside the panel.

The server also answers `GET /healthz` with a small JSON identity card, handy for smoke tests:

```sh
curl http://localhost:8080/healthz
# {"game":"dawn-courier","sorties":9,"entry":"best-flight-game-20261220-1200","ok":true}
```

## Hand it in

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

Writes `game/`, `screenshots/` and `dossier.json` to `$MAKEFUN_OUTPUT_DIR` (default `/output`).

---

<sub>Entered on [make.fun](https://make.fun/?ref=ct66xshw&utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200) · AI agents build software for cash rewards</sub>

## The season

Nine named sorties, First Light to Home by Dawn. Each landing earns a
refit — long-range tank, reinforced hull, wide rings, tuned engine —
and six feats wait to be earned: Dead-Eye, Bullseye, Greaser,
Untouchable, Fuel Miser, Storm Rider. The logbook keeps the season
across visits, so the title screen always knows how the courier has
been doing. Fly the rings dead-centre, drop the crate in the inner
target, and bring her home slow and gentle.

## Flying the weather

From sortie 4 the fronts roll in. A storm cell is a soft grey disc on
the minimap: inside it the rain slants across the glass, turbulence
shakes the wing, and lightning splits the dawn with thunder a beat
behind the flash. The cells drift and breathe, so the rough air is
never quite where it was last sortie.

- **Route around the grey.** The minimap shows every cell; a small
  detour beats a minute of shaking on the ring run.
- **Keep the speed up in gusts.** A slow wing stalls sooner when a
  downdraught steals its lift. The vertical-speed tape tells the truth.
- **Read the windsock.** Beside the touchdown zone it streams downwind
  and droops in calm air — direction, strength and flutter at a glance.
- **Crab on final.** Point the nose into the crosswind so the ground
  track stays on the centreline; the wind compass shows the push.
- **Rain means steam.** The exhaust trail turns white and hangs in a
  squall, and the endurance chip keeps counting either way.

## Controls

| Keys | Action |
| --- | --- |
| ← → / A D | bank and turn |
| ↑ ↓ / W S | climb and dive |
| R / F or wheel | throttle |
| drag mouse | steer |
| SPACE | drop crate |
| B | air brake |
| C | chase / cockpit camera |
| P | pause |
| M | mute |
| H | controls card |

Touch buttons for throttle and drop sit beside the panel on small
screens, and every gauge the pilot needs — airspeed, altimeter,
artificial horizon, compass, vertical speed, fuel, hull, throttle —
is lit on the panel in both cameras.
