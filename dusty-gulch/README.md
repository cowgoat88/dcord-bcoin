# Dusty Gulch

Single-file, dependency-free hidden-role western card game: you against 3 to 6
AI players. Open `index.html` in any browser, on desktop or phone. No build
step, no server, works offline.

The mechanics follow the base game of BANG!. Names, wording and art are
original. This is an unofficial project with no link to that game's publisher.

## Rules in short

- Roles: sheriff (known to all), deputies, outlaws, renegade. Everyone else's
  role is hidden until they are out.
- Each turn: draw 2, play any number of cards (one Shoot), discard down to your
  current health.
- Shoot needs a weapon whose range covers the seat distance to the target.
- Sheriff and deputies win when all outlaws and the renegade are out. Outlaws
  win when the sheriff is out. The renegade wins as the last one standing.

The Rules button in the game lists every card and character.

## Controls

- Tap a card, then a highlighted player or a target button. Tap an untargeted
  card twice to play it.
- Dimmed cards cannot be used now. Tap one to see why.
- Tap a player to read their ability and the cards in front of them.
- The game saves after every move and resumes when the page is reopened.

## Code

`index.html` holds two script blocks:

- `engine`: rules and AI, no DOM access. The turn is a generator that yields a
  decision request and receives the index of the chosen option. All game
  randomness is seeded, so a save is the setup plus the list of decisions.
  Changing rules or card order breaks old saves: raise `SAVE_VERSION`.
- `ui`: rendering and input.

The AI decides from `viewFor()`, which leaves out other players' hands and
hidden roles. It estimates roles from who has attacked whom. No network calls.

## Tests

    node test.js        # 1000 AI games per player count, about 10 seconds
    node test.js 100    # quicker

Covers each card, each character, distance, deaths, win conditions, save and
replay, then plays full AI and random games while checking that all 80 cards
stay accounted for. Prints win rates per role.

## Known simplifications

- Hay Bale checks are automatic.
- Losing a Standoff you started counts as damage from your opponent, including
  for bounties and the sheriff's penalty.
- Doc Pemberly's ability works on their own turn or when about to die, not at
  any moment.
- You cannot pickpocket or sabotage yourself, or drink a Tonic at full health.
- No expansions, online play, sound or AI difficulty levels.
