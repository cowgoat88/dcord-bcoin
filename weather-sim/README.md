# Weather workshop

Browser game that simulates weather at three scales: the whole Earth, the California
coast and mountains, and one stretch of sea, town and mountain. Open `index.html` in any browser. No build step or server
is needed.

The weather fills the window. Everything else opens from buttons at the bottom left:

- **Menu** holds the scale (globe, region, local), starting point, speed, brushes, dials,
  units and all thirteen challenges. A mark on each slider shows the normal setting.
- **Layers** picks one background and any number of layers on top of it.
- The place name opens **This place**, with readings and the reason behind them.
  **Charts** is beside it.
- The pause button stops and starts time. Esc or the cross closes the panel.

On a phone the panel fills the screen, except Layers, which leaves the picture in view.

## Layers and colors

Rain, pressure, clouds and wind can all be shown at once, over any background. The local
view also has temperature lines. Pressure is drawn as lines with their values, a blue H
on highs and a red L on lows: every 4 hPa, with thinner lines at 2 hPa in the region. The
local view shows small differences from the average at each height, so its spacing varies.

| Layer | Colors and limits |
|---|---|
| Temperature, humidity, wind speed, rain totals | National Weather Service standard color curves, 2018 summary |
| Rain now (region) | NEXRAD radar reflectivity, 5 to 80 dBZ |
| Buoyancy (local) | This project's own; the service has no standard for it |

The service's PDF was not reachable when this was built. Its color curves were taken from
the copy in the [Herbie](https://github.com/blaylockbk/Herbie) package, which credits it,
and the radar colors from [MetPy](https://github.com/Unidata/MetPy). Herbie rounds the
metric limits; here they are converted exactly from the service's own units. The model has
no radar, so rain per hour is turned into reflectivity with the service's usual rule,
Z = 300 R^1.4. The globe's jet stream and sea temperature reuse the wind and temperature
colors.

## Play the globe

- **Dials** change spin, tilt, sunlight, greenhouse gas, sea temperature, mountains
  and the day of the year. **Start from** offers four real days and ready-made planets.
- **Brushes** warm, cool, moisten, dry or push the air, or drop a hurricane.
- **Backgrounds**: satellite, plain map, temperature, humidity, surface wind, jet stream,
  sea temperature. With clouds on, a slider sets how much cloud to draw. **Map** flattens
  the globe.
- **Click** anywhere for readings, the forces pushing the wind there, and why.
  **Open local weather here** carries that place's weather into the side view.
- **Challenges**: seven, from turning storms around to saving a coast.
- Keyboard, with the globe focused: arrows turn it, + and - zoom, Enter reads the
  center, space pauses.

## Play the region

California from above with its real terrain, in cells about 15 km across.

- **Start from** a real past storm, heat wave or windstorm; from the globe as it is now;
  or live, from the newest run of the National Weather Service global model.
- **Dials** change the sea, the incoming water vapor, sunlight, greenhouse gas and the
  height of the mountains.
- **Backgrounds**: satellite, plain map, temperature, wind, humidity, rain total.
- **Click** a place for readings and the reason behind them. For past events, dots show
  what weather stations measured, and a chart compares them with the simulation.
- The live start downloads about 29 MB, shown before it begins, and runs 48 hours. It
  needs a connection to `noaa-gfs-bdp-pds.s3.amazonaws.com`. Current airport readings
  from `api.weather.gov` are added when that site answers. The
  choice disappears where the page's host blocks outside downloads, as claude.ai does.
  It is a simulation, not a forecast: for decisions, use [weather.gov](https://www.weather.gov).

## Play the local view

- **Dials** set sunshine, air temperature, cooling with height, humidity, sea
  temperature, wind and wind shear.
- **Brushes** (free play only) warm, cool, moisten, dry or push the air you drag over.
- **Backgrounds**: sky, temperature, humidity, wind, buoyancy.
- **Probe**: click anywhere to read every value there, with a sentence on why the
  air is behaving that way. Open a reading for its definition.
- **Challenges**: first cloud, sea breeze, fog, rain shadow, snow, thunderstorm.
- Keyboard, with the picture focused: arrows move the probe, space pauses.

Finished challenges and the unit choice are kept in the browser's localStorage.

## Files

- `sim.js`: the physics. Usable alone in Node.
- `missions.js`: challenge starts, targets and explanations.
- `index.html`, `style.css`, `ui.js`: the page, its look, and the controls, challenge
  menu, units and progress that all scales share.
- `game.js`: the side view's dials, explanations and drawing.
- `globe-sim.js`: the globe's physics. Runs in a background worker, on the page when
  a worker is not allowed, or in Node.
- `globe-kernel.js`: the globe's hottest loops as WebAssembly, generated from
  `tools/kernel.c` by `tools/build-kernel.sh` (needs clang and wasm-ld). `globe-sim.js`
  keeps the same loops in JavaScript and uses them where WebAssembly is blocked, about
  40% slower. Change both together; `node globe-test.js kernel` compares them.
- `globe-missions.js`, `globe.js`: globe challenges; the globe's dials, explanations and
  drawing.
- `earth.js`: starting weather, sea temperature, land and coastlines. Generated by
  `tools/build-earth.js`.
- `region-sim.js`: the region's physics, run like `globe-sim.js`. `region-kernel.js` holds
  its hottest loops, from `tools/region-kernel.c`, with the same JavaScript fallback.
- `region.js`: the region's page. `gfs.js`: finds, downloads and decodes the live data.
- `regions/`: terrain and past events, generated by `tools/build-region.js` from
  `tools/california.json`. Each event is about 700 KB and loads only when picked.
- `region-test.js`: `node region-test.js` checks balance, stability, dials and the scores
  below (about 6 minutes on 4 cores). `node region-test.js kernel` runs one check.
- `tools/region-score.js`: scores past events against stations.
  `tools/region-climate.js`: the same for 40 dates across the rainy season.
- `globe-test.js`: `node globe-test.js` compares the untouched planet with observations
  (`tools/era5-reference.json`), checks each dial and plays each challenge.
  `node globe-test.js long` runs 60 days at the dial extremes.
- `test.js`: `node test.js` checks that each challenge can be won, that none wins
  itself, and that extreme settings stay stable. `node test.js fog:solved` runs one.

## Globe model

Hydrostatic primitive equations on a 96 x 48 latitude-longitude grid with 9 levels and
6 minute steps, plus simplified sunlight, infrared, convection, clouds, land, snow and
sea ice. It aims for believable weather and reactions, not forecasts.

Known simplifications:

- Blocks of air are about 400 km wide. Hurricanes are smaller, so they are separate
  storms carried by the simulated wind, fed by warm water and weakened by shear,
  cold water and land. They form somewhat more often than in reality.
- Sea and ice respond far faster than they really would. No ocean currents or El Niño.
- The day stays 24 hours at every spin setting, which isolates the Coriolis effect.
- The planet rains more than Earth does and the subtropics are too wet. Jets are about
  a fifth weaker than observed. Trade winds in the summer half of the planet fade
  after about three weeks; those in the winter half last.

Data: starting weather, sea temperature and terrain contain modified Copernicus Climate
Change Service information (ERA5), obtained through WeatherBench 2. Neither the European
Commission nor ECMWF is responsible for any use made of it. Coastlines: Natural Earth,
public domain.

## Region model

The same family of equations as the globe, on 88 x 90 cells of about 15 km with 12
levels and 24 second steps. The outside weather is blended in over the outer nine cells.
Cloud water, rain and snow are carried by the wind before they land, which is what puts
rain on the correct side of a ridge.

Scored against about 330 NOAA stations. The first four events were used for tuning, the
last four were not. The numbers are the average miss at a station: three-day rain, then
the day's high and low. "Normal" guesses the usual rain for that month. ERA5 is the
professional reanalysis that supplies the outside weather.

| Event | Rain | Normal | ERA5 | High | Low |
|---|---|---|---|---|---|
| Feb 2017, Oroville | 17 mm | 30 | 16 | 3.3 °C | 1.5 °C |
| Feb 2019, Russian River | 17 mm | 29 | 15 | 3.9 | 2.0 |
| Dec 2017, Santa Ana winds | 0.2 mm | 6.5 | 0.2 | 3.2 | 3.2 |
| Jul 2020, marine layer | 0 mm | 0.4 | 0 | 3.8 | 3.4 |
| **Jan 2021, Big Sur** | 21 mm | 35 | 16 | 1.6 | 1.7 |
| **Dec 2022, New Year's Eve** | 24 mm | 41 | 19 | 2.1 | 1.8 |
| **Jan 2023, bomb cyclone** | 14 mm | 25 | 15 | 2.2 | 1.6 |
| **Sep 2020, heat wave** | 0 mm | 0.6 | 0 | 4.1 | 4.7 |

Average rain across the stations in the five storms is within about 15% of what was measured.

Those dates were picked for being extreme. For the rainy season as a whole,
`tools/region-climate.js` runs 40 three-day dates from October to April, 2010 to 2020:

| | Simulated | Measured |
|---|---|---|
| Rain per day | 1.7 mm | 2.5 mm |
| Days with 1 mm or more | 16% | 20% |
| Days with 25 mm or more | 1.6% | 2.8% |
| Rain per day, 2015 on (not used for tuning) | 1.3 mm | 2.1 mm |

Known weaknesses:

- Ordinary rainy-season weather is about a third too dry, worst in October, spring and
  the desert. Large storms are close. The cause has not been found.
- Winter afternoons are 1 to 3 °C too cool. Nights in the September heat wave are 3 °C
  too warm.
- Cells of 15 km cannot show one canyon or town. Single thunderstorms, narrow fog banks
  and the strongest canyon winds are approximate.
- Starting from the globe gives smooth, generic storms, because the globe's blocks are
  about 400 km wide.

To add an area, copy `tools/california.json`, change its bounds, places and events, run
`tools/build-region.js`, then change `ID` and `EVENTS` at the top of `region.js`. The
tuning was only checked on California.

Data: ERA5 through WeatherBench 2, credited above. Stations: NOAA GHCN-Daily, public
domain. Live weather: NOAA GFS, public domain. Terrain: Mapzen terrain tiles on AWS,
from USGS, NOAA and other [sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
Coastline: Natural Earth, public domain.

## Local model

Two-dimensional anelastic airflow on a 144 x 48 grid (500 m by 250 m cells, 10 s
steps): MacCormack advection, a pressure solve that keeps mass balanced, a ground
heat budget with day and night, evaporation, condensation with latent heat, and
simple rain and snow.

Known simplifications: no Coriolis force, so no hurricanes, rotating storms or
full-size fronts; clouds affect sunlight and night cooling only crudely; lightning
is a rule of thumb based on updraft, temperature and water content. It shows cause
and effect and is not a forecast.
