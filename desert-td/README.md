# Dune Bastion

Desert tower defense with city management. Open `index.html` in any browser. There is no build
step, server or dependency (the two web fonts fall back to system fonts offline).

## How to play

- **Day (60 s, or press Start night):** lay dunes and towers, build the city, breed monsters, start a Wonder stage.
- **Night (60 s):** monsters from rival cities march on your gate. Placing, selling and building are
  closed; tower upgrades and skills stay open.
- **Dawn:** anything still alive after the night burns, runs at double speed and ignores slows.
- **Win** by being the last city standing, or by finishing all three Wonder stages. A stage is ruined
  (half its gold back) if your city loses 20 or more health that night.
  Each stage, finished or rising, makes all monsters attacking that city 12% tougher.

**Sand dunes** are cheap walls that shape the monsters' route. Drag to lay a line. A tower can be built
on a dune, and the dune's price counts toward it. Nothing may close the last path. Every city faces a
free pack of monsters each night, shown under "Coming tonight", plus whatever rivals pay to send.

A first game starts with the basics and adds the rest by day: skills (2), workshop and bazaar (3),
monster lair (4), Wonder (6). "Start with: Everything" on the start screen shows it all at once. Only
the interface hides things; the rules are the same, and AI cities keep to the same days.

| Resource | From | For |
|---|---|---|
| Gold | tax, bazaars, tribute, kills | dunes, towers, buildings, monsters, all skills, Wonder |
| Water | wells, which also store it | citizens, breeding monsters, Wonder |

Sending monsters raises your daily tribute for good, with diminishing returns. The defender earns
gold for each kill. Pierce beats light, blast beats armored, magic beats spirit. Only ballistas and
storm spires hit flyers. Each monster that gets through costs city health and wrecks a building, up to
three a night.

**Keys:** number keys pick a tower or building, U upgrade, X sell, Space pause, Esc cancel. On a phone, press
the board to preview and lift to place. The game saves itself every morning and when you leave the page.

## Code

| File | Role |
|---|---|
| `js/data.js` | every stat, cost, wave and skill node; tune balance here |
| `js/sim.js` | `create`, `step(state, commands)`, `check`, `hash` |
| `js/path.js` | flow field and path check |
| `js/ai.js` | rival cities: `plan(state, player)` returns commands |
| `js/render.js`, `js/ui.js`, `js/main.js` | drawing, panels and input, clock and saves |

### Adding online play later

`step` is the only thing that changes the state, at 20 fixed ticks a second. People and AI act through
the same validated commands, `{ tick, player, type, args }`. The state is plain JSON with its own random
generator, and the simulation avoids functions whose results differ between browsers. A server would only
need to put commands in order and send them to every client for a common tick; `hash(state)` detects a
desync, and seed plus commands replays a match. No network code exists yet.

## Tests

```
node --test test/sim.test.js             # rules (unit tests)
node test/balance.js 300 normal         # AI matches; add -v to trace one
node test/balance.js 300 normal --strategy   # also: --monsters, --dunes, --rush
node test/browser.js desktop            # real page; needs Playwright. Also: phone
```

Last measured (normal unless stated):

| Check | Result |
|---|---|
| Personalities, 600 matches | raider 48%, turtle 33%, builder 19% of wins |
| Victory and length | conquest 55%, Wonder 46%; median final night 19 |
| Strategies, 600 matches | attack 49%, economy 36%, mixed 14% (target 25-45% each: missed) |
| Cities that send one monster kind, 200 matches | jackal wins 44% of its matches, scarab 43%, djinn 36%, vulture 35%, mummy 25%, sandworm 17% |
| Dunes, 150 matches | with dunes 69%, without 31%, dunes with too few towers 0% |
| Straight for the Wonder, 150 matches | 0% |
| Easy, 150 matches | median night 25; conquest 73%; raider 67% |
| Hard, 300 matches | median night 18; conquest 26%, Wonder 74% |
