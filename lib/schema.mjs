// Small JSON Schema checker: the subset used by the official plugin schema and the Lazyel contracts.
// No dependency on purpose, so validation works offline from a bare checkout.

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const isType = (t, v) => t === typeOf(v) || (t === 'number' && typeOf(v) === 'integer');

function resolveRef(root, ref) {
  if (!ref.startsWith('#/')) throw new Error(`지원하지 않는 $ref: ${ref}`);
  return ref.slice(2).split('/').reduce((node, key) => node?.[key], root);
}

function walk(root, schema, value, path, out) {
  if (schema.$ref) {
    const target = resolveRef(root, schema.$ref);
    if (!target) out.push({ path, message: `찾을 수 없는 $ref ${schema.$ref}` });
    else walk(root, target, value, path, out);
    return;
  }
  if ('const' in schema && value !== schema.const) {
    out.push({ path, message: `${JSON.stringify(schema.const)}여야 한다` });
  }
  if (schema.enum && !schema.enum.includes(value)) {
    out.push({ path, message: `다음 중 하나여야 한다: ${schema.enum.join(', ')}` });
  }
  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.some((t) => isType(t, value))) {
      out.push({ path, message: `${types.join('|')}여야 하는데 ${typeOf(value)}다` });
      return;
    }
  }
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) {
      out.push({ path, message: `${schema.pattern} 꼴이 아니다` });
    }
    if (schema.minLength !== undefined && [...value].length < schema.minLength) {
      out.push({ path, message: `${schema.minLength}자보다 짧다` });
    }
    if (schema.maxLength !== undefined && [...value].length > schema.maxLength) {
      out.push({ path, message: `${schema.maxLength}자보다 길다` });
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) out.push({ path, message: `${schema.minimum}보다 작다` });
    if (schema.maximum !== undefined && value > schema.maximum) out.push({ path, message: `${schema.maximum}보다 크다` });
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      out.push({ path, message: `항목이 ${schema.maxItems}개보다 많다` });
    }
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      out.push({ path, message: `항목이 ${schema.minItems}개보다 적다` });
    }
    if (schema.items) value.forEach((item, i) => walk(root, schema.items, item, `${path}[${i}]`, out));
  }
  if (typeOf(value) === 'object') {
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) out.push({ path, message: `"${key}" 없음` });
    }
    const props = schema.properties ?? {};
    for (const [key, item] of Object.entries(value)) {
      // Own keys only: "constructor" or "__proto__" must not pass as a declared property.
      if (Object.hasOwn(props, key)) walk(root, props[key], item, `${path}.${key}`, out);
      else if (schema.additionalProperties === false) out.push({ path, message: `모르는 키 "${key}"` });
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
    if (!wanted(hits)) out.push({ path, message: `${word} 선택지 중 ${hits}개와 맞는다` });
  }
}

export function validate(schema, value) {
  const out = [];
  walk(schema, schema, value, '$', out);
  return out;
}

export const formatErrors = (errors) => errors.map((e) => `${e.path}: ${e.message}`);
