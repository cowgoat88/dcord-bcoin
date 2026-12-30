# Dune Bastion

Desert tower defense with city management. Open `index.html` in any browser. There is no build
step, server or dependency (the two web fonts fall back to system fonts offline).

## How to play

- **Day (60 s, or press Start night):** place towers, build the city, breed monsters, start a Wonder stage.
- **Night (60 s):** monsters from rival cities march on your gate. Placing, selling and building are
  closed; tower upgrades and skills stay open.
- **Dawn:** anything still alive after the night burns, runs at double speed and ignores slows.
- **Win** by being the last city standing, or by finishing all three Wonder stages. A stage is ruined
  (half its gold back) if your city loses 20 or more health that night.

Towers form the maze. A tower that would close the last path is refused. Every city faces a free pack
of monsters each night, shown under "Coming tonight", plus whatever rivals pay to send.

| Resource | From | For |
|---|---|---|
| Gold | tax, bazaars, tribute, kills | towers, buildings, monsters |
| Water | wells, cisterns | citizens, breeding monsters |
| Essence | kills, observatories | all skills |

Sending monsters raises your daily tribute for good, with diminishing returns. The defender earns
essence for each kill. Pierce beats light, blast beats armored, magic beats spirit. Only ballistas and
storm spires hit flyers. Each monster that gets through costs city health and wrecks a building, up to
three a night.

**Keys:** 1-7 pick a tower or building, U upgrade, X sell, Space pause, Esc cancel. On a phone, press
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
node test/browser.js desktop            # real page; needs Playwright. Also: phone
```

300 AI matches on normal, one city of each personality: turtle 45%, raider 30%, builder 25% of wins;
73% by conquest and 27% by Wonder; median final night 19. On easy the AI cities are poorer and nearly
always end by conquest around night 13; on hard they mostly race for the Wonder.
