// Who came where, and who earned which award. Pure functions of a finished match: the end screen
// and the server both use them.
(function (root) {
  "use strict";
  const DTD = root.DTD, D = DTD.data, S = DTD.sim;
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  // The last night a city lived through; a city still standing outlasts every fallen one.
  const lasted = (s, p) => p.alive ? s.night + 1 : p.diedOn;

  // Sides in finishing order, each with its cities in order: [{ place, team, cities: [player] }].
  // Winner first, then who lasted longest, then Wonder stages, then damage done to rivals.
  function standings(s) {
    const best = (a, b) => lasted(s, b) - lasted(s, a) || b.wonder.stage - a.wonder.stage || b.stats.dealt - a.stats.dealt || S.value(b) - S.value(a) || a.id - b.id;
    const solo = S.survival(s), sides = new Map();
    for (const p of s.players) { const k = solo ? p.id : p.team; if (!sides.has(k)) sides.set(k, []); sides.get(k).push(p); }
    const won = s.over && !solo ? s.over.team : null;
    return [...sides].map(([team, cities]) => ({ team, cities: cities.sort(best) }))
      .sort((a, b) => (b.team === won) - (a.team === won) || best(a.cities[0], b.cities[0]))
      .map((o, i) => ({ place: i + 1, team: o.team, cities: o.cities }));
  }

  const AWARDS = [
    ["Warlord", "damage to rivals", (s, p) => p.stats.dealt],
    ["Iron gate", "health lost, the least", (s, p) => p.alive || S.survival(s) ? p.stats.lost : -1, true],
    ["Executioner", "monsters killed", (s, p) => p.stats.kills],
    ["Tycoon", "gold earned", (s, p) => sum(p.stats.earned) - p.stats.earned.gifts],
    ["Maze master", "tiles, the longest route", (s, p) => p.stats.maze],
    ["Wonder builder", "Wonder stages", (s, p) => p.wonder.stage],
    ["Last stand", "health lost in one night and still standing", (s, p) => p.stats.worst]
  ];
  // [{ name, what, value, player }]. An award nobody earned is left out; a tie goes to the better place.
  function awards(s) {
    const order = standings(s).flatMap((o) => o.cities), out = [];
    for (const [name, what, f, least] of AWARDS) {
      let best = null;
      for (const p of order) { const v = f(s, p); if (v < 0 || (!least && !v)) continue; if (!best || (least ? v < best.value : v > best.value)) best = { name, what, value: v, player: p.id }; }
      if (best) out.push(best);
    }
    return out;
  }

  DTD.score = { standings, awards, sum };
})(typeof globalThis !== "undefined" ? globalThis : this);
