# Constitution

Rules every change to this game must keep. The AI builder gets this file with every task, the reviewer checks every change against it, and `node gates.mjs` checks the parts a script can check. A change that breaks a rule is not merged, however popular the suggestion was.

## Rules

1. **The game must start and be playable.** A player can open it, understand what to do, and play.
2. **At least one milestone must stay reachable.** The bot in `bot.js` must reach the first milestone in at least 80% of its games. Each milestone's `minSeconds` stays at about half of the bot's fastest time, so fast human players are never rejected. If a change makes the game harder or different, update the bot too.
3. **The rules stay deterministic.** All game rules live in `game/sim.js`. They use only the seeded generator `next(s)` for randomness, integers for positions and speeds, and no clock, timers, `Math.random()`, network or DOM. The same seed and the same inputs always give the same game.
4. **The game talks to the outside only through `game/platform.js`.** That file and `gates.mjs` are fixed: changes must not edit them. No network requests, no external scripts, images, fonts or URLs, no cookies, no navigation away from the game. The Content-Security-Policy in `index.html` stays.
5. **Nothing offensive, nothing about real people.** No violence beyond cartoon level, no hate, no sexual content, no real names, faces or places used to mock anyone.
6. **One change does one thing:** the suggestion it was built for. No unrelated refactors or "while I was here" changes.
7. **Every new or changed rule has a check** in `tests/`, and the change says in its changelog what changed and whose idea it was.

## Changing the constitution

Only players at Curator level can propose a change to these rules, and the course instructor approves it. AI changes never edit this file.
