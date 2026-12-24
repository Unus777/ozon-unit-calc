// Phone header keeps the Almaly wordmark after the entry animation.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = f => fs.readFileSync(__dirname + "/" + f, "utf8");

const idx = read("index.html");
const intro = read("platform/intro.css");
const mgr = read("manager.css");

assert.match(mgr, /@media\(max-width:719px\)\{[\s\S]*?\.m-top \.logo\.m-mob\{display:none\}/);
assert.match(intro, /\.mgr \.m-top \.logo\.m-mob\.unit-logo \{ display:grid; width:78px; \}/);
assert.doesNotMatch(intro, /unit-intro-out/);
assert.match(idx, /platform\/intro\.css\?v=2/);
assert.match(idx, /platform\/intro\.js\?v=2/);
assert.match(read("platform/intro.js"), /tablet\.offsetWidth \? tablet : title/);
console.log("test-intro-logo: ok");
