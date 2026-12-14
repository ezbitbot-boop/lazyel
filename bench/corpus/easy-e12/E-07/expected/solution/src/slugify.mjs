/**
 * Convert `text` to a URL slug:
 * - lowercase the input
 * - replace any consecutive run of characters outside [a-z0-9] with a single '-'
 * - strip any leading or trailing '-'
 * - return '' if no alphanumeric characters remain
 */
export function slugify(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
