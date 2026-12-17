/**
 * Look-at object identification HUD.
 *
 * A compact label pinned just under the crosshair that names whatever object
 * the centre of the view is pointed at, with its category and live distance.
 * Fed each frame by ObjectMarkers.objectAtScreenCenter(); shown only in walk
 * mode. Clicking while locked selects the looked-at object (opens the inspector).
 */
export function createLookAtHud() {
  const hud = document.createElement('div');
  hud.id = 'lookat-hud';
  hud.hidden = true;
  hud.innerHTML = `
    <span class="la-name" id="la-name"></span>
    <span class="la-meta" id="la-meta"></span>
    <span class="la-hint">click to inspect</span>
  `;
  document.body.appendChild(hud);
  const nameEl = hud.querySelector('#la-name');
  const metaEl = hud.querySelector('#la-meta');

  let currentId = null;

  /**
   * @param {{object:object, distance:number}|null} look
   * @param {string} [units]  'm' to render distance in metres
   */
  function update(look, units) {
    if (!look || !look.object) { hide(); return; }
    hud.hidden = false;
    const o = look.object;
    if (o.id !== currentId) { currentId = o.id; nameEl.textContent = o.name || o.id; }
    const dist = Number.isFinite(look.distance)
      ? (units === 'm' ? `${look.distance.toFixed(1)} m` : `${look.distance.toFixed(2)} scene units`)
      : '';
    const cat = o.category && o.category !== 'Detected Objects' ? o.category : null;
    metaEl.textContent = [cat, dist].filter(Boolean).join(' · ');
  }

  function hide() { hud.hidden = true; currentId = null; }
  function dispose() { hud.remove(); }

  return { update, hide, dispose, el: hud };
}
