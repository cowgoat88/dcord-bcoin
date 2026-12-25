# Weather workshop

Browser game that simulates weather over a sea, a town and a mountain. Open
`index.html` in any browser. No build step or server is needed.

## Play

- **Dials** set sunshine, air temperature, cooling with height, humidity, sea
  temperature, wind and wind shear.
- **Brushes** (free play only) warm, cool, moisten, dry or push the air you drag over.
- **Views** color the air by temperature, humidity, pressure, wind or buoyancy.
- **Probe**: click anywhere to read every value there, with a sentence on why the
  air is behaving that way. Open a reading for its definition.
- **Challenges**: first cloud, sea breeze, fog, rain shadow, snow, thunderstorm.
- Keyboard, with the picture focused: arrows move the probe, space pauses.

Finished challenges and the unit choice are kept in the browser's localStorage.

## Files

- `sim.js`: the physics. Usable alone in Node.
- `missions.js`: challenge starts, targets and explanations.
- `game.js`, `index.html`: drawing and controls.
- `test.js`: `node test.js` checks that each challenge can be won, that none wins
  itself, and that extreme settings stay stable. `node test.js fog:solved` runs one.

## Model

Two-dimensional anelastic airflow on a 144 x 48 grid (500 m by 250 m cells, 10 s
steps): MacCormack advection, a pressure solve that keeps mass balanced, a ground
heat budget with day and night, evaporation, condensation with latent heat, and
simple rain and snow.

Known simplifications: no Coriolis force, so no hurricanes, rotating storms or
full-size fronts; clouds affect sunlight and night cooling only crudely; lightning
is a rule of thumb based on updraft, temperature and water content. It shows cause
and effect and is not a forecast.
