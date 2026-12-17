/**
 * Turn-by-turn AR navigation HUD.
 *
 * While a route is active this overlays a large directional arrow that rotates
 * to point at the next turn relative to where you are looking, the upcoming
 * maneuver ("Turn left in 3 m" / "Continue straight" / "Arriving"), and the
 * live remaining distance along the path. All geometry is computed in WORLD
 * space so it is correct regardless of any scene-root rotation/scale.
 */
import * as THREE from 'three';

const LOOKAHEAD = 1.6;       // metres ahead on the path the arrow aims for
const TURN_PROMPT = 5;       // start announcing a turn within this distance (m)
const TURN_MIN_DEG = 18;     // ignore wiggles below this as "straight"
const ARRIVE = 2.0;          // "Arriving" band near the destination (m)

const flat = (v) => new THREE.Vector2(v.x, v.z);

export function createNavHud(scale = 1) {
  const hud = document.createElement('div');
  hud.id = 'ar-nav-hud';
  hud.hidden = true;
  hud.innerHTML = `
    <div class="arnav-arrow" id="arnav-arrow" aria-hidden="true">
      <svg width="44" height="44" viewBox="0 0 24 24"><path d="M12 2l7 10h-4v8h-6v-8H5z" fill="currentColor"/></svg>
    </div>
    <div class="arnav-info">
      <div class="arnav-maneuver" id="arnav-maneuver">Continue straight</div>
      <div class="arnav-dist" id="arnav-dist">—</div>
    </div>
  `;
  document.body.appendChild(hud);
  const arrowEl = hud.querySelector('#arnav-arrow');
  const maneuverEl = hud.querySelector('#arnav-maneuver');
  const distEl = hud.querySelector('#arnav-dist');

  // Cache world-space waypoints per route object so we only transform on change.
  let cacheRoute = null;
  let W = [];

  function worldWaypoints(route, sceneRoot) {
    if (route === cacheRoute) return W;
    cacheRoute = route;
    W = route.waypoints.map((p) => sceneRoot.localToWorld(new THREE.Vector3(p[0], p[1], p[2])));
    return W;
  }

  function pointAhead(segIdx, from2, dist) {
    let cur = from2.clone(), i = segIdx;
    while (i < W.length - 1) {
      const next = flat(W[i + 1]);
      const seg = next.clone().sub(cur);
      const len = seg.length();
      if (len >= dist) return cur.add(seg.multiplyScalar(dist / len));
      dist -= len; cur = next; i++;
    }
    return flat(W[W.length - 1]);
  }

  function show() { hud.hidden = false; }
  function hide() { hud.hidden = true; cacheRoute = null; }

  /**
   * @param {THREE.Camera} camera
   * @param {THREE.Object3D} sceneRoot
   * @param {object} route           active route with .waypoints / .units
   * @param {string} [destinationName]
   * @returns {{remaining:number, maneuver:string, arrowDeg:number}|null} debug snapshot
   */
  function update(camera, sceneRoot, route, destinationName) {
    if (!route || !Array.isArray(route.waypoints) || route.waypoints.length < 2) { hide(); return null; }
    show();
    const w = worldWaypoints(route, sceneRoot);
    const P = flat(camera.getWorldPosition(new THREE.Vector3()));

    // Project the player onto the nearest segment of the path.
    let segIdx = 0, bestD = Infinity, bestPoint = flat(w[0]);
    for (let i = 0; i < w.length - 1; i++) {
      const a = flat(w[i]), b = flat(w[i + 1]);
      const ab = b.clone().sub(a);
      const len2 = ab.lengthSq();
      const t = len2 > 0 ? THREE.MathUtils.clamp(P.clone().sub(a).dot(ab) / len2, 0, 1) : 0;
      const proj = a.clone().add(ab.multiplyScalar(t));
      const d = proj.distanceTo(P);
      if (d < bestD) { bestD = d; segIdx = i; bestPoint = proj; }
    }

    // Remaining distance from the projection to the end, summed along the path.
    let remaining = flat(w[segIdx + 1]).distanceTo(bestPoint);
    for (let i = segIdx + 1; i < w.length - 1; i++) remaining += flat(w[i + 1]).distanceTo(flat(w[i]));

    // Arrow aims at a look-ahead point; angle is relative to the camera's facing.
    const look = pointAhead(segIdx, bestPoint, LOOKAHEAD * scale);
    const fwd3 = camera.getWorldDirection(new THREE.Vector3());
    const fwd = new THREE.Vector2(fwd3.x, fwd3.z);
    if (fwd.lengthSq() < 1e-9) fwd.set(0, 1); else fwd.normalize();
    const right = new THREE.Vector2(-fwd.y, fwd.x); // forward cross up
    const to = look.clone().sub(P);
    if (to.lengthSq() > 1e-9) to.normalize();
    const relFwd = to.dot(fwd), relRight = to.dot(right);
    const arrowDeg = Math.atan2(relRight, relFwd) * 180 / Math.PI;
    arrowEl.style.transform = `rotate(${arrowDeg.toFixed(1)}deg)`;

    // Maneuver text.
    const vertex = segIdx + 1;            // waypoint at the end of the current leg
    const lastLeg = vertex >= w.length - 1;
    let maneuver;
    if (lastLeg && remaining <= ARRIVE * scale) {
      maneuver = destinationName ? `Arriving at ${destinationName}` : 'Arriving';
      arrowEl.classList.add('arrive');
    } else {
      arrowEl.classList.remove('arrive');
      const distToVertex = flat(w[vertex]).distanceTo(bestPoint);
      let turnDeg = 0;
      if (!lastLeg) {
        const inc = flat(w[vertex]).sub(flat(w[vertex - 1]));
        const out = flat(w[vertex + 1]).sub(flat(w[vertex]));
        if (inc.lengthSq() > 1e-9 && out.lengthSq() > 1e-9) {
          inc.normalize(); out.normalize();
          turnDeg = (Math.atan2(inc.x * out.y - inc.y * out.x, inc.dot(out)) * 180 / Math.PI);
        }
      }
      if (!lastLeg && distToVertex <= TURN_PROMPT * scale && Math.abs(turnDeg) >= TURN_MIN_DEG) {
        const side = turnDeg >= 0 ? 'right' : 'left';
        maneuver = route.units !== 'm' ? `Turn ${side} in ${distToVertex.toFixed(2)} scene units` : `Turn ${side} in ${Math.max(1, Math.round(distToVertex))} m`;
      } else {
        maneuver = 'Continue straight';
      }
    }
    maneuverEl.textContent = maneuver;
    distEl.textContent = route.units === 'm'
      ? `${remaining.toFixed(remaining < 10 ? 1 : 0)} m to destination`
      : `${remaining.toFixed(2)} scene units to destination`;

    return { remaining, maneuver, arrowDeg };
  }

  function dispose() { hud.remove(); }

  return { update, show, hide, dispose, el: hud };
}
