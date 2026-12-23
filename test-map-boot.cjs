// Загрузка стиля карты: HTTP/HTML/пустой ответ/таймаут и переход на запасные тайлы.
const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");

const src = fs.readFileSync(__dirname + "/map-boot.js", "utf8");
function boot(fetchImpl) {
  const ctx = {console, AbortController, setTimeout, clearTimeout, fetch: fetchImpl, URL};
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  ctx.MapBoot.clearCache();
  return ctx.MapBoot;
}
const jsonRes = (body, status = 200, type = "application/json") => ({
  ok: status >= 200 && status < 300, status,
  headers: {get: k => k.toLowerCase() === "content-type" ? type : null},
  text: async () => typeof body === "string" ? body : JSON.stringify(body)
});
const style = {version: 8, layers: [{id: "bg", type: "background", layout: {"text-field": ["get", "name"]}}]};
const planet = {tilejson: "3.0.0", tiles: ["https://tiles.openfreemap.org/planet/x/{z}/{x}/{y}.pbf"]};

(async () => {
  {
    const MapBoot = boot(async () => jsonRes("nope", 503, "text/plain"));
    await assert.rejects(() => MapBoot.fetchJson("https://example.test/s", "Стиль карты"), /Стиль карты: HTTP 503/);
  }
  {
    const MapBoot = boot(async () => jsonRes("<html>blocked</html>", 200, "text/html"));
    await assert.rejects(() => MapBoot.fetchJson("https://example.test/s", "Стиль карты"), /Стиль карты: ответ не JSON/);
    assert.equal(MapBoot.explainMapError(new SyntaxError("The string did not match the expected pattern."), "Стиль карты"),
      "Стиль карты: ответ не JSON");
  }
  {
    const MapBoot = boot(async () => jsonRes("", 200, "application/json"));
    await assert.rejects(() => MapBoot.fetchJson("https://example.test/s", "Стиль карты"), /Стиль карты: пустой ответ/);
  }
  {
    const MapBoot = boot((url, opts) => new Promise((_, reject) => {
      opts?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), {name: "AbortError"})));
    }));
    await assert.rejects(() => MapBoot.fetchJson("https://example.test/s", "Стиль карты", 40), /Стиль карты: нет ответа/);
  }
  {
    const seen = [];
    const MapBoot = boot(async url => {
      seen.push(url);
      if (String(url).includes("openfreemap.org/styles")) return jsonRes("<html>cf</html>", 200, "text/html");
      if (String(url).includes("versatiles.org/assets/styles/muted")) return jsonRes(style);
      throw new Error("unexpected " + url);
    });
    const got = await MapBoot.loadStyle(false);
    assert.equal(got.provider, "versatiles");
    assert.equal(JSON.stringify(got.style.layers[0].layout["text-field"]), JSON.stringify(["coalesce", ["get", "name:ru"], ["get", "name_ru"], ["get", "name"]]));
    assert.ok(seen.some(u => String(u).includes("openfreemap")));
  }
  {
    const MapBoot = boot(async url => {
      if (String(url).includes("openfreemap.org/styles/dark")) return jsonRes(style);
      if (String(url).includes("openfreemap.org/planet")) return jsonRes("<html>planet blocked</html>", 200, "text/html");
      if (String(url).includes("versatiles.org/assets/styles/colorful-dark")) return jsonRes("nope", 502, "text/plain");
      throw new Error("unexpected " + url);
    });
    const got = await MapBoot.loadStyle(true);
    assert.equal(got.provider, "local");
    assert.equal(got.style.layers[0].paint["background-color"], "#1B1F27");
    assert.match(got.style.sources.vt.tiles[0], /tiles\.versatiles\.org/);
  }
  {
    const MapBoot = boot(async url => {
      if (String(url).includes("openfreemap.org/styles/positron")) return jsonRes(style);
      if (String(url).includes("openfreemap.org/planet")) return jsonRes(planet);
      throw new Error("unexpected " + url);
    });
    const got = await MapBoot.loadStyle(false);
    assert.equal(got.provider, "openfreemap");
  }
  {
    const MapBoot = boot(async url => {
      if (String(url).includes("versatiles.org/assets/styles/muted")) return jsonRes(style);
      throw new Error("unexpected " + url);
    });
    const got = await MapBoot.fallbackStyle(false, "openfreemap");
    assert.equal(got.provider, "versatiles");
  }
  assert.match(fs.readFileSync(__dirname + "/index.html", "utf8"), /MapBoot\.loadStyle/);
  assert.match(fs.readFileSync(__dirname + "/courier.html", "utf8"), /MapBoot\.loadStyle/);
  assert.match(fs.readFileSync(__dirname + "/index.html", "utf8"), /MapBoot\.syncAttrib/);
  assert.match(fs.readFileSync(__dirname + "/courier.html", "utf8"), /MapBoot\.syncAttrib/);
  assert.match(fs.readFileSync(__dirname + "/map-boot.js", "utf8"), /AttributionControl/);
  assert.doesNotMatch(fs.readFileSync(__dirname + "/index.html", "utf8"), /tiles\.openfreemap\.org\/styles/);
  assert.doesNotMatch(fs.readFileSync(__dirname + "/courier.html", "utf8"), /tiles\.openfreemap\.org\/styles/);
  console.log("test-map-boot: ok");
})().catch(err => { console.error(err); process.exitCode = 1; });
