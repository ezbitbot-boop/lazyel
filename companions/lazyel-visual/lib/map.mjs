import { randomUUID } from 'node:crypto';
import { withPage } from './browser.mjs';

export async function map({ browser, input }, row) {
  if (row.exercise === false) return { status: 'unrun', reason: 'Entry not exercised' };
  if (row.exercise !== true) throw Error('Explicit exercise flag required');
  return withPage(await browser(), input(row.file, '.html'), {}, async page => {
    const nonce = randomUUID();
    const field = page.locator(row.field), save = page.locator(row.save), readback = page.locator(row.readback);
    await field.fill(nonce); await save.click();
    await page.reload({ waitUntil: 'load' });
    await readback.waitFor({ state: 'visible' });
    try { await page.waitForFunction(({ selector, nonce }) => document.querySelector(selector)?.innerText?.trim() === nonce,
      { selector: row.readback, nonce }, { timeout: 1500 }); }
    catch (error) { if (error.name !== 'TimeoutError') throw error; }
    const matched = (await readback.innerText()).trim() === nonce;
    return { status: matched ? 'persisted' : 'shell-only', probe: 'fill → click → reload → visible exact readback',
      file: row.file, field: row.field, save: row.save, readback: row.readback, matched };
  });
}
