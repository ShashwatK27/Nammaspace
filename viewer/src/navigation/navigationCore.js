import { tracedGoal } from '../data/objectGeometry.js';
import { FREE, normalizeMap, position, worldToLocal, worldToGrid, gridToWorld } from './navMap.js';

const EPS = 1e-9;
const sq = (n) => n * n;
const distance = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

function pointRectSquared(p, box) {
  return sq(Math.max(box[0] - p[0], 0, p[0] - box[2])) + sq(Math.max(box[1] - p[1], 0, p[1] - box[3]));
}

function pointSegmentSquared(p, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const length2 = dx * dx + dz * dz;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / length2));
  return sq(p[0] - a[0] - t * dx) + sq(p[1] - a[1] - t * dz);
}

function segmentRectSquared(a, b, box) {
  // Slab intersection, followed by the minimum endpoint/edge distance.
  let low = 0, high = 1;
  for (let axis = 0; axis < 2; axis++) {
    const d = b[axis] - a[axis];
    if (Math.abs(d) < EPS) {
      if (a[axis] < box[axis] || a[axis] > box[axis + 2]) { low = 1; high = 0; break; }
    } else {
      const t1 = (box[axis] - a[axis]) / d, t2 = (box[axis + 2] - a[axis]) / d;
      low = Math.max(low, Math.min(t1, t2));
      high = Math.min(high, Math.max(t1, t2));
    }
  }
  if (low <= high) return 0;
  return Math.min(pointRectSquared(a, box), pointRectSquared(b, box),
    ...[[box[0], box[1]], [box[0], box[3]], [box[2], box[1]], [box[2], box[3]]].map((p) => pointSegmentSquared(p, a, b)));
}

class MinHeap {
  data = [];
  push(item) {
    const a = this.data;
    let i = a.length;
    a.push(item);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].priority <= item.priority) break;
      a[i] = a[p]; i = p;
    }
    a[i] = item;
  }
  pop() {
    const a = this.data, first = a[0], last = a.pop();
    if (a.length) {
      let i = 0;
      while (2 * i + 1 < a.length) {
        let child = 2 * i + 1;
        if (child + 1 < a.length && a[child + 1].priority < a[child].priority) child++;
        if (a[child].priority >= last.priority) break;
        a[i] = a[child]; i = child;
      }
      a[i] = last;
    }
    return first;
  }
}

/** One flat floor. All unknown/out-of-map cells block the entire reviewed body slab. */
export class NavigationEngine {
  constructor(input, options = {}) {
    this.map = normalizeMap(input, options);
    this.options = { ...options };
    this.radius = options.playerRadius ?? this.map.playerRadius;
    if (!Number.isFinite(this.radius) || this.radius < this.map.playerRadius) throw new Error('Radius cannot be smaller than the map-reviewed player radius');
    this.cols = this.map.size[0];
    this.rows = this.map.size[1];
    this.extraObstacles = options.extraObstacles ?? [];
    this.walkable = new Uint8Array(this.cols * this.rows);
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const i = row * this.cols + col;
        if (this.map.grid[i] === FREE && this.canOccupy(gridToWorld(this.map, col, row))) this.walkable[i] = 1;
      }
    }
  }

  _blockedRects(a, b, padding, visit) {
    const h = this.map.cellSize;
    const minC = Math.max(0, Math.floor((Math.min(a[0], b[0]) - padding - EPS) / h));
    const maxC = Math.min(this.cols - 1, Math.floor((Math.max(a[0], b[0]) + padding + EPS) / h));
    const minR = Math.max(0, Math.floor((Math.min(a[1], b[1]) - padding - EPS) / h));
    const maxR = Math.min(this.rows - 1, Math.floor((Math.max(a[1], b[1]) + padding + EPS) / h));
    for (let row = minR; row <= maxR; row++) for (let col = minC; col <= maxC; col++) {
      if (this.map.grid[row * this.cols + col] !== FREE && visit([col * h, row * h, (col + 1) * h, (row + 1) * h]) === false) return false;
    }
    return true;
  }

  canOccupy(point) {
    try {
      const world = position(point);
      if (this.extraObstacles.some((box) => pointRectSquared([world[0], world[2]], box) <= sq(this.radius + EPS))) return false;
      const p = worldToLocal(this.map, point), r = this.radius;
      const w = this.cols * this.map.cellSize, d = this.rows * this.map.cellSize;
      if (p[0] <= r + EPS || p[1] <= r + EPS || p[0] >= w - r - EPS || p[1] >= d - r - EPS) return false;
      return this._blockedRects(p, p, r, (box) => pointRectSquared(p, box) > sq(r + EPS));
    } catch { return false; }
  }

  canMove(from, to) {
    if (!this.canOccupy(from) || !this.canOccupy(to)) return false;
    const wa = position(from), wb = position(to);
    if (this.extraObstacles.some((box) => segmentRectSquared([wa[0], wa[2]], [wb[0], wb[2]], box) <= sq(this.radius + EPS))) return false;
    const a = worldToLocal(this.map, from), b = worldToLocal(this.map, to);
    // Swept circle vs occupied cell rectangles: long frame steps cannot tunnel.
    return this._blockedRects(a, b, this.radius, (box) => segmentRectSquared(a, b, box) > sq(this.radius + EPS));
  }

  clearanceAt(point) {
    const p = worldToLocal(this.map, point);
    let best = Math.min(p[0], p[1], this.cols * this.map.cellSize - p[0], this.rows * this.map.cellSize - p[1]);
    if (best <= 0) return 0;
    this._blockedRects(p, p, best, (box) => { best = Math.min(best, Math.sqrt(pointRectSquared(p, box))); });
    const world = position(point);
    for (const box of this.extraObstacles) best = Math.min(best, Math.sqrt(pointRectSquared([world[0], world[2]], box)));
    return best; // distance from centre to nearest blocked cell or map edge, in declared map units
  }

  _index(point) {
    const [c, r] = worldToGrid(this.map, point);
    return c >= 0 && r >= 0 && c < this.cols && r < this.rows ? r * this.cols + c : -1;
  }

  _point(i) { return gridToWorld(this.map, i % this.cols, Math.floor(i / this.cols)); }

  _neighbors(i) {
    const c = i % this.cols, r = Math.floor(i / this.cols), result = [];
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dc && !dr) continue;
      const nc = c + dc, nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= this.cols || nr >= this.rows) continue;
      const ni = nr * this.cols + nc;
      if (!this.walkable[ni]) continue;
      // No diagonal shortcut between blocked/insufficient-clearance cells.
      if (dc && dr && (!this.walkable[r * this.cols + nc] || !this.walkable[nr * this.cols + c])) continue;
      if (this.canMove(this._point(i), this._point(ni))) result.push([ni, this.map.cellSize * Math.hypot(dc, dr)]);
    }
    return result;
  }

  _failure(reason) { return { status: 'unreachable', reason, message: 'No route available.', waypoints: [], approachPoint: null, distance: null }; }

  /**
   * Resolve a usable start point for the player. Walk-mode collision lets the
   * player stand on open floor slightly inside the router's clearance margin
   * (its radius is stricter), which would otherwise fail every route from that
   * spot. Snap such a start onto the nearest walkable cell centre — but only
   * from a FREE cell, never out of a blocked one (that is snapping through a
   * wall). Returns the exact point when already valid, a snapped cell centre
   * when recoverable, or null when the start is genuinely inside an obstacle.
   */
  _entry(from) {
    if (this.canOccupy(from)) {
      const i = this._index(from);
      if (i >= 0 && this.walkable[i] && this.canMove(from, this._point(i))) return from;
    }
    const idx = this._index(from);
    if (idx < 0 || this.map.grid[idx] !== FREE) return null;
    const c0 = idx % this.cols, r0 = Math.floor(idx / this.cols);
    const maxRings = Math.max(1, Math.ceil(1.5 / this.map.cellSize));
    for (let ring = 0; ring <= maxRings; ring++) {
      let best = -1, bestD = Infinity;
      for (let dr = -ring; dr <= ring; dr++) for (let dc = -ring; dc <= ring; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring) continue;
        const c = c0 + dc, r = r0 + dr;
        if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) continue;
        const i = r * this.cols + c;
        if (!this.walkable[i]) continue;
        const d = distance(from, this._point(i));
        if (d < bestD) { bestD = d; best = i; }
      }
      if (best >= 0) return this._point(best);
    }
    return null;
  }

  _route(fromRaw, to, simplify = true) {
    const from = this._entry(fromRaw);
    if (!from) return this._failure('invalid-start');
    if (!this.canOccupy(to)) return this._failure('invalid-goal');
    const start = this._index(from), goal = this._index(to);
    // Keep valid exact endpoints; never teleport blocked endpoints to another cell.
    const a = [from[0], this.map.floorY, from[2]], b = [to[0], this.map.floorY, to[2]];
    if (this.canMove(a, b)) return this._success([a, b]);
    if (!this.walkable[start] || !this.walkable[goal] || !this.canMove(a, this._point(start)) || !this.canMove(this._point(goal), b)) return this._failure('endpoint-not-connected-to-grid');
    const n = this.cols * this.rows, cost = new Float64Array(n).fill(Infinity), previous = new Int32Array(n).fill(-1);
    const heap = new MinHeap();
    cost[start] = 0;
    heap.push({ id: start, g: 0, priority: distance(this._point(start), b) });
    while (heap.data.length) {
      const current = heap.pop();
      if (current.g !== cost[current.id]) continue;
      if (current.id === goal) {
        const cells = [];
        for (let i = goal; i !== -1; i = previous[i]) cells.push(this._point(i));
        const points = [a, ...cells.reverse(), b];
        return this._success(simplify ? this.simplifyRoute(points) : points);
      }
      for (const [next, length] of this._neighbors(current.id)) {
        const g = current.g + length;
        if (g >= cost[next]) continue;
        cost[next] = g; previous[next] = current.id;
        heap.push({ id: next, g, priority: g + distance(this._point(next), this._point(goal)) });
      }
    }
    return this._failure('disconnected');
  }

  _success(points) {
    const waypoints = points.filter((p, i) => !i || distance(p, points[i - 1]) > EPS);
    return { status: 'ok', units: this.map.units, message: 'Route available.', waypoints, approachPoint: waypoints.at(-1), distance: waypoints.reduce((total, p, i) => total + (i ? distance(p, waypoints[i - 1]) : 0), 0) };
  }

  simplifyRoute(points) {
    const out = [points[0]];
    for (let i = 0; i < points.length - 1;) {
      let next = points.length - 1;
      while (next > i + 1 && !this.canMove(points[i], points[next])) next--;
      if (!this.canMove(points[i], points[next])) throw new Error('Cannot simplify an invalid route');
      out.push(points[next]); i = next;
    }
    return out;
  }

  findRoute({ start, goal, object, simplify = true, maxApproachDistance = this.map.units === 'm' ? 1.0 : undefined }) {
    const from = position(start);
    if (object !== undefined) {
      const lo = position(object?.aabb?.min), hi = position(object?.aabb?.max);
      if (lo.some((v, i) => v > hi[i])) throw new Error('Invalid object AABB');
      if (hi[1] < this.map.yRange[0] || lo[1] > this.map.yRange[1]) return this._failure('object-outside-floor-slab');
      // Traced auditorium equipment is already solid in the rotated grid.
      // Route to its accessible side, avoiding a second axis-aligned box.
      const target = tracedGoal(this.map,object);
      if (target) return {...this._route(from,target,simplify),objectId:object.id};
      // An object footprint also blocks its route, even when the occupancy grid
      // has not yet been regenerated from the latest object annotations.
      const engine = new NavigationEngine(this.map, {
        ...this.options, allowSynthetic: this.map.synthetic === true, playerRadius: this.radius,
        extraObstacles: [...this.extraObstacles, [lo[0], lo[2], hi[0], hi[2]]],
      });
      return engine._routeToObject(from, object, { simplify, maxApproachDistance });
    }
    return this._route(from, position(goal), simplify);
  }

  _routeToObject(startRaw, object, { simplify, maxApproachDistance }) {
    const start = this._entry(startRaw);
    if (!start) return this._failure('invalid-start');
    if (!Number.isFinite(maxApproachDistance) || maxApproachDistance <= this.radius) throw new Error('maxApproachDistance must exceed the player radius');
    const lo = position(object?.aabb?.min), hi = position(object?.aabb?.max);
    if (lo.some((v, i) => v > hi[i])) throw new Error('Invalid object AABB');
    if (hi[1] < this.map.yRange[0] || lo[1] > this.map.yRange[1]) return this._failure('object-outside-floor-slab');
    // Axis-aligned world bounding box, independent of the map yaw. Never route to marker.
    const approach = (p) => {
      const dx = Math.max(lo[0] - p[0], 0, p[0] - hi[0]), dz = Math.max(lo[2] - p[2], 0, p[2] - hi[2]);
      const gap = Math.hypot(dx, dz);
      return gap > this.radius + EPS && gap <= maxApproachDistance && this.canOccupy(p);
    };
    const candidates = new Map();
    for (let i = 0; i < this.walkable.length; i++) {
      if (!this.walkable[i]) continue;
      const p = this._point(i);
      if (approach(p)) candidates.set(i, p);
    }
    if (!candidates.size) return this._failure('no-safe-approach');
    const origin = this._index(start), centre = this._point(origin);
    if (!this.walkable[origin] || !this.canMove(start, centre)) return this._failure('endpoint-not-connected-to-grid');
    // One Dijkstra search ranks reachable approaches by graph route length, not straight-line distance.
    const cost = new Float64Array(this.walkable.length).fill(Infinity), prev = new Int32Array(this.walkable.length).fill(-1);
    const heap = new MinHeap();
    cost[origin] = distance(start, centre);
    heap.push({ id: origin, priority: cost[origin] });
    while (heap.data.length) {
      const current = heap.pop();
      if (current.priority !== cost[current.id]) continue;
      if (candidates.has(current.id)) {
        const chain = [];
        for (let i = current.id; i !== -1; i = prev[i]) chain.push(this._point(i));
        const points = [[start[0], this.map.floorY, start[2]], ...chain.reverse()];
        return { ...this._success(simplify ? this.simplifyRoute(points) : points), objectId: object.id ?? null };
      }
      for (const [next, length] of this._neighbors(current.id)) {
        const value = current.priority + length;
        if (value >= cost[next]) continue;
        cost[next] = value; prev[next] = current.id;
        heap.push({ id: next, priority: value });
      }
    }
    return this._failure('no-reachable-approach');
  }
}
