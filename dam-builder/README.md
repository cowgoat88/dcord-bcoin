# Dam Builder

Browser game about moving water and ground, driven by a real hydraulics and soil model.

- **Sandbox:** an endless river across a sandy plain. Dig, raise, flatten and smooth the ground by hand while the water runs. No goals, no budget.
- **Mill Creek:** divert the stream, design and build an embankment, fill the reservoir, then survive a design flood.

## Run

```bash
npm install
npm run dev      # development server
npm run build    # writes dist/index.html, one file that opens without a server
npm test         # benchmarks and scripted playthroughs, about a minute
npm run bench    # solver speed on the level grid
node tools/browser.mjs win <outDir>   # plays the built page in Chromium (also: breach, phone); needs Playwright
```

## Sandbox

- Hold and drag with a tool to move ground. Right-drag or two fingers moves the view.
- Keys 1 to 5 pick a tool, `[` and `]` change brush size, Ctrl+Z undoes a stroke. Undo restores ground, not water.
- **River** opens flow, surge, overlays and the choice of land.
- Erosion runs at 4 times the speed of the water, so solids balance exactly only when `morfac` is 1.
- Work is not saved yet.
- `node tools/sandbox.mjs desktop|phone <outDir>` plays it in Chromium. `npx vite-node tools/plain.ts [hours] [flow]` reports how the plain changes over time.

## Mill Creek controls

- Drag to orbit, scroll or pinch to zoom, right-drag or two fingers to pan.
- With a tool selected, left-drag or one finger draws. Right-drag or two fingers moves the view.
- Escape drops the tool. Ctrl+Z undoes the last earthwork.
- The plan saves itself in the browser.

## What is simulated

| Part | Method | Checked against |
|---|---|---|
| Water (`src/sim/water.ts`) | 2D shallow water, finite volume, HLL flux, Chen-Noelle hydrostatic reconstruction, Manning friction | Lake at rest, Ritter and Stoker dam breaks, Manning normal depth, broad-crested weir, volume balance |
| Sediment (`src/sim/sediment.ts`) | Excess-shear erosion, Meyer-Peter Müller bedload, suspended load with settling, slumping | Mass balance, erosion threshold, angle of repose |
| Seepage (`src/sim/section/seepage.ts`) | Steady Darcy flow with a free surface, direct banded solver | Dupuit discharge |
| Slopes (`src/sim/section/stability.ts`) | Bishop simplified with critical-circle search | ACADS EX1 (0.985 computed, 0.987 published), submerged slope |

Breaches are not scripted: water over the crest erodes the fill until the dam lets go.

## Limits

- **For play, not design.** Soil values are single picks from textbook ranges.
- **Unverified:** the target safety factors (1.5, 1.3, 1.2) and the piping target (3.0) were entered from memory. Check them against USACE EM 1110-2-1902 and current seepage guidance.
- The computed weir coefficient is about 1.48 in SI units, where theory gives 1.70, so spillways pass roughly 13% less than theory for the same head.
- Flow is depth-averaged, so there are no plunging jets or vertical currents.
- Seepage is treated as steady at each reservoir level, which is conservative for a short flood.
- One cross-section is analysed, at the deepest point.
- Filling, and ponding during construction, are accelerated about 60 times. Floods and erosion run in true proportion.
- Piping starting at 40% of the critical gradient is a game assumption.
- Costs are game values.

## Next stages

1. Filters, cutoff walls, grouting, gated outlets
2. Concrete gravity dams: sliding, overturning, uplift, stilling basins
3. Roller-compacted concrete, arch and buttress dams, hydropower, earthquakes
4. Larger rivers on the GPU, real terrain import, level editor
