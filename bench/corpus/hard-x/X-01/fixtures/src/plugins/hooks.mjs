import { eachSeries } from '../util/flow.mjs';

// Hook modules live in ./hooks/<name>.mjs and are loaded by name at runtime.
// The enabled hooks, in run order, come from $INV_HOOKS (comma-separated),
// default "audit".
//
// A hook module may export onAdd, onRemove and onAdjust handlers. A handler
// declared with a callback, handler(store, payload, cb), is asynchronous and
// the next hook waits for it. A handler declared without one,
// handler(store, payload), is synchronous: it runs to completion, and an
// exception it throws fails the event.
export const ENABLED_HOOKS = (process.env.INV_HOOKS ?? 'audit').split(',').filter(Boolean);

const loaded = new Map();

function loadHook(name, cb) {
  if (loaded.has(name)) return setImmediate(() => cb(null, loaded.get(name)));
  import(new URL(`./hooks/${name}.mjs`, import.meta.url)).then(
    (mod) => {
      loaded.set(name, mod);
      setImmediate(() => cb(null, mod));
    },
    (err) => setImmediate(() => cb(err)),
  );
}

// Runs every enabled hook's handler for `event`, one hook at a time.
export function runHooks(event, store, payload, cb) {
  const handlerName = 'on' + event[0].toUpperCase() + event.slice(1);
  eachSeries(
    ENABLED_HOOKS,
    (name, next) => {
      loadHook(name, (err, mod) => {
        if (err) return next(err);
        const handler = mod[handlerName];
        if (typeof handler !== 'function') return next(null);
        if (handler.length < 3) {
          try {
            handler(store, payload);
          } catch (err2) {
            return next(err2);
          }
          return next(null);
        }
        handler(store, payload, next);
      });
    },
    cb,
  );
}
