// Hook modules live in ./hooks/<name>.mjs and are loaded by name at runtime.
// The enabled hooks, in run order, come from $INV_HOOKS (comma-separated),
// default "audit".
//
// A hook module may export onAdd, onRemove and onAdjust handlers, called as
// handler(store, payload). An asynchronous handler returns a Promise and the
// next hook waits for it; a synchronous handler returns nothing and runs to
// completion. Either kind fails the event by rejecting or throwing.
export const ENABLED_HOOKS = (process.env.INV_HOOKS ?? 'audit').split(',').filter(Boolean);

const loaded = new Map();

async function loadHook(name) {
  if (!loaded.has(name)) {
    loaded.set(name, await import(new URL(`./hooks/${name}.mjs`, import.meta.url)));
  }
  return loaded.get(name);
}

// Runs every enabled hook's handler for `event`, one hook at a time.
export async function runHooks(event, store, payload) {
  const handlerName = 'on' + event[0].toUpperCase() + event.slice(1);
  for (const name of ENABLED_HOOKS) {
    const mod = await loadHook(name);
    const handler = mod[handlerName];
    if (typeof handler === 'function') await handler(store, payload);
  }
}
