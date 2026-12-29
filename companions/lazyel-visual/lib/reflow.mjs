import { withPage } from './browser.mjs';

// A named text surface, not a page-wide accessibility certificate. Vertical page scroll is normal.
function measure(selector) {
  const nodes = document.querySelectorAll(selector);
  if (nodes.length !== 1 || !nodes[0].textContent.trim()) throw Error('One nonempty text target required');
  const walker = document.createTreeWalker(nodes[0], NodeFilter.SHOW_TEXT);
  let lines = 0;
  while (walker.nextNode()) {
    if (!walker.currentNode.data.trim()) continue;
    const range = document.createRange(); range.selectNodeContents(walker.currentNode);
    const rects = [...range.getClientRects()].filter(r => r.width && r.height);
    lines += rects.length;
    if (!rects.length) return { reason: 'no rendered text box', lines };
    let left = 0, right = document.documentElement.clientWidth, top = -Infinity, bottom = Infinity;
    for (let el = walker.currentNode.parentElement; el; el = el.parentElement) {
      const css = getComputedStyle(el), box = el.getBoundingClientRect();
      if (css.position === 'fixed') {
        top = Math.max(top, 0);
        bottom = Math.min(bottom, document.documentElement.clientHeight ?? Infinity);
      }
      if (css.display === 'none' || (el === walker.currentNode.parentElement && css.visibility !== 'visible') || Number(css.opacity) === 0) return { reason: 'hidden text', lines };
      if (['clip','hidden','scroll','auto'].includes(css.overflowX)) {
        left = Math.max(left, box.left + el.clientLeft); right = Math.min(right, box.left + el.clientLeft + el.clientWidth);
      }
      if (['clip','hidden'].includes(css.overflowY)) {
        top = Math.max(top, box.top + el.clientTop); bottom = Math.min(bottom, box.top + el.clientTop + el.clientHeight);
      }
    }
    for (const r of rects) if (r.left < left-.5 || r.right > right+.5 || r.top < top-.5 || r.bottom > bottom+.5)
      return { reason: 'text outside visible box', textBox: [r.left,r.right,r.top,r.bottom], visibleX: [left,right], lines };
  }
  return { reason: null, lines };
}
export async function reflow({ browser, input }, row) {
  const html = input(row.file, '.html'), cells = [];
  for (const width of [1280,390,320])
    cells.push({ width, ...await withPage(await browser(), html, { width }, page => page.evaluate(measure, row.target)) });
  return { status: cells.some(c => c.reason) ? 'clipped' : 'visible', target: row.target, cells };
}
