// Тест apps-script/CourierGeo.gs. Реальной таблицы нет: SpreadsheetApp — заглушка.
const fs = require("fs"), vm = require("vm"), assert = require("assert");
const SRC = fs.readFileSync(__dirname + "/apps-script/CourierGeo.gs", "utf8");

function sheetMock() {
  const store = { sheets: Object.create(null) };
  function makeSheet(name, header) {
    const rows = header ? [header.slice()] : [];
    let frozen = 0;
    const sh = {
      getName: () => name,
      getLastRow: () => rows.length,
      appendRow: r => { rows.push(r.slice()); },
      setFrozenRows: n => { frozen = n; },
      frozen: () => frozen,
      getRange: (r, c, n, k) => ({
        getValues: () => rows.slice(r - 1, r - 1 + n).map(row => {
          const out = [];
          for (let i = 0; i < k; i++) out.push(row[c - 1 + i] != null ? row[c - 1 + i] : "");
          return out;
        }),
        setValues: vals => {
          for (let i = 0; i < vals.length; i++) {
            const idx = r - 1 + i;
            while (rows.length <= idx) rows.push([]);
            rows[idx] = vals[i].slice();
          }
        },
        clearContent: () => {
          for (let i = 0; i < n; i++) {
            const idx = r - 1 + i;
            if (idx < rows.length) rows[idx] = [rows[idx][0], "", "", "", ""].slice(0, Math.max(rows[idx].length, k));
            // actually clear the 5 geo cells; keep structure
            if (idx < rows.length) {
              const row = rows[idx].slice();
              for (let j = 0; j < k; j++) row[c - 1 + j] = "";
              rows[idx] = row;
            }
          }
        }
      }),
      _rows: rows
    };
    return sh;
  }
  const ss = {
    getSheetByName: name => store.sheets[name] || null,
    insertSheet: name => {
      const sh = makeSheet(name, null);
      store.sheets[name] = sh;
      return sh;
    }
  };
  return { store, ss };
}

function env(o) {
  o = o || {};
  const mock = sheetMock();
  if (o.seed) {
    const sh = mock.ss.insertSheet("Курьер_гео");
    sh.appendRow(["ts", "lat", "lng", "acc", "battery"]);
    sh.setFrozenRows(1);
    o.seed.forEach(p => sh.appendRow([p.ts, p.lat != null ? p.lat : "", p.lng != null ? p.lng : "", p.acc != null ? p.acc : "", p.battery != null ? p.battery : ""]));
  }
  let now = o.now || 1_700_000_000_000;
  const ctx = {
    console, JSON, Date, Math, String, Number, isFinite, Error, Object,
    Date: class extends Date {
      // keep Date as normal; we'll pass ts in data
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mock.ss,
      getActive: () => mock.ss
    }
  };
  // Use real Date
  ctx.Date = Date;
  const orig = Date.now;
  Date.now = () => now;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return {
    ctx, mock,
    setNow: t => { now = t; },
    restore: () => { Date.now = orig; },
    header: () => {
      const sh = mock.store.sheets["Курьер_гео"];
      return sh ? sh._rows[0] : null;
    },
    dataRows: () => {
      const sh = mock.store.sheets["Курьер_гео"];
      return sh ? sh._rows.slice(1).filter(r => r && r.some(c => c !== "" && c != null)) : [];
    },
    frozen: () => {
      const sh = mock.store.sheets["Курьер_гео"];
      return sh ? sh.frozen() : 0;
    }
  };
}

const snap = x => JSON.parse(JSON.stringify(x));
let n = 0;
const t = (name, f) => {
  const e = typeof f === "function" && f.length ? null : null;
  try { f(); n++; console.log("ok -", name); }
  catch (err) { console.error("FAIL -", name, err); throw err; }
};

t("where on empty workbook: creates sheet, latest null, track empty", () => {
  const e = env();
  const r = JSON.parse(JSON.stringify(e.ctx.actionWhere()));
  assert.deepStrictEqual(r, {latest: null, track: []});
  assert.ok(e.mock.store.sheets["Курьер_гео"], "лист создан");
  assert.deepStrictEqual(snap(e.header()), ["ts", "lat", "lng", "acc", "battery"]);
  assert.strictEqual(e.frozen(), 1);
  e.restore();
});

t("courier payload ping: {ts,lat,lng,acc,battery} is stored; where returns latest + track", () => {
  const e = env();
  const data = {ts: 1700000001000, lat: 55.751244, lng: 37.618423, acc: 18.7, battery: 0.42};
  const saved = e.ctx.actionPing(data);
  assert.strictEqual(saved.ts, 1700000001000);
  assert.strictEqual(saved.lat, 55.751244);
  assert.strictEqual(saved.lng, 37.618423);
  assert.strictEqual(saved.acc, 19); // округление
  assert.strictEqual(saved.battery, 0.42);
  const w = e.ctx.actionWhere();
  assert.deepStrictEqual(snap(w.latest), snap(saved));
  assert.strictEqual(w.track.length, 1);
  assert.strictEqual(w.track[0].lat, 55.751244);
  e.restore();
});

t("ping without coords (permission denied) stores only ts and optional battery", () => {
  const e = env();
  const saved = e.ctx.actionPing({ts: 1700000002000, battery: 0.8});
  assert.deepStrictEqual(JSON.parse(JSON.stringify(saved)), {ts: 1700000002000, battery: 0.8});
  const w = e.ctx.actionWhere();
  assert.strictEqual(w.latest.ts, 1700000002000);
  assert.strictEqual(w.track.length, 0, "точка без координат не в треке");
  e.restore();
});

t("invalid or missing coordinates are dropped; ts is filled from Date.now if omitted", () => {
  const e = env({now: 1700000003000});
  const bad = e.ctx.actionPing({lat: 200, lng: 10, acc: -1, battery: ""});
  assert.strictEqual(bad.ts, 1700000003000);
  assert.strictEqual(bad.lat, undefined);
  assert.strictEqual(bad.lng, undefined);
  assert.strictEqual(bad.acc, undefined);
  assert.strictEqual(bad.battery, undefined);
  const emptyStr = e.ctx.actionPing({ts: 1700000003001, lat: "", lng: ""});
  assert.strictEqual(emptyStr.lat, undefined);
  e.restore();
});

t("battery clamped to 0…1; acc ignored if negative; lat/lng to 6 decimals", () => {
  const e = env();
  const hi = e.ctx.actionPing({ts: 1, lat: 55.12345678, lng: 37.12345678, acc: 12.2, battery: 2});
  assert.strictEqual(hi.lat, 55.123457);
  assert.strictEqual(hi.lng, 37.123457);
  assert.strictEqual(hi.acc, 12);
  assert.strictEqual(hi.battery, 1);
  const lo = e.ctx.actionPing({ts: 2, lat: 1, lng: 2, battery: -5});
  assert.strictEqual(lo.battery, 0);
  e.restore();
});

t("finance and order fields never written — only ts/lat/lng/acc/battery", () => {
  const e = env();
  const saved = e.ctx.actionPing({ts: 3, lat: 55.8, lng: 37.6, acc: 10, battery: 0.4, status: "Согласован", pay: 1500, comment: "секрет", posting: "1-2-3", delivery: 500});
  assert.deepStrictEqual(Object.keys(saved).sort(), ["acc", "battery", "lat", "lng", "ts"]);
  const raw = JSON.stringify(e.dataRows());
  assert.ok(!/1500|секрет|Согласован|1-2-3|500/.test(raw));
  e.restore();
});

t("keeps at most 50 points", () => {
  const seed = Array.from({length: 49}, (_, i) => ({ts: i + 1, lat: 55, lng: 37}));
  const e = env({seed});
  e.ctx.actionPing({ts: 100, lat: 56, lng: 38});
  e.ctx.actionPing({ts: 101, lat: 57, lng: 39});
  const w = e.ctx.actionWhere();
  assert.strictEqual(w.track.length, 50);
  assert.strictEqual(w.latest.ts, 101);
  assert.strictEqual(w.track[0].ts, 2, "самая старая из 49+2 вытеснена");
  e.restore();
});

t("track is points with coordinates only; latest can be a ts-only ping", () => {
  const e = env({seed: [
    {ts: 10, lat: 55, lng: 37},
    {ts: 11, lat: 55.1, lng: 37.1}
  ]});
  e.ctx.actionPing({ts: 12}); // без точки
  const w = e.ctx.actionWhere();
  assert.strictEqual(w.latest.ts, 12);
  assert.strictEqual(w.latest.lat, undefined);
  assert.strictEqual(w.track.length, 2);
  assert.strictEqual(w.track[1].ts, 11);
  e.restore();
});

t("public names are actionPing/actionWhere; helpers are CG_ prefixed", () => {
  const e = env();
  assert.strictEqual(typeof e.ctx.actionPing, "function");
  assert.strictEqual(typeof e.ctx.actionWhere, "function");
  assert.strictEqual(typeof e.ctx.CG_normalize_, "function");
  assert.strictEqual(typeof e.ctx.CG_sheet_, "function");
  assert.strictEqual(e.ctx.CG_SHEET, "Курьер_гео");
  assert.strictEqual(e.ctx.CG_KEEP, 50);
  assert.strictEqual(e.ctx.geoSheet, undefined);
  assert.strictEqual(e.ctx.readGeoRows, undefined);
  assert.strictEqual(e.ctx.normalizeHeartbeat, undefined);
  e.restore();
});

t("file has no secrets and no lock of its own (route holds ScriptLock)", () => {
  assert.ok(!/ADMIN_KEY|COURIER_KEY|VAPID|Api-Key|BEGIN /.test(SRC));
  assert.ok(!/LockService/.test(SRC.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")),
    "рабочий код actionPing не берёт LockService — замок в route()");
});

console.log(`\n${n} tests passed`);
