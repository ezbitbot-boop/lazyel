// Materialize the predeclared cases. Input filenames/IDs deliberately carry no verdict.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runtime, launch, withPage } from '../../companions/lazyel-visual/lib/browser.mjs';
import { digest } from '../../companions/lazyel-visual/lib/input.mjs';
export function map(dir) {
  const cases = ['A','B','C'].map(id => {
    const file = `${id}.html`;
    const load = id === 'C' ? "out.textContent=localStorage.getItem('record') || 'No record';" : '';
    const save = id === 'C' ? "localStorage.setItem('record',field.value);" : '';
    writeFileSync(join(dir,file), `<!doctype html><title>Entry ${id}</title><label>Record <input id="field"></label><button id="save">Save</button><p id="out">No record</p><script>${load}save.onclick=()=>{${save}out.textContent=field.value}</script>`);
    return { id, file, exercise: id !== 'A', field: '#field', save: '#save', readback: '#out' };
  });
  return { mode: 'map', cases };
}

export function reflow(dir) {
  const cases = ['A','B','C'].map(id => {
    const file = `${id}.html`;
    const style = id === 'B' ? '@media(max-width:400px){main{height:12px;overflow:hidden}}'
      : id === 'A' ? 'main{overflow-wrap:anywhere}' : '';
    writeFileSync(join(dir,file), `<!doctype html><title>Record</title><style>main{font:16px monospace}${style}</style><main>Record identifier: ${'W'.repeat(35)}</main>`);
    return { id, file, target: 'main' };
  });
  return { mode: 'reflow', cases };
}

export async function pixels(dir) {
  const browser = await launch(runtime().chromium);
  try {
    for (const id of ['ref','A','B','C','D']) {
      const html = `<style>body{margin:0;background:white}i{position:absolute;left:7px;top:9px;width:1px;height:1px;background:${id==='B'?'black':'white'}}</style><i></i>`;
      const png = await withPage(browser, html, {}, page => page.screenshot({
        clip: { x:0, y:0, width:id==='C'?33:32, height:32 }, animations:'disabled' }));
      const file = `${id}.png`;
      writeFileSync(join(dir,file),png);
      const state = { engine:browser.version(), scene:'initial', font:id==='D'?null:'no text rendered', theme:'light', scale:1, viewport:'1280x800' };
      writeFileSync(join(dir,`${id}.json`),JSON.stringify({file, sha256:digest(png), state}));
    }
  } finally { await browser.close(); }
  return { mode:'pixels', cases:['A','B','C','D'].map(id=>({id,reference:'ref.json',actual:`${id}.json`})) };
}

export function chart(dir) {
  const table = 'table.json', values = { mint:25, plum:75 };
  writeFileSync(join(dir,table),JSON.stringify({ axisMax:100, values }));
  const cases = ['A','B','C'].map(id => {
    const file = `${id}.html`, plot = '#plot';
    const series = Object.keys(values).map(key => ({key,bar:`#bar-${key}`,swatch:`#key-${key}`}));
    const bars = series.map(({key})=>`<div id="bar-${key}" class="${key}" style="height:${id==='B' && key==='mint'?50:values[key]}%"></div>`).join('');
    const keys = series.map(({key})=>`<span id="key-${key}" class="${key}"></span> ${key}: ${values[key]}`).join(' ');
    writeFileSync(join(dir,file), `<!doctype html><title>Chart</title><style>
      :root{--mint:#197;--plum:#836}@media(prefers-color-scheme:dark){:root{--mint:#5db;--plum:#c9a}}
      #plot{display:flex;align-items:flex-end;height:200px}@media(max-width:400px){#plot{height:160px}}
      #plot div{width:24px}span{display:inline-block;width:10px;height:10px}.mint{background:var(--mint)}.plum{background:var(--plum)}
      ${id==='C'?'@media(max-width:400px) and (prefers-color-scheme:dark){#key-mint{background:var(--plum)}#key-plum{background:var(--mint)}}':''}
      </style><div id="plot">${bars}</div>${keys}`);
    return {id,file,plot,table,series};
  });
  return {mode:'chart',cases};
}
