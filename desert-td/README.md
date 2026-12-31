# Dune Bastion

Desert tower defense with city management. Open `index.html` in any browser to play alone. There is no build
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

**Watching:** tap a city in the strip above the board to see it live. Once your own gate is quiet at night, the
view follows the fight. Queued monsters and targets stay hidden until nightfall. If your city falls, keep
watching or skip to the result.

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

| `js/score.js`, `js/results.js` | places and awards; the end screen |
| `js/net.js` | connection to a game server; off unless the server served the page |
| `server/room.js` | one room: lobby, match, secrets, players who drop |
| `server/server.js`, `server/scores.js` | files, WebSocket, limits; all-time results |
| `deploy/` | one command to put it on AWS |

### How online play works

The server runs the real match with the same `js/sim.js`, checks every order and sends out the accepted
ones with their ticks, about ten times a second. Browsers replay them. All game numbers are whole and
the simulation avoids functions whose results differ between browsers, so everyone gets the same match.
Each nightfall every browser reports `hash(state)`; one that differs is sent the whole state again.

Queued monsters and targets go only to the player and teammates. At nightfall the server reveals them as
one `orders` command. Orders that the server refuses are never passed on, because a rival's copy still
shows the gold that was spent in secret.

## Play online

```
cd server && npm ci && node server.js     # http://localhost:8080, also for others on your network
```

Rooms have a link and a five-letter code. Days last 60 s or until everyone is ready; nights run at 3x, 4x
or 5x. A player who drops is replaced by an AI after 30 s and gets the city back on return.

| Mode | Cities |
|---|---|
| 1v1, free-for-all, 2v2 | 2, 3-4, 4. Open seats can be filled with AI |
| Co-op | 2-3 allies against as many AI cities |
| Survival | 1-4 allies, no rivals, no Wonder; also playable alone |

Ratings (Elo, starting at 1200) move only in matches between people. There are no accounts: a random key
in the browser identifies a player, so clearing browser data starts over, and one person can have several.

### Put it on AWS with your own domain

1. Sign in to AWS, pick a region near the players, and open **CloudShell** (the terminal icon at the top).
2. Get this folder there: clone the repository, or upload a zip (Actions, Upload file) and `unzip` it.
3. In the `desert-td` folder run, with your own name:

   ```
   ./deploy/aws.sh play.example.com
   ```

If the domain is in Route 53, that is all: after about three minutes the game is at
`https://play.example.com`. If it is managed elsewhere, the command prints the one DNS record to add.
Run the same command again to update the game; it ends matches that are being played.
`./deploy/aws.sh play.example.com logs` shows messages, and `remove` deletes the server.

It creates one `t4g.micro` server with a fixed address, a firewall that lets in web traffic only (no SSH),
automatic HTTPS (Caddy), and a private S3 bucket that receives the results every five minutes. A new server
picks the results up again. Expect roughly 10-12 US dollars a month; check current AWS prices.
`remove` keeps the bucket. The signed-in user needs rights for CloudFormation, EC2, IAM, S3, SSM and Route 53.

## Tests

```
node --test test/sim.test.js             # rules (unit tests)
node test/balance.js 300 normal         # AI matches; add -v to trace one
node test/balance.js 300 normal --strategy   # also: --monsters, --dunes, --rush
node test/browser.js desktop            # real page; needs Playwright. Also: phone
node --test test/server.test.js         # rooms, secrets, reconnects, limits (first: cd server && npm ci)
node test/online.js                     # two browser windows through a real server
node test/load-rooms.js 50 25           # rooms, seconds
```

Last measured (normal unless stated; the Wonder rush before the change to whole numbers):

| Check | Result |
|---|---|
| Personalities, 400 matches | raider 54%, turtle 32%, builder 14% of wins |
| Victory and length | conquest 50%, Wonder 50%; median final night 21 |
| 1v1 and 2v2, 480 matches each | first seat wins 51%, first team wins 50% |
| Co-op, two AI allies against two AI cities, 160 matches each | easy 99%, normal 50%, hard 1% won |
| Survival, AI players, 80 runs each for 1, 2 and 4 cities | median night 15, range 11-33 |
| 50 rooms of 4 cities on one core | 11% busy, ticks at most 2 ms late, 0.6 KB/s per player |
| Strategies, 200 matches | attack 45%, economy 41%, mixed 15% (target 25-45% each: mixed missed) |
| Cities that send one monster kind, 200 matches | scarab wins 50% of its matches, djinn 36%, jackal 32%, vulture 31%, mummy 26%, sandworm 25% |
| Dunes, 200 matches | with dunes 68%, without 33%, dunes with too few towers 0% |
| Straight for the Wonder, 150 matches | 0% |
| Easy, 100 matches | median night 26; conquest 65%; raider 68% |
| Hard, 300 matches | median night 18; conquest 26%, Wonder 74% |
