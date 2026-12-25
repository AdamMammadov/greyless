// Checks the browser engine against the Python screening results.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const GL = require(path.join(ROOT, "docs/engine.js"));

function loadData(file) {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "docs/data", file), "utf8"), ctx);
  return ctx.window;
}

const { GL_SITES, GL_YEARS } = loadData("sites.js");
const { GL_SURF } = loadData("surfaces.js");
const pySites = JSON.parse(fs.readFileSync(path.join(ROOT, "data/processed/sites.json"), "utf8"));
const pyFlat = JSON.parse(fs.readFileSync(path.join(ROOT, "data/processed/flat.json"), "utf8"));
const BASE = { elecMw: 20, windCapex: 1400, solarCapex: 1140, elecCapex: 1950, wacc: 8, gas: 300, carbon: 85, lineKm: 0, lineCost: 200 };
const withLine = (s) => ({ ...BASE, lineKm: s.line_km });

const sites = GL_SITES.map((s) => ({ ...s, fw: GL.decodeU8(s.wind), fs: GL.decodeU8(s.solar) }));
const close = (a, b, rel) => Math.abs(a - b) / b <= rel;

test("hourly optimiser matches the Python results for every site", () => {
  for (const s of sites) {
    const r = GL.optimiseHourly(s.fw, s.fs, GL_YEARS.length, withLine(s));
    assert.ok(close(r.lcoh, pySites[s.id].lcoh, 0.005), `${s.id}: ${r.lcoh} vs ${pySites[s.id].lcoh}`);
  }
});

test("surface optimiser stays within 1% of the hourly optimiser", () => {
  for (const s of sites) {
    const surf = GL.meanSurface(GL_SURF.sites[s.id].years.map(GL.decodeU16));
    const fast = GL.optimiseSurface(surf, GL_SURF.site_ratios, withLine(s)).lcoh;
    const exact = GL.optimiseHourly(s.fw, s.fs, GL_YEARS.length, withLine(s)).lcoh;
    assert.ok(close(fast, exact, 0.01), `${s.id}: ${fast} vs ${exact}`);
  }
});

test("without the power line, cost per kg does not depend on electrolyser size", () => {
  const s = sites.find((x) => x.id === "navoi");
  const a = GL.optimiseHourly(s.fw, s.fs, GL_YEARS.length, { ...BASE, elecMw: 10 }).lcoh;
  const b = GL.optimiseHourly(s.fw, s.fs, GL_YEARS.length, { ...BASE, elecMw: 60 }).lcoh;
  assert.ok(close(a, b, 0.005), `${a} vs ${b}`);
});

test("stand-alone design re-costed at base costs matches the LP result", () => {
  for (const [id, f] of Object.entries(pyFlat)) {
    assert.ok(close(GL.flatCost(f, BASE), f.lcoh, 0.005), id);
    assert.ok(f.lcoh > f.blended_lcoh, `${id}: stand-alone should cost more than blending`);
  }
});

test("grey hydrogen cost", () => {
  const g = GL.greyCost({ gas: 300, carbon: 85 });
  assert.ok(Math.abs(g.gas - 1.392) < 1e-9);
  assert.ok(Math.abs(g.total - (1.392 + 0.7531)) < 1e-9);
});

test("the power line weighs less on a larger project", () => {
  const s = sites.find((x) => x.id === "portqasim");
  const surf = GL.meanSurface(GL_SURF.sites[s.id].years.map(GL.decodeU16));
  const at = (elecMw, lineKm) => GL.optimiseSurface(surf, GL_SURF.site_ratios, { ...BASE, elecMw, lineKm }).lcoh;
  const extra = (mw) => at(mw, 23) - at(mw, 0);
  assert.ok(extra(20) > 0.2 && extra(100) > 0 && extra(100) < extra(20) / 3);
});

test("cost range is repeatable and surrounds the central value", () => {
  const s = sites.find((x) => x.id === "sumgait");
  const r = GL.optimiseHourly(s.fw, s.fs, GL_YEARS.length, withLine(s));
  const a = GL.costRange(withLine(s), r);
  assert.deepEqual(a, GL.costRange(withLine(s), r));
  assert.ok(a.lo < r.lcoh && r.lcoh < a.hi);
  assert.ok(close(a.mid, r.lcoh, 0.03));
});
