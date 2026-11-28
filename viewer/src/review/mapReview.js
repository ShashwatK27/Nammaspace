import { createDraft, draftSource, draftStats, importDraft, paintDraft, worldToDraftCell } from './draftMapModel.js';
import { promoteDraft } from './promoteDraft.js';
import { sampleSceneEvidence } from './sceneEvidence.js';
import './mapReview.css';

export function createMapReview({ root, config, sceneId, onOpen = () => {} }) {
  const toolbar = document.getElementById('viewer-controls');
  if (!toolbar || document.getElementById('vc-review')) return;
  const toggle = document.createElement('button');
  toggle.id = 'vc-review'; toggle.type = 'button'; toggle.className = 'vc-btn vc-labeled';
  toggle.textContent = 'Review map'; toggle.setAttribute('aria-expanded', 'false');
  toolbar.appendChild(toggle);
  let source;
  try { source = draftSource(sceneId, config); }
  catch (error) { toggle.disabled = true; toggle.title = error.message; return; }
  const span = Math.max(source.bounds.max[0]-source.bounds.min[0], source.bounds.max[2]-source.bounds.min[2]);
  const defaultCellSize = source.units === 'm' ? Math.max(0.1, span/128) : Math.max(0.1, span/32);
  let draft = createDraft(source, Number(defaultCellSize.toPrecision(4)));
  const storageKey = `nammaspace:draft-map:${source.sceneId}:${source.configurationKey}`;
  let saved = false, restoreError = '';
  try {
    const text = localStorage.getItem(storageKey);
    if (text) { draft = importDraft(JSON.parse(text), source); saved = true; }
  } catch (error) { restoreError = `Previous draft not loaded: ${error.message}`; }

  const panel = document.createElement('aside');
  panel.id = 'draft-review'; panel.className = 'dr-panel'; panel.hidden = true;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Draft map review');
  panel.innerHTML = `
    <div class="dr-header"><strong>Draft map review</strong><button type="button" id="dr-close" aria-label="Close draft review">×</button></div>
    <div class="dr-body">
      <p id="dr-scene" class="dr-note"></p>
      <p class="dr-warning">Draft only. Proposed free cells are unverified. Draft painting does not enable navigation or change calibration. A calibrated export can be explicitly reviewed below.</p>
      <div class="dr-row"><label>Cell size <input id="dr-cell-size" type="number" min="0.0001" step="any"></label><button id="dr-regrid" type="button">Rebuild grid</button></div>
      <div class="dr-row"><label>Review plane Y <input id="dr-plane" type="number" step="any"></label><span class="dr-note">Annotation height, not a fitted floor.</span></div>
      <div class="dr-row"><label>Evidence Y min <input id="dr-y-min" type="number" step="any"></label><label>Y max <input id="dr-y-max" type="number" step="any"></label><button id="dr-band" type="button">Apply band</button></div>
      <div class="dr-row"><label class="dr-check"><input id="dr-show-evidence" type="checkbox" checked> Show geometry reference</label><button id="dr-resample" type="button">Refresh reference</button></div>
      <div class="dr-brushes" role="group" aria-label="Paint state"><button type="button" data-state="0">Unknown</button><button type="button" data-state="1">Proposed free</button><button type="button" data-state="2">Blocked</button></div>
      <div class="dr-row"><label>Brush <select id="dr-brush-size"><option value="1">1 cell</option><option value="3">3 × 3</option><option value="5">5 × 5</option></select></label><span id="dr-cursor" class="dr-note">+X right · +Z down</span></div>
      <canvas id="dr-canvas" width="640" height="480" aria-label="Paint draft grid" tabindex="0"></canvas>
      <p id="dr-counts" class="dr-note"></p><p id="dr-evidence" class="dr-note"></p>
      <label class="dr-notes-label">Evidence / review notes<textarea id="dr-notes" rows="2" maxlength="20000" placeholder="Record what supports each proposed area and what remains uncertain."></textarea></label>
      <div class="dr-row"><button id="dr-export" type="button">Export draft JSON</button><button id="dr-import" type="button">Import draft</button><button id="dr-clear" type="button">Clear cells</button></div>
      <input id="dr-file" type="file" accept=".json,application/json" hidden>
      <details id="dr-runtime"><summary>Review &amp; export navigation</summary>
        <p class="dr-note" id="dr-runtime-note"></p>
        <div class="dr-row"><label>Reviewer <input id="dr-reviewer" type="text"></label></div>
        <label class="dr-notes-label">Alignment reference <input id="dr-alignment" type="text" placeholder="Frames/features checked against this export"></label>
        <label class="dr-notes-label">Floor and clearance evidence<textarea id="dr-proof" rows="2" placeholder="What supports the marked floor and full body clearance?"></textarea></label>
        <div class="dr-row"><label>Floor Y (m) <input id="dr-floor" type="number" step="any"></label><label>Body height (m) <input id="dr-body" type="number" step="any"></label></div>
        <div class="dr-row"><label>Eye above floor (m) <input id="dr-eye" type="number" step="any"></label><label>Player radius (m) <input id="dr-radius" type="number" step="any"></label></div>
        <label class="dr-check"><input id="dr-floor-ok" type="checkbox"> I reviewed floor support for every proposed free cell.</label>
        <label class="dr-check"><input id="dr-body-ok" type="checkbox"> I reviewed obstacles and clearance through the full body height.</label>
        <label class="dr-check"><input id="dr-alignment-ok" type="checkbox"> I checked map alignment against this scene export.</label>
        <button id="dr-runtime-export" type="button">Export reviewed navigation</button>
        <p class="dr-note">Downloads a review file. Apply it with scene:apply-review, then reload. Unknown cells remain blocked.</p>
      </details>
      <p id="dr-status" class="dr-note" role="status"></p>
    </div>`;
  document.body.appendChild(panel);
  const el = id => panel.querySelector(`#${id}`);
  const canvas = el('dr-canvas'), ctx = canvas.getContext('2d');
  const metricReady = source.units === 'm' && Boolean(source.version);
  el('dr-runtime-note').textContent = metricReady
    ? 'Only approve areas you have checked. Geometry samples alone do not establish floor support or clearance.'
    : 'Runtime export is locked until this scene has measured calibration, metre coordinates and a sceneVersion. Drafting remains available.';
  el('dr-runtime').querySelectorAll('input,textarea,button').forEach(input=>input.disabled=!metricReady);
  for (const [id,value] of [['dr-floor',draft.planeY],['dr-body',''],['dr-eye',config.player?.heightAboveFloor??''],['dr-radius',config.player?.radius??'']]) el(id).value=value;
  for (const id of ['dr-floor','dr-body','dr-eye','dr-radius']) el(id).addEventListener('input',()=>{for(const check of ['dr-floor-ok','dr-body-ok','dr-alignment-ok'])el(check).checked=false;});
  el('dr-runtime-export').addEventListener('click',()=>attempt(()=>{
    const result = promoteDraft({sceneId,config,draft,review:{
      reviewer:el('dr-reviewer').value,alignmentReference:el('dr-alignment').value,evidence:el('dr-proof').value,
      floorY:number('dr-floor'),bodyHeight:number('dr-body'),heightAboveFloor:number('dr-eye'),playerRadius:number('dr-radius'),
      floorReviewed:el('dr-floor-ok').checked,clearanceReviewed:el('dr-body-ok').checked,alignmentReviewed:el('dr-alignment-ok').checked,
    }});
    const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)+'\n'],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download=`${sceneId}-reviewed-navigation.json`;
    document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    status('Review exported. Use scene:apply-review to validate object clearance and install it with a backup.');
  }));

  let evidence = { points: [], sourceCount: 0, kind: 'geometry samples' }, sampled = false;
  let paintState = 2, painting = false, previousCell = null, frame = null, saveTimer = null;
  el('dr-scene').textContent = `${sceneId} · ${source.units} · ${source.calibrationStatus} · version ${source.version ?? 'not supplied'}`;
  function status(message, error = false) {
    el('dr-status').textContent = message; el('dr-status').classList.toggle('dr-error', error);
  }
  function inputs() {
    el('dr-cell-size').value = draft.cellSize; el('dr-plane').value = draft.planeY;
    el('dr-y-min').value = draft.evidenceBand[0]; el('dr-y-max').value = draft.evidenceBand[1];
    el('dr-notes').value = draft.review.notes;
  }
  inputs();
  function persist() {
    clearTimeout(saveTimer);
    try { localStorage.setItem(storageKey, JSON.stringify(draft)); status('Saved locally as an unapproved draft. Export JSON to share it.'); }
    catch { status('Local save unavailable. Use Export draft JSON to keep your work.', true); }
  }
  function changed() {
    for (const id of ['dr-floor-ok','dr-body-ok','dr-alignment-ok']) el(id).checked=false;
    draft.updatedAt = new Date().toISOString();
    clearTimeout(saveTimer); saveTimer = setTimeout(persist, 200); redraw();
  }
  function attempt(fn) { try { fn(); } catch (error) { status(error.message, true); } }
  function number(id) {
    const text = el(id).value.trim(), value = Number(text);
    if (!text || !Number.isFinite(value)) throw new Error('Enter a finite number');
    return value;
  }
  function viewport() {
    const width = draft.dimensions.width * draft.cellSize, height = draft.dimensions.height * draft.cellSize;
    const scale = Math.min((canvas.width-32)/width, (canvas.height-32)/height);
    return { x: (canvas.width-width*scale)/2, y: (canvas.height-height*scale)/2, scale, width, height };
  }
  function draw() {
    frame = null;
    const view = viewport();
    ctx.fillStyle = '#101927'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    let inBand = 0;
    const bandTolerance = Math.max(1, Math.abs(draft.evidenceBand[0]), Math.abs(draft.evidenceBand[1])) * 1e-6;
    if (el('dr-show-evidence').checked) {
      ctx.fillStyle = '#d9e2ef';
      for (const [x,y,z] of evidence.points) {
        if (y < draft.evidenceBand[0]-bandTolerance || y > draft.evidenceBand[1]+bandTolerance) continue;
        const px = view.x + (x-draft.origin[0])*view.scale, py = view.y + (z-draft.origin[1])*view.scale;
        if (px < view.x || py < view.y || px >= view.x+view.width*view.scale || py >= view.y+view.height*view.scale) continue;
        ctx.fillRect(px, py, 1.7, 1.7); inBand++;
      }
    }
    const size = draft.cellSize * view.scale;
    const colors = ['rgba(231,180,90,0.08)', 'rgba(63,194,154,0.55)', 'rgba(233,105,105,0.65)'];
    for (let row = 0; row < draft.dimensions.height; row++) for (let col = 0; col < draft.dimensions.width; col++) {
      const x = view.x+col*size, y = view.y+row*size;
      ctx.fillStyle = colors[draft.cells[row*draft.dimensions.width+col]]; ctx.fillRect(x,y,size,size);
      if (size >= 5) { ctx.strokeStyle = '#59687980'; ctx.lineWidth = 0.5; ctx.strokeRect(x,y,size,size); }
    }
    ctx.strokeStyle = '#b6c9df'; ctx.lineWidth = 1; ctx.strokeRect(view.x,view.y,view.width*view.scale,view.height*view.scale);
    const counts = draftStats(draft);
    el('dr-counts').textContent = `${draft.dimensions.width} × ${draft.dimensions.height} cells · unknown ${counts.unknown} · proposed free ${counts.proposedFree} · blocked ${counts.blocked}`;
    el('dr-evidence').textContent = `${evidence.points.length.toLocaleString()} sampled ${evidence.kind}; ${inBand.toLocaleString()} shown. Samples are appearance reference, not collision geometry.`;
  }
  function redraw() { if (frame == null) frame = requestAnimationFrame(draw); }
  async function resample() {
    status('Sampling the loaded geometry for visual reference…');
    await new Promise(resolve => requestAnimationFrame(resolve));
    try { evidence = sampleSceneEvidence(root); sampled = true; redraw(); status(evidence.points.length ? 'Reference ready. Inspect height bands; blank areas stay unknown.' : 'No geometry reference available. Keep uncertain areas unknown.'); }
    catch (error) { status(`Reference unavailable: ${error.message}`, true); }
  }
  function open() {
    if (document.pointerLockElement) document.exitPointerLock();
    onOpen(); panel.hidden = false; toggle.classList.add('active'); toggle.setAttribute('aria-expanded','true');
    redraw(); if (!sampled) void resample();
  }
  function close() { persist(); panel.hidden = true; toggle.classList.remove('active'); toggle.setAttribute('aria-expanded','false'); }
  toggle.addEventListener('click', () => panel.hidden ? open() : close());
  el('dr-close').addEventListener('click', close);
  panel.querySelectorAll('[data-state]').forEach(button => {
    button.addEventListener('click', () => { paintState = Number(button.dataset.state); updateBrush(); });
  });
  function updateBrush() {
    panel.querySelectorAll('[data-state]').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.state)===paintState)));
  }
  updateBrush();
  function cellAt(event) {
    const rect = canvas.getBoundingClientRect(), view = viewport();
    const px = (event.clientX-rect.left)*canvas.width/rect.width, py = (event.clientY-rect.top)*canvas.height/rect.height;
    const x = draft.origin[0]+(px-view.x)/view.scale, z = draft.origin[1]+(py-view.y)/view.scale;
    el('dr-cursor').textContent = `X ${x.toFixed(2)} · Z ${z.toFixed(2)}`;
    return worldToDraftCell(draft,x,z);
  }
  function paint(cell) {
    if (!cell) { previousCell = null; return; }
    const from = previousCell ?? cell, steps = Math.max(Math.abs(cell[0]-from[0]),Math.abs(cell[1]-from[1]),1);
    for (let i=0;i<=steps;i++) paintDraft(draft,Math.round(from[0]+(cell[0]-from[0])*i/steps),Math.round(from[1]+(cell[1]-from[1])*i/steps),paintState,Number(el('dr-brush-size').value));
    previousCell = cell; changed();
  }
  canvas.addEventListener('pointerdown', event => { if (event.button!==0) return; event.preventDefault(); painting=true; canvas.setPointerCapture(event.pointerId); paint(cellAt(event)); });
  canvas.addEventListener('pointermove', event => { const cell=cellAt(event); if (painting) paint(cell); });
  function endPaint() { if (painting) persist(); painting=false; previousCell=null; }
  canvas.addEventListener('pointerup',endPaint); canvas.addEventListener('pointercancel',endPaint);
  el('dr-regrid').addEventListener('click', () => attempt(() => {
    const next = createDraft(source,number('dr-cell-size'));
    if (draft.cells.some(v=>v!==0) && !confirm('Rebuilding clears painted cells. Export the current draft first if needed. Continue?')) return;
    next.review.notes=draft.review.notes; next.planeY=draft.planeY; next.evidenceBand=[...draft.evidenceBand];
    draft=next; inputs(); changed();
  }));
  el('dr-plane').addEventListener('change', () => attempt(() => { draft.planeY=number('dr-plane'); changed(); }));
  el('dr-band').addEventListener('click', () => attempt(() => {
    const band=[number('dr-y-min'),number('dr-y-max')]; if (band[0]>band[1]) throw new Error('Y min must not exceed Y max');
    draft.evidenceBand=band; changed();
  }));
  el('dr-show-evidence').addEventListener('change',redraw);
  el('dr-resample').addEventListener('click',()=>void resample());
  el('dr-notes').addEventListener('input',()=>{draft.review.notes=el('dr-notes').value;changed();});
  el('dr-clear').addEventListener('click',()=>{if(confirm('Reset every cell to unknown?')){draft.cells.fill(0);changed();}});
  el('dr-export').addEventListener('click',()=>{
    persist(); const url=URL.createObjectURL(new Blob([JSON.stringify(draft,null,2)+'\n'],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download=`${sceneId.replace(/[^a-zA-Z0-9_-]/g,'_')}-draft-navmap.json`;
    document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  el('dr-import').addEventListener('click',()=>el('dr-file').click());
  el('dr-file').addEventListener('change',async()=>{
    const file=el('dr-file').files[0]; if(!file)return;
    try {
      if(file.size>2000000)throw new Error('Draft JSON is too large');
      const next=importDraft(JSON.parse(await file.text()),source);
      if(draft.cells.some(v=>v!==0)&&!confirm('Replace the current draft with this imported draft?'))return;
      draft=next;inputs();changed();status('Draft imported. It remains unapproved.');
    }catch(error){status(error.message,true);}finally{el('dr-file').value='';}
  });
  window.addEventListener('beforeunload',persist);
  status(restoreError || (saved?'Restored your local draft.':'New draft: every cell starts unknown.'),Boolean(restoreError));
  if(new URLSearchParams(location.search).get('review')==='1')open();
  return { open, close };
}
