// Загрузка MapLibre и стиля карты: локальная библиотека, проверка ответа, запасные тайлы без Cloudflare.
(function (root) {
  const LIB = {js: "vendor/maplibre-gl/maplibre-gl.js?v=1", css: "vendor/maplibre-gl/maplibre-gl.css?v=1"};
  const ATTR = "data-map-attrib";
  const OFM = "https://tiles.openfreemap.org";
  const VT = "https://tiles.versatiles.org";
  const TIMEOUT = 8000;
  const cache = {};

  const safariJson = msg => /did not match the expected pattern|Unexpected token|JSON/i.test(String(msg || ""));

  function explainMapError(err, stage) {
    const raw = String((err && err.message) || err || "");
    if (err && err.name === "AbortError") return `${stage}: нет ответа`;
    if (safariJson(raw)) return `${stage}: ответ не JSON`;
    if (/Failed to fetch|Load failed|NetworkError|network/i.test(raw)) return `${stage}: нет сети`;
    if (raw.startsWith(stage)) return raw;
    return raw ? `${stage}: ${raw}` : `${stage}: карта не загрузилась`;
  }

  async function fetchJson(url, stage, ms = TIMEOUT) {
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = setTimeout(() => ctl && ctl.abort(), ms);
    try {
      const res = await fetch(url, ctl ? {signal: ctl.signal} : {});
      if (!res.ok) throw new Error(`${stage}: HTTP ${res.status}`);
      const ct = String((res.headers && res.headers.get && res.headers.get("content-type")) || "");
      const text = await res.text();
      if (!String(text || "").trim()) throw new Error(`${stage}: пустой ответ`);
      if (ct && !/json|javascript|text\/plain/i.test(ct) && /^\s*</.test(text)) throw new Error(`${stage}: ответ не JSON (${ct.split(";")[0]})`);
      try { return JSON.parse(text); }
      catch (err) { throw new Error(`${stage}: ответ не JSON`); }
    } catch (err) {
      throw new Error(explainMapError(err, stage));
    } finally { clearTimeout(timer); }
  }

  function russify(style) {
    for (const layer of style.layers || []) {
      const layout = layer.layout;
      if (layout && layout["text-field"] && JSON.stringify(layout["text-field"]).includes("name")) {
        layout["text-field"] = ["coalesce", ["get", "name:ru"], ["get", "name_ru"], ["get", "name"]];
      }
    }
    return style;
  }

  function localStyle(dark) {
    const bg = dark ? "#1B1F27" : "#F2F3F0";
    const water = dark ? "#243044" : "#C2C8CA";
    const road = dark ? "#3A4150" : "#FFFFFF";
    const road2 = dark ? "#2A3140" : "#E6E6E6";
    const text = dark ? "#D5D8E0" : "#333333";
    const halo = dark ? "#1B1F27" : "#FFFFFF";
    return {
      version: 8,
      sources: {vt: {type: "vector", tiles: [`${VT}/tiles/osm-vector/{z}/{x}/{y}`], maxzoom: 14,
        attribution: "© OpenStreetMap"}},
      glyphs: `${VT}/assets/glyphs/{fontstack}/{range}.pbf`,
      layers: [
        {id: "bg", type: "background", paint: {"background-color": bg}},
        {id: "water", type: "fill", source: "vt", "source-layer": "water_polygons", paint: {"fill-color": water}},
        {id: "road-minor", type: "line", source: "vt", "source-layer": "streets",
          filter: ["match", ["get", "kind"], ["motorway", "trunk", "primary", "secondary"], false, true],
          paint: {"line-color": road2, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.6, 14, 2]}},
        {id: "road-major", type: "line", source: "vt", "source-layer": "streets",
          filter: ["match", ["get", "kind"], ["motorway", "trunk", "primary", "secondary"], true, false],
          paint: {"line-color": road, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.2, 14, 4]}},
        {id: "place", type: "symbol", source: "vt", "source-layer": "place_labels",
          layout: {"text-field": ["coalesce", ["get", "name_ru"], ["get", "name"]], "text-font": ["noto_sans_regular"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 8, 11, 14, 14]},
          paint: {"text-color": text, "text-halo-color": halo, "text-halo-width": 1.2}},
        {id: "street-name", type: "symbol", source: "vt", "source-layer": "street_labels", minzoom: 12,
          layout: {"symbol-placement": "line", "text-field": ["coalesce", ["get", "name_ru"], ["get", "name"]],
            "text-font": ["noto_sans_regular"], "text-size": 11},
          paint: {"text-color": text, "text-halo-color": halo, "text-halo-width": 1}}
      ]
    };
  }

  async function loadOpenFreeMap(dark) {
    const style = await fetchJson(`${OFM}/styles/${dark ? "dark" : "positron"}`, "Стиль карты");
    if (!style || !Array.isArray(style.layers)) throw new Error("Стиль карты: нет слоёв");
    const planet = await fetchJson(`${OFM}/planet`, "Плитки карты");
    if (!planet || !(planet.tiles || planet.tilejson)) throw new Error("Плитки карты: нет TileJSON");
    return {style: russify(style), provider: "openfreemap"};
  }

  async function loadVersatiles(dark) {
    const name = dark ? "colorful-dark" : "muted";
    const style = await fetchJson(`${VT}/assets/styles/${name}/style.json`, "Запасной стиль");
    if (!style || !Array.isArray(style.layers)) throw new Error("Запасной стиль: нет слоёв");
    return {style: russify(style), provider: "versatiles"};
  }

  async function loadStyle(dark) {
    const key = dark ? "dark" : "light";
    if (cache[key]) return cache[key];
    let last = "";
    try { return cache[key] = await loadOpenFreeMap(dark); }
    catch (err) { last = err.message; }
    try { return cache[key] = await loadVersatiles(dark); }
    catch (err) { last = err.message; }
    return cache[key] = {style: localStyle(dark), provider: "local", reason: last};
  }

  async function fallbackStyle(dark, failed) {
    const key = dark ? "dark" : "light";
    delete cache[key];
    if (failed === "openfreemap") {
      try { return cache[key] = await loadVersatiles(dark); }
      catch {}
    }
    return cache[key] = {style: localStyle(dark), provider: "local"};
  }

  function loadLib() {
    if (root.maplibregl) return Promise.resolve();
    return new Promise((ok, fail) => {
      const doc = root.document;
      const css = Object.assign(doc.createElement("link"), {rel: "stylesheet", href: LIB.css});
      const js = Object.assign(doc.createElement("script"), {src: LIB.js});
      js.onload = () => root.maplibregl ? ok() : fail(new Error("Библиотека карты: скрипт без MapLibre"));
      js.onerror = () => { css.remove(); js.remove(); fail(new Error("Библиотека карты: локальный файл не загрузился")); };
      doc.head.append(css, js);
    });
  }

  function markFallback(container, provider) {
    const el = typeof container === "string" ? root.document.getElementById(container) : container;
    const box = el && (el.closest(".m-map") || el.closest("#mapbox") || el);
    if (box) box.classList.toggle("map-fb", provider && provider !== "openfreemap");
  }

  function collapseAttrib(map) {
    const el = map && map.getContainer && map.getContainer().querySelector(".maplibregl-ctrl-attrib");
    if (!el) return;
    el.classList.add("maplibregl-compact");
    el.classList.remove("maplibregl-compact-show");
    el.removeAttribute("open");
  }

  function syncAttrib(map, provider) {
    if (!map) return;
    markFallback(map.getContainer(), provider);
    if (!provider || provider === "openfreemap") return;
    const box = map.getContainer();
    if (!box.querySelector(".maplibregl-ctrl-attrib") && root.maplibregl && root.maplibregl.AttributionControl) {
      map.addControl(new root.maplibregl.AttributionControl({compact: true}), "bottom-right");
      box.setAttribute(ATTR, "1");
    }
    collapseAttrib(map);
    map.once("idle", () => collapseAttrib(map));
  }

  function watchTiles(map, dark, provider, apply) {
    if (!map || provider === "local") return;
    let switched = false;
    map.on("error", ev => {
      if (switched) return;
      const id = ev && (ev.sourceId || (ev.source && ev.source.id) || "");
      const msg = String((ev && ev.error && ev.error.message) || "");
      const ofm = provider === "openfreemap" && (id === "openmaptiles" || /openfreemap|planet/i.test(msg));
      const vt = provider === "versatiles" && (/versatiles/i.test(id) || /versatiles/i.test(msg));
      if (!ofm && !vt) return;
      switched = true;
      fallbackStyle(dark, provider).then(apply).catch(() => {});
    });
  }

  function createMap(opts) {
    try { return new root.maplibregl.Map(opts); }
    catch (err) { throw new Error(explainMapError(err, "Запуск карты")); }
  }

  root.MapBoot = {LIB, TIMEOUT, fetchJson, loadStyle, fallbackStyle, loadLib, russify, localStyle,
    explainMapError, markFallback, syncAttrib, collapseAttrib, watchTiles, createMap,
    clearCache: () => { for (const k of Object.keys(cache)) delete cache[k]; }};
})(typeof window !== "undefined" ? window : globalThis);
