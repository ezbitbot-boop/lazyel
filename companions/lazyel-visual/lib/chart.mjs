import { withPage } from './browser.mjs';

// Narrow contract: vertical HTML bars, bottom-aligned, solid series/swatch backgrounds, zero-based linear axis.
function measure({ plot, series, axisMax }) {
  function element(selector) {
    const nodes = document.querySelectorAll(selector);
    if (nodes.length !== 1 || !nodes[0].checkVisibility({ opacityProperty:true, visibilityProperty:true })) throw Error('Missing or hidden chart element');
    return nodes[0];
  }
  function color(el) {
    for (let node = el; node; node = node.parentElement) {
      if (Number(getComputedStyle(node).opacity) < 1) throw Error('Solid opaque series color required');
    }
    const css = getComputedStyle(el);
    if (css.backgroundImage !== 'none' || !/^rgb\(/.test(css.backgroundColor)) throw Error('Solid opaque series color required');
    return css.backgroundColor;
  }
  const box = element(plot).getBoundingClientRect();
  if (!(box.width && box.height)) throw Error('Empty plot');
  return series.map(({ key,value,bar,swatch }) => {
    const b = element(bar), s = element(swatch), r = b.getBoundingClientRect(), sr = s.getBoundingClientRect();
    if (!r.width || !sr.width || !sr.height) throw Error('Missing bar or swatch surface');
    const expected = box.height*value/axisMax;
    return { key, value, expected, actual:r.height, baselineDelta:r.bottom-box.bottom, barColor:color(b), legendColor:color(s) };
  });
}
export async function chart({ browser, input }, row) {
  const { axisMax, values } = JSON.parse(input(row.table,'.json'));
  if (!(Number.isFinite(axisMax) && axisMax > 0) || !values || Array.isArray(values) || !Array.isArray(row.series) || !row.series.length || row.series.length > 64 ||
      Object.keys(values).length !== row.series.length || new Set(row.series.map(s=>s.key)).size !== row.series.length) throw Error('Invalid linear-axis series');
  const series = row.series.map(s => {
    const value = values[s.key];
    if (!Number.isFinite(value) || value < 0 || value > axisMax) throw Error('Invalid table value');
    return { ...s, value };
  });
  const html = input(row.file,'.html'), cells = [];
  for (const width of [1280,390]) for (const theme of ['light','dark'])
    cells.push({ width,theme,series:await withPage(await browser(),html,{width,theme},p=>p.evaluate(measure,{plot:row.plot,series,axisMax})) });
  const bars = cells.flatMap(c=>c.series), geometry = bars.some(s=>Math.abs(s.actual-s.expected)>1 || Math.abs(s.baselineDelta)>1), legend = bars.some(s=>s.barColor!==s.legendColor);
  return { status:geometry && legend?'geometry-and-legend-mismatch':geometry?'geometry-mismatch':legend?'legend-mismatch':'matches', tolerancePx:1, cells };
}
