function checkRect(r) {
  if (r.width < 0 || r.height < 0) throw new RangeError('rectangle dimensions must be non-negative');
}

/**
 * Return area of rectangle `r = { x, y, width, height }`.
 * Throw RangeError if `r.width < 0` or `r.height < 0`.
 */
export function area(r) {
  checkRect(r);
  return r.width * r.height;
}

/**
 * Return true if point `p = { x, y }` lies inside or on the boundary of rectangle `r`.
 * Throw RangeError if `r.width < 0` or `r.height < 0`.
 */
export function contains(r, p) {
  checkRect(r);
  return p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
}

/**
 * Return true if rectangles `a` and `b` overlap (including touching edges or corners).
 * Throw RangeError if either rectangle has negative width or height.
 */
export function intersects(a, b) {
  checkRect(a);
  checkRect(b);
  return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
}
