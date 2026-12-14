// Small JSON Schema checker: the subset used by the official plugin schema and the Lazyel contracts.
// No dependency on purpose, so validation works offline from a bare checkout.

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const isType = (t, v) => t === typeOf(v) || (t === 'number' && typeOf(v) === 'integer');

function resolveRef(root, ref) {
  if (!ref.startsWith('#/')) throw new Error(`unsupported $ref: ${ref}`);
  return ref.slice(2).split('/').reduce((node, key) => node?.[key], root);
}

function walk(root, schema, value, path, out) {
  if (schema.$ref) {
    const target = resolveRef(root, schema.$ref);
    if (!target) out.push({ path, message: `unresolved $ref ${schema.$ref}` });
    else walk(root, target, value, path, out);
    return;
  }
  if ('const' in schema && value !== schema.const) {
    out.push({ path, message: `must equal ${JSON.stringify(schema.const)}` });
  }
  if (schema.enum && !schema.enum.includes(value)) {
    out.push({ path, message: `must be one of ${schema.enum.join(', ')}` });
  }
  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.some((t) => isType(t, value))) {
      out.push({ path, message: `expected ${types.join('|')}, got ${typeOf(value)}` });
      return;
    }
  }
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) {
      out.push({ path, message: `does not match ${schema.pattern}` });
    }
    if (schema.minLength !== undefined && [...value].length < schema.minLength) {
      out.push({ path, message: `shorter than ${schema.minLength}` });
    }
    if (schema.maxLength !== undefined && [...value].length > schema.maxLength) {
      out.push({ path, message: `longer than ${schema.maxLength}` });
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) out.push({ path, message: `below ${schema.minimum}` });
    if (schema.maximum !== undefined && value > schema.maximum) out.push({ path, message: `above ${schema.maximum}` });
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      out.push({ path, message: `more than ${schema.maxItems} items` });
    }
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      out.push({ path, message: `fewer than ${schema.minItems} items` });
    }
    if (schema.items) value.forEach((item, i) => walk(root, schema.items, item, `${path}[${i}]`, out));
  }
  if (typeOf(value) === 'object') {
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) out.push({ path, message: `missing "${key}"` });
    }
    const props = schema.properties ?? {};
    for (const [key, item] of Object.entries(value)) {
      // Own keys only: "constructor" or "__proto__" must not pass as a declared property.
      if (Object.hasOwn(props, key)) walk(root, props[key], item, `${path}.${key}`, out);
      else if (schema.additionalProperties === false) out.push({ path, message: `unknown key "${key}"` });
      else if (typeOf(schema.additionalProperties) === 'object') {
        walk(root, schema.additionalProperties, item, `${path}.${key}`, out);
      }
    }
  }
  for (const [word, wanted] of [['oneOf', (n) => n === 1], ['anyOf', (n) => n >= 1]]) {
    if (!schema[word]) continue;
    const hits = schema[word].filter((option) => {
      const errors = [];
      walk(root, option, value, path, errors);
      return errors.length === 0;
    }).length;
    if (!wanted(hits)) out.push({ path, message: `matches ${hits} of ${word} options` });
  }
}

export function validate(schema, value) {
  const out = [];
  walk(schema, schema, value, '$', out);
  return out;
}

export const formatErrors = (errors) => errors.map((e) => `${e.path}: ${e.message}`);
