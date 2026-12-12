// Для тестов в Node: Sources.gs — обычный JS с module.exports в конце.
const fs = require("fs"), path = require("path"), Module = require("module");
const file = path.join(__dirname, "Sources.gs");
const m = new Module(file, module);
m.filename = file;
m._compile(fs.readFileSync(file, "utf8"), file);
module.exports = m.exports;
