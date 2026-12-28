// What each level asks, and the one-line navigation note shown after an answer.
(function (root) {
  "use strict";

  // Keys are IAU abbreviations. "anchor" names the star that must be well up when the
  // middle of the figure is too far south to climb 20 degrees at 40 N.
  const CONSTELLATIONS = {
    UMa: { means: "the Great Bear", note: "The two stars at the end of the Dipper's bowl, Merak and Dubhe, point to Polaris." },
    UMi: { means: "the Little Bear", note: "Polaris ends its tail. Polaris marks north, and its height is close to your latitude." },
    Cas: { means: "the Queen", note: "The W sits across the pole from the Big Dipper, so it shows the way north when the Dipper is low." },
    Ori: { means: "the Hunter", note: "Lies on the celestial equator. Mintaka, in the belt, rises almost due east and sets almost due west." },
    Cyg: { means: "the Swan", note: "Its brightest star, Deneb, is one corner of the Summer Triangle." },
    Cep: { means: "the King", note: "Sits beside Cassiopeia on the way to Polaris. Its stars make a child's drawing of a house, with the roof toward Polaris." },
    Dra: { means: "the Dragon", note: "Winds between the two Dippers. Eltanin, in its head, is a navigation star." },
    Per: { means: "the Hero", note: "Lies between Cassiopeia and Capella. Mirfak, its brightest star, is a navigation star." },
    Aur: { means: "the Charioteer", note: "Holds Capella, the nearest to the pole of the sky's very brightest stars." },
    Tau: { means: "the Bull", note: "Orion's belt points northwest to its bright eye, Aldebaran." },
    Gem: { means: "the Twins", note: "Pollux is the navigation star here. Castor, its twin, is slightly fainter." },
    CMa: { means: "the Great Dog", note: "Home of Sirius, the brightest star in the night sky and an easy sextant target." },
    CMi: { means: "the Little Dog", note: "Two stars and little else. Bright Procyon forms a triangle with Sirius and Betelgeuse." },
    Leo: { means: "the Lion", note: "Regulus, at the foot of the sickle, lies almost on the path the Sun and Moon follow." },
    Boo: { means: "the Herdsman", note: "Follow the curve of the Dipper's handle to reach Arcturus at its base." },
    Vir: { means: "the Maiden", note: "Carry the handle's curve past Arcturus to reach Spica." },
    Lyr: { means: "the Lyre", note: "Tiny figure, brilliant star: Vega is the brightest corner of the Summer Triangle." },
    Aql: { means: "the Eagle", note: "Altair is the southern corner of the Summer Triangle." },
    Sco: { means: "the Scorpion", note: "Red Antares marks its heart, low in the south on summer nights.", anchor: "Antares" },
    Sgr: { means: "the Archer", note: "Its brightest stars outline a teapot. Nunki, in the handle, is a navigation star." },
    Peg: { means: "the Winged Horse", note: "The Great Square is a landmark of autumn. Its western side points south to Fomalhaut." },
    And: { means: "the Princess", note: "Alpheratz joins it to the Great Square and is a navigation star." },
  };

  const STARS = {
    Polaris: "Less than 1° from true north. Its height above the horizon is close to your latitude.",
    Alpheratz: "Northeast corner of the Great Square, where Andromeda meets Pegasus.",
    Schedar: "Brightest star of Cassiopeia, at one of the lower points of the W.",
    Diphda: "Brightest star of Cetus, alone in a dim part of the southern autumn sky.",
    Hamal: "Brightest star of Aries, between the Great Square and the Pleiades.",
    Menkar: "Marks the head of Cetus, southwest of Taurus.",
    Mirfak: "Brightest star of Perseus, between Cassiopeia and Capella.",
    Aldebaran: "Orange eye of Taurus. Follow Orion's belt northwest to find it.",
    Rigel: "Blue-white foot of Orion, diagonally opposite Betelgeuse.",
    Capella: "Nearest to the pole of the very brightest stars. At 40° N it sets for only about four hours a day.",
    Bellatrix: "Orion's western shoulder.",
    Elnath: "Tip of the northern horn of Taurus, shared with the outline of Auriga.",
    Alnilam: "Middle star of Orion's belt, just south of the celestial equator.",
    Betelgeuse: "Orion's red eastern shoulder. Its brightness varies noticeably.",
    Sirius: "Brightest star in the night sky. Orion's belt points southeast to it.",
    Adhara: "Second brightest in Canis Major, south of Sirius.",
    Procyon: "Forms the Winter Triangle with Sirius and Betelgeuse.",
    Pollux: "The brighter and more orange of the Gemini twins.",
    Alphard: "Called the solitary one: the only bright star in its part of Hydra.",
    Regulus: "Foot of Leo's sickle, almost on the path of the Sun, Moon and planets.",
    Dubhe: "Outer pointer of the Big Dipper. Polaris is about five pointer-gaps beyond it.",
    Denebola: "Tail of Leo, east of Regulus.",
    Gienah: "Corner of the small four-sided figure of Corvus, near Spica.",
    Alioth: "Brightest star of the Big Dipper, in the handle next to the bowl.",
    Spica: "Arc to Arcturus, then carry the curve on to Spica.",
    Alkaid: "End of the Big Dipper's handle, where the arc to Arcturus begins.",
    Arcturus: "Brightest star north of the celestial equator. The Dipper's handle curves to it.",
    Kochab: "Brightest star in the Little Dipper's bowl. It circles close to Polaris.",
    Zubenelgenubi: "The southern claw: a wide pair in Libra, between Spica and Antares.",
    Alphecca: "The jewel of Corona Borealis, the half-circle east of Boötes.",
    Antares: "Red heart of Scorpius, low in the south in summer.",
    Sabik: "In Ophiuchus, north of Antares.",
    Rasalhague: "Head of Ophiuchus, roughly between Vega and Antares.",
    Eltanin: "Brightest star of Draco, in the dragon's head near Vega.",
    Vega: "Brightest corner of the Summer Triangle, nearly overhead at 40° N on summer nights.",
    Nunki: "In the handle of the Sagittarius teapot.",
    Altair: "Southern corner of the Summer Triangle, with a fainter star close on each side.",
    Deneb: "Tail of the Swan, at the northeast corner of the Summer Triangle.",
    Enif: "Nose of Pegasus, west of the Great Square.",
    Fomalhaut: "A lone bright star low in the south in autumn. The Square's western side points to it.",
    Markab: "Southwest corner of the Great Square.",
  };

  // The standard almanac list has 57 stars. These 17 never climb 20 degrees at 40 N.
  const TOO_FAR_SOUTH = ["Acamar", "Achernar", "Acrux", "Al Na'ir", "Ankaa", "Atria", "Avior", "Canopus",
    "Gacrux", "Hadar", "Kaus Australis", "Menkent", "Miaplacidus", "Peacock", "Rigil Kentaurus", "Shaula", "Suhail"];

  const HOPS = [
    { id: "pointers", path: ["Merak", "Dubhe", "Polaris"],
      clue: "Use the Big Dipper's two pointer stars to reach the pole star.",
      note: "Merak to Dubhe, then about five times that gap, lands on Polaris." },
    { id: "arc", path: ["Alkaid", "Arcturus", "Spica"],
      clue: "From the end of the Dipper's handle, follow the arc through two bright stars.",
      note: "Arc to Arcturus, then speed on to Spica." },
    { id: "belt-sirius", path: ["Mintaka", "Alnilam", "Alnitak", "Sirius"],
      clue: "Run along Orion's belt from west to east and on to the brightest star.",
      note: "Orion's belt points southeast to Sirius." },
    { id: "belt-aldebaran", path: ["Alnitak", "Alnilam", "Mintaka", "Aldebaran"],
      clue: "Run along Orion's belt from east to west and on to the eye of the Bull.",
      note: "The other way along the belt points northwest to Aldebaran." },
    { id: "triangle", path: ["Vega", "Deneb", "Altair"],
      clue: "Trace the Summer Triangle: brightest corner, the Swan's tail, then the Eagle.",
      note: "Vega, Deneb and Altair are all navigation stars and share the sky for much of the year." },
  ];

  // Real places, so every latitude answer means somewhere. Degrees north.
  const PLACES = { "Mexico City": 19.4, Honolulu: 21.3, Havana: 23.1, Miami: 25.8, Delhi: 28.6, Cairo: 30.0, "Los Angeles": 34.1,
    Tokyo: 35.7, Athens: 38.0, Denver: 39.7, "New York": 40.7, Rome: 41.9, Toronto: 43.7, Seattle: 47.6, Paris: 48.9,
    London: 51.5, Berlin: 52.5, Edinburgh: 56.0, Stockholm: 59.3 };
  // Bright stars that cross the south side of the sky from every place above.
  const SOUTHERN = ["Sirius", "Rigel", "Betelgeuse", "Aldebaran", "Procyon", "Regulus", "Spica", "Arcturus", "Altair", "Antares"];

  const CON_1 = ["UMa", "UMi", "Cas", "Ori", "Cyg"];
  const LEVELS = [
    { id: "signposts", name: "Signposts", kind: "con", items: CON_1, blurb: "Five figures that lead to everything else" },
    { id: "pole", name: "Around the pole", kind: "con", items: CON_1.concat("Cep", "Dra", "Per", "Aur"), blurb: "Northern figures, up for most or all of the year" },
    { id: "winter", name: "Winter and spring", kind: "con", items: ["Tau", "Gem", "CMa", "CMi", "Leo", "Boo", "Vir"], blurb: "Seven homes of bright navigation stars" },
    { id: "summer", name: "Summer and autumn", kind: "con", items: ["Lyr", "Aql", "Sco", "Sgr", "Peg", "And"], blurb: "The rest of the year's landmarks" },
    { id: "keystars", name: "Key stars", kind: "star", items: ["Polaris", "Dubhe", "Sirius", "Capella", "Vega", "Arcturus", "Rigel", "Betelgeuse", "Aldebaran", "Spica", "Altair", "Deneb"], blurb: "Twelve stars to know on sight" },
    { id: "hopping", name: "Star-hopping", kind: "hop", items: HOPS.map((h) => h.id), blurb: "Travel from what you know to what you need" },
    { id: "navigator", name: "The navigator's list", kind: "star", items: Object.keys(STARS), blurb: "Polaris and 40 almanac stars" },
    { id: "north", name: "Find north", kind: "north", items: Object.keys(PLACES), after: "keystars", blurb: "Take a true heading from the stars, no compass" },
    { id: "polaris", name: "Latitude from Polaris", kind: "polaris", items: Object.keys(PLACES), after: "north", blurb: "One measurement tells how far north you are" },
    { id: "south", name: "Latitude from the south", kind: "south", items: SOUTHERN, after: "polaris", blurb: "When cloud hides Polaris, use a star due south" },
  ];

  // Shown before a level starts.
  const HOW = {
    con: "Find a named constellation, or name a marked one. The figure lines fade and then vanish as the round goes on. The whole round stays at one place and date.",
    star: "Find a named star, or name a circled one. The figure lines fade and then vanish as the round goes on. The whole round stays at one place and date.",
    hop: "Tap stars in order along a route that leads from an easy one to a useful one. The whole round stays at one place and date.",
    north: "Turn the view until the line stands on true north, then mark it. Polaris stands almost exactly over true north. The whole round stays at one place and date.",
    polaris: "Measure the zenith angle of Polaris: how far it is from straight overhead. Your latitude is 90° minus that angle. The round is a voyage on one date, so only the latitude changes.",
    south: "Measure the zenith angle of a star that is due south. Your latitude is that angle plus the star's declination, or minus it if the declination is south. The round is a voyage on one date.",
  };

  const api = { HOW, CONSTELLATIONS, STARS, TOO_FAR_SOUTH, HOPS, PLACES, SOUTHERN, LEVELS };
  if (typeof module !== "undefined") module.exports = api;
  else root.Levels = api;
})(this);
