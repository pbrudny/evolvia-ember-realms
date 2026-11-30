# Ember Realms: First Fire

*An Evolvia game: the smallest version of the [Ember Realms](https://github.com/pbrudny/edp-rts) RTS, made to be grown by its players.*

You (blue) against one computer player (red) on a 32 x 32 tile map. Grow a village, raise swordsmen, burn every enemy building before Red burns yours. Single player, runs entirely in the browser.

## The rules (all of them)

- **Villagers** (50 food) gather food from berry bushes and wood from trees, carry up to 10, and drop it at the Town Centre. They build.
- **Town Centre** trains villagers and gives 5 population. **House** (30 wood) gives +5 population, up to 40. **Barracks** (120 wood) trains **swordsmen** (40 food, 40 wood).
- Swordsmen attack enemies that come close, and hit buildings hard.
- A player with no buildings left loses. Red builds up and attacks after about three and a half minutes.

Food is limited (8 berry bushes per side). No farms, gold, ages, walls or towers yet: that is for players to suggest with "What if…?" on [Evolvia](https://evolvia.atabuilderslab.pl).

## Controls

| Do this | How |
|---|---|
| Select | left-click, or drag a box (Shift adds) |
| Move, gather, build, attack | right-click |
| Build house / barracks, train | Q W (or the buttons) |
| Camera | arrow keys, screen edges, middle-drag, minimap; wheel zooms |
| Home, idle villager, stop, cancel | H, `.`, S, Esc |

## Milestones

| id | When |
|----|------|
| `barracks` | your first barracks is finished |
| `army` | 5 swordsmen trained |
| `victory` | every Red building burned |

## What is in it

```
game/sim.js        all rules and the computer player: integer milli-tiles, 10 steps per second, seeded random only
game/render.js     isometric canvas renderer (no libraries)
game/main.js       loop, mouse and keyboard, HUD, minimap, platform messages
game/atlas.js      sprite atlas data; game/art/*.png are the sprites (cut from Ember Realms' baked low-poly art)
game/platform.js   the only way the game talks to Evolvia (fixed file)
bot.js             plays you with the computer player's logic in "rush" style
tests/             rule tests
gates.mjs          all automatic checks (fixed file)
constitution.md    the rules every change must keep
```

## Run and check

```bash
python3 -m http.server 8000   # then open http://localhost:8000
node gates.mjs                # all checks
node bot.js --games 20        # how far the bot gets
```

## Credits

Game and art: Piotr Brudny (Ember Realms), base version for Evolvia written with Claude. Part of Evolvia, a class project for Event Driven Programming at akademiata.pl.
