// All game numbers live here: stats, costs, waves and skill nodes. Tune balance in this file only.
(function (root) {
  "use strict";
  const DTD = root.DTD = root.DTD || {};

  const TPS = 20; // simulation ticks per second

  const RULES = {
    W: 14, H: 20, FIELD: 15,          // board size; rows 0..FIELD-1 are desert, the rest is city
    GATES: [6, 7],                    // columns of both the desert entry and the city gate
    DAY: 60 * TPS, NIGHT: 60 * TPS,
    START: { gold: 600, water: 60 },
    CITY_HP: 120, REGEN: 2,           // regen is applied each morning
    BASE_INCOME: 100, BASE_WATER: 12, BASE_STORE: 120,
    TAX: 4, MARKET_CAP: 0.6, THIRST: 0.5,          // gold and water per citizen per day
    GROWTH: 0.5,                     // share of housing filled per day
    SELL: 0.75, RAZE: 0.5, REPAIR: 0.25,
    COST_STEP: 1.07,                   // each further building of a type costs this much more
    BOUNTY: 0.3,                      // share of a monster's price paid to whoever kills it
    SKILL_GOLD: 5,                    // gold per point of skill cost in the trees below
    TRIBUTE_RATE: 0.7, TRIBUTE_SOFT: 600,
    QUEUE_CAP: [0, 30, 60, 90],       // by Lair level
    SPAWN_GAP: 12, SPAWN_WINDOW: 480, // ticks between spawns; window that a wave is squeezed into
    HP_GROWTH: 0.08, HP_CURVE: 0.028, // per-night monster health scaling: 1 + g*n + c*n*n
    DAWN_SPEED: 2, DAWN_BURN: 0.02,   // dawn: speed multiplier, share of max health lost per second
    MAX_BREAK: 3,                     // buildings knocked out per night at most
    WONDER_LURE: 0.12,                // extra health of all monsters attacking a city, per Wonder stage standing or rising
    WONDER_CRACK: 20,                 // city health lost in one night that ruins the current stage
    TIER_DMG: [1.7, 3.4, 5.2], TIER_RANGE: [0, 0.3, 0.6], TIER_COST: [0, 0.65, 1.1],
    PULSE: 5,                         // poison, burning and dawn hit every this many ticks
    SURVIVAL: { more: 0.05, hp: 1.08, boss: 5, share: 0.5 }, // extra monsters per night; health factor that compounds nightly; boss every n nights; share of a fallen city's wave that moves on
    AI_INCOME: { easy: 0.8, normal: 1, hard: 1.25 }
  };

  // One color per seat, used on the city strip and in the charts. Checked for color blindness.
  const COLORS = ["#188a70", "#ae3432", "#6944c7", "#248aec", "#be6da4", "#ab7827"];

  // Damage type against armor type.
  const ARMOR = {
    pierce: { light: 1.4, armored: 0.6, spirit: 1 },
    blast: { light: 1, armored: 1.4, spirit: 0.6 },
    magic: { light: 0.6, armored: 1, spirit: 1.4 }
  };

  // Damage and monster health are large whole numbers, so that rounding never matters. cd is in ticks; ws = Workshop level required. The dune is a wall: it blocks and does nothing else.
  const TOWERS = {
    dune: { name: "Sand dune", cost: 10, wall: true, range: 0, ws: 0, desc: "A cheap barrier. Monsters walk around it. Drag to place a line, and build towers on top later." },
    ballista: { name: "Ballista", cost: 65, dmg: 120, range: 3.4, cd: 16, type: "pierce", air: true, ground: true, ws: 0, desc: "Long-range bolts. Hits flyers." },
    mortar: { name: "Sand mortar", cost: 125, dmg: 220, range: 4.2, cd: 40, splash: 1.1, type: "blast", ground: true, ws: 0, desc: "Splash damage. Ground only." },
    obelisk: { name: "Mirage obelisk", cost: 105, dmg: 30, range: 2.2, cd: 10, slow: 0.3, slowT: 20, type: "magic", ground: true, ws: 0, desc: "Slows everything around it." },
    nest: { name: "Scorpion nest", cost: 115, dmg: 50, range: 2.8, cd: 20, poison: 40, poisonT: 80, stacks: 5, type: "pierce", ground: true, ws: 1, desc: "Poison that stacks on one target." },
    mirror: { name: "Sun mirror", cost: 160, dmg: 30, range: 3, cd: 4, ramp: 0.06, rampMax: 2.5, type: "magic", ground: true, ws: 1, desc: "A beam that burns hotter the longer it holds." },
    spire: { name: "Storm spire", cost: 250, dmg: 300, range: 3.6, cd: 28, chain: 3, chainR: 2.2, type: "magic", air: true, ground: true, ws: 2, desc: "Lightning that jumps. Hits flyers." }
  };

  // speed is tiles per second; lair = Lair level required.
  const MONSTERS = {
    jackal: { name: "Jackal", cost: 3, water: 1, hp: 380, speed: 1.7, armor: "light", leak: 1, lair: 1, desc: "Cheap and fast. Best in packs." },
    scarab: { name: "Scarab", cost: 10, water: 2, hp: 1350, speed: 0.85, armor: "armored", leak: 2, lair: 1, desc: "Slow, thick shell." },
    vulture: { name: "Vulture", cost: 14, water: 2, hp: 620, speed: 1.2, armor: "light", fly: true, leak: 2, lair: 2, desc: "Flies straight over the maze." },
    mummy: { name: "Mummy", cost: 14, water: 2, hp: 1300, speed: 0.85, armor: "spirit", revive: 0.5, leak: 3, lair: 2, desc: "Rises again once." },
    djinn: { name: "Djinn", cost: 14, water: 3, hp: 1900, speed: 1.05, armor: "spirit", blink: 2, blinkCd: 80, leak: 4, lair: 3, desc: "Blinks forward along the path." },
    sandworm: { name: "Sandworm", cost: 62, water: 12, hp: 13000, speed: 0.55, armor: "armored", stunR: 1.7, stunCd: 70, stunT: 30, leak: 12, lair: 3, desc: "Boss. Silences nearby towers." }
  };

  // Arrays are indexed by level - 1.
  const BUILDINGS = {
    house: { name: "House", cost: [55, 90, 170], housing: [12, 27, 54], desc: "Homes for citizens, who pay tax and drink water." },
    well: { name: "Well", cost: [50, 80, 150], water: [30, 62, 120], store: [40, 110, 220], desc: "Draws and stores water." },
    bazaar: { name: "Bazaar", cost: [110, 180, 320], gold: [28, 62, 125], tax: [0.05, 0.1, 0.15], desc: "Daily gold and a tax bonus." },
    lair: { name: "Monster lair", cost: [90, 220, 480], max: 1, desc: "Breeds monsters to attack rivals. Each level unlocks two more." },
    workshop: { name: "Workshop", cost: [130, 320], max: 1, desc: "Unlocks tower tiers and new towers." }
  };

  const WONDER = [
    { name: "Foundation", gold: 1250, water: 80 },
    { name: "Colonnade", gold: 1900, water: 140 },
    { name: "Golden dome", gold: 2600, water: 200 }
  ];

  // Free pack that arrives every night, by night number (split between living rivals).
  // [monster, first night, count at first night, extra per night, every n nights]
  const WAVES = [
    ["jackal", 1, 7, 1.3, 1],
    ["scarab", 3, 2, 0.8, 1],
    ["vulture", 5, 3, 0.7, 2],
    ["mummy", 7, 3, 0.8, 2],
    ["djinn", 11, 2, 0.8, 2],
    ["sandworm", 15, 1, 0.34, 3]
  ];

  // ---- skill trees -------------------------------------------------------
  // node: { id, name, desc, cost, req, excl, fx }; cost is in points, turned into gold at the end
  // fx entries: [stat, op, value] with op "mul" (x * v), "add" (x + v) or "set".
  const TREES = {};

  function towerTree(key, n) {
    const p = "t." + key + ".";
    const mk = (k, req, cost, a, excl) => ({ id: p + k, name: a[0], desc: a[1], fx: a[2], cost, req: req ? [p + req] : [], excl: excl ? p + excl : null });
    TREES["t." + key] = {
      key: "t." + key, group: "Towers", name: TOWERS[key].name, icon: key, shape: "tower",
      nodes: [
        mk("r", null, 8, n[0]),
        mk("a1", "r", 14, n[1]), mk("b1", "r", 14, n[2]),
        mk("a2", "a1", 26, n[3]), mk("b2", "b1", 26, n[4]),
        mk("ca", "a2", 50, n[5], "cb"), mk("cb", "b2", 50, n[6], "ca")
      ]
    };
  }

  towerTree("ballista", [
    ["Tempered bolts", "+15% damage", [["dmg", "mul", 1.15]]],
    ["Greased winch", "+15% fire rate", [["cd", "mul", 0.87]]],
    ["Heavy bolts", "+20% damage", [["dmg", "mul", 1.2]]],
    ["Drilled crews", "+25% fire rate", [["cd", "mul", 0.8]]],
    ["Tall mounts", "+0.6 range, +10% damage", [["range", "add", 0.6], ["dmg", "mul", 1.1]]],
    ["Twin bolts", "Fires at two targets", [["multi", "set", 2]]],
    ["Shellbreaker", "Ignores armor weakness, +25% damage", [["trueDmg", "set", 1], ["dmg", "mul", 1.25]]]
  ]);
  towerTree("mortar", [
    ["Packed shot", "+15% damage", [["dmg", "mul", 1.15]]],
    ["Wide burst", "+20% blast radius", [["splash", "mul", 1.2]]],
    ["Fast fuses", "+18% fire rate", [["cd", "mul", 0.85]]],
    ["Glass shards", "+25% damage", [["dmg", "mul", 1.25]]],
    ["Long barrels", "+0.8 range, +10% fire rate", [["range", "add", 0.8], ["cd", "mul", 0.91]]],
    ["Firestorm", "Blasts burn for 40% extra damage", [["burn", "set", 0.4]]],
    ["Concussion", "Blasts stun for 0.4 seconds", [["stun", "set", 8]]]
  ]);
  towerTree("obelisk", [
    ["Shimmer", "Slow is 5 points stronger", [["slow", "add", 0.05]]],
    ["Heat haze", "Slow is 7 points stronger", [["slow", "add", 0.07]]],
    ["Wide mirage", "+0.4 range", [["range", "add", 0.4]]],
    ["Quicksand", "Slow is 8 points stronger", [["slow", "add", 0.08]]],
    ["Searing light", "Triple damage", [["dmg", "mul", 3]]],
    ["Sands of time", "Slowed monsters take 20% more damage", [["vuln", "set", 1.2]]],
    ["Lost in the haze", "Pulses can stun for 0.8 seconds", [["stun", "set", 16], ["stunP", "set", 0.05]]]
  ]);
  towerTree("nest", [
    ["Potent venom", "+15% poison", [["poison", "mul", 1.15]]],
    ["Brood", "+2 poison stacks", [["stacks", "add", 2]]],
    ["Slow rot", "Poison lasts 40% longer", [["poisonT", "mul", 1.4]]],
    ["Black venom", "+30% poison", [["poison", "mul", 1.3]]],
    ["Long stingers", "+0.6 range, +15% attack rate", [["range", "add", 0.6], ["cd", "mul", 0.87]]],
    ["Contagion", "A poisoned death spreads its poison", [["spread", "set", 1]]],
    ["Paralysis", "Poison also slows by 25%", [["poisonSlow", "set", 0.25]]]
  ]);
  towerTree("mirror", [
    ["Polished bronze", "+15% damage", [["dmg", "mul", 1.15]]],
    ["Quick focus", "Heats up 50% faster", [["ramp", "mul", 1.5]]],
    ["Broad dish", "+0.4 range", [["range", "add", 0.4]]],
    ["White heat", "+1 to maximum heat", [["rampMax", "add", 1]]],
    ["Silvered glass", "+25% damage", [["dmg", "mul", 1.25]]],
    ["Split beam", "Burns two targets", [["multi", "set", 2]]],
    ["Incinerate", "Destroys non-boss targets under 12% health", [["execute", "set", 0.12]]]
  ]);
  towerTree("spire", [
    ["Charged air", "+15% damage", [["dmg", "mul", 1.15]]],
    ["Forked arc", "+1 jump", [["chain", "add", 1]]],
    ["High voltage", "+20% damage", [["dmg", "mul", 1.2]]],
    ["Storm web", "+2 jumps, longer reach", [["chain", "add", 2], ["chainR", "add", 0.4]]],
    ["Rolling thunder", "+20% fire rate, +0.4 range", [["cd", "mul", 0.83], ["range", "add", 0.4]]],
    ["Static field", "Hits stun for 0.3 seconds", [["stun", "set", 6]]],
    ["Thunderhead", "The first target takes double damage", [["first", "set", 2]]]
  ]);

  function monsterTree(key, n) {
    const p = "m." + key + ".";
    const mk = (k, req, cost, a) => ({ id: p + k, name: a[0], desc: a[1], fx: a[2], cost, req: req ? [p + req] : [], excl: null });
    TREES["m." + key] = {
      key: "m." + key, group: "Monsters", name: MONSTERS[key].name, icon: key, shape: "monster",
      nodes: [mk("r", null, 8, n[0]), mk("a1", "r", 15, n[1]), mk("b1", "r", 15, n[2]), mk("a2", "a1", 30, n[3]), mk("b2", "b1", 30, n[4])]
    };
  }
  monsterTree("jackal", [
    ["Lean hunters", "+15% health", [["hp", "mul", 1.15]]],
    ["Thick hides", "+25% health", [["hp", "mul", 1.25]]],
    ["Fleet paws", "+12% speed", [["speed", "mul", 1.12]]],
    ["Alpha blood", "+35% health", [["hp", "mul", 1.35]]],
    ["Great pack", "One free jackal for every four sent", [["bonus", "set", 4]]]
  ]);
  monsterTree("scarab", [
    ["Hard shell", "+15% health", [["hp", "mul", 1.15]]],
    ["Bronze shell", "Takes 12% less damage", [["resist", "mul", 0.88]]],
    ["Quick legs", "+15% speed", [["speed", "mul", 1.15]]],
    ["Obsidian shell", "Takes 18% less damage", [["resist", "mul", 0.82]]],
    ["Ram horns", "+2 damage to the city", [["leak", "add", 2]]]
  ]);
  monsterTree("vulture", [
    ["Strong wings", "+15% health", [["hp", "mul", 1.15]]],
    ["Desert plumage", "+30% health", [["hp", "mul", 1.3]]],
    ["Tailwind", "+15% speed", [["speed", "mul", 1.15]]],
    ["Bone armor", "Takes 20% less damage", [["resist", "mul", 0.8]]],
    ["Carrion raid", "+2 damage to the city", [["leak", "add", 2]]]
  ]);
  monsterTree("mummy", [
    ["Fresh linen", "+15% health", [["hp", "mul", 1.15]]],
    ["Royal burial", "+25% health", [["hp", "mul", 1.25]]],
    ["Restless", "+15% speed", [["speed", "mul", 1.15]]],
    ["Eternal life", "Rises with 90% health", [["revive", "set", 0.9]]],
    ["Curse bearer", "Cannot be slowed", [["noSlow", "set", 1]]]
  ]);
  monsterTree("djinn", [
    ["Smokeless fire", "+15% health", [["hp", "mul", 1.15]]],
    ["Bound in brass", "+25% health", [["hp", "mul", 1.25]]],
    ["Swift wind", "Blinks 25% more often", [["blinkCd", "mul", 0.8]]],
    ["Half-seen", "Takes 18% less damage", [["resist", "mul", 0.82]]],
    ["Far step", "Blinks one tile further", [["blink", "add", 1]]]
  ]);
  monsterTree("sandworm", [
    ["Old hunger", "+15% health", [["hp", "mul", 1.15]]],
    ["Stone hide", "Takes 15% less damage", [["resist", "mul", 0.85]]],
    ["Tremor", "Silences towers further away", [["stunR", "add", 0.6]]],
    ["Ancient one", "+30% health", [["hp", "mul", 1.3]]],
    ["Deep quake", "Silence lasts 60% longer", [["stunT", "mul", 1.6]]]
  ]);

  // Five two-step chains each.
  function chainTree(key, name, icon, rows) {
    const nodes = [];
    rows.forEach((r, i) => {
      const a = key + "." + i + "a", b = key + "." + i + "b";
      nodes.push({ id: a, name: r[0][0], desc: r[0][1], fx: r[0][2], cost: r[0][3], req: [], excl: null });
      nodes.push({ id: b, name: r[1][0], desc: r[1][1], fx: r[1][2], cost: r[1][3], req: [a], excl: null });
    });
    TREES[key] = { key, group: "Realm", name, icon, shape: "chain", nodes };
  }
  chainTree("def", "Defense", "wall", [
    [["Mudbrick walls", "+25 city health", [["cityHp", "add", 25]], 12], ["Granite walls", "+50 city health", [["cityHp", "add", 50]], 30]],
    [["Night masons", "+4 city health each morning", [["regen", "add", 4]], 12], ["Master masons", "+8 city health each morning", [["regen", "add", 8]], 30]],
    [["War council", "All towers +6% damage", [["towerDmg", "mul", 1.06]], 20], ["Veteran crews", "All towers +10% damage", [["towerDmg", "mul", 1.1]], 45]],
    [["Watchfires", "All towers +0.2 range", [["towerRange", "add", 0.2]], 20], ["Full refund", "Towers sell for full price", [["sell", "set", 1]], 20]],
    [["Bounty law", "+50% gold from kills", [["bounty", "mul", 1.5]], 12], ["Merciless dawn", "Dawn burns three times as hot", [["burnDawn", "mul", 3]], 25]]
  ]);
  chainTree("city", "City", "palace", [
    [["Fair tax", "+10% tax", [["tax", "mul", 1.1]], 14], ["Royal mint", "+15% tax", [["tax", "mul", 1.15]], 36]],
    [["Deep wells", "+20% water", [["water", "mul", 1.2]], 10], ["Drip gardens", "Citizens drink 25% less", [["thirst", "mul", 0.75]], 22]],
    [["Guild masons", "Buildings cost 10% less", [["buildCost", "mul", 0.9]], 14], ["Grand architects", "Wonder stages cost 15% less", [["wonderCost", "mul", 0.85]], 40]],
    [["Scribes", "All skills cost 8% less", [["skillCost", "mul", 0.92]], 14], ["Great library", "All skills cost 12% less", [["skillCost", "mul", 0.88]], 26]],
    [["Tribute roads", "+15% tribute", [["tribute", "mul", 1.15]], 14], ["Caravan trade", "Bazaars earn 25% more", [["bazaar", "mul", 1.25]], 30]]
  ]);

  const NODES = {};
  for (const k in TREES) for (const n of TREES[k].nodes) { n.tree = k; n.cost = Math.round(n.cost * RULES.SKILL_GOLD); NODES[n.id] = n; }

  // First day on which a guided game shows each piece. AI cities keep to the same days.
  const UNLOCK = { skills: 2, workshop: 3, bazaar: 3, lair: 4, wonder: 6 };

  DTD.data = { TPS, RULES, COLORS, ARMOR, TOWERS, MONSTERS, BUILDINGS, WONDER, WAVES, TREES, NODES, UNLOCK };
})(typeof globalThis !== "undefined" ? globalThis : this);
