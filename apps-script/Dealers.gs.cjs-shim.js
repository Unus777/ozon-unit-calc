// Для тестов в Node: Dealers.gs — обычный JS с module.exports в конце.
const fs = require("fs"), path = require("path"), Module = require("module");
const file = path.join(__dirname, "Dealers.gs");
const m = new Module(file, module);
m.filename = file;
m._compile(fs.readFileSync(file, "utf8"), file);
module.exports = m.exports;
