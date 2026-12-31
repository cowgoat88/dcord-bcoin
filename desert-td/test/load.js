// Loads the browser scripts into Node, in the order index.html uses.
for (const f of ["data", "path", "sim", "ai", "score"]) require("../js/" + f + ".js");
module.exports = globalThis.DTD;
