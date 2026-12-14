/**
 * Return Manhattan distance |a.x - b.x| + |a.y - b.y| between 2D points `a` and `b`.
 */
export function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/**
 * Return Euclidean distance Math.hypot(a.x - b.x, a.y - b.y) between 2D points `a` and `b`.
 */
export function euclidean(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Return the midpoint `{ x, y }` between 2D points `a` and `b`.
 */
export function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
