/**
 * NammaSpace — Main entry point (Round 2).
 *
 * Architecture:
 *   - Preserves the Three.js renderer, sceneLoader, FirstPersonControls pipeline.
 *   - Adds two explicit interaction modes: EXPLORE (default) and WALK.
 *   - Explore mode: free cursor, UI panels interactive, marker clicking works.
 *   - Walk mode: pointer-locked WASD+mouse-look, activated by a scene click or the Walk button.
 *   - Escape ONLY releases pointer lock → returns to Explore mode. No overlay.
 *   - Explorer sidebar is hidden by default, toggled from the toolbar.
 *   - Inspector appears contextually on object selection.
 *   - Minimap shows camera position/heading, no fabricated floor plans.
 */

import * as THREE from 'three';
import { FirstPersonControls } from './firstPersonControls.js';
import { loadScene } from './sceneLoader.js';
import { createMapReview } from './review/mapReview.js';
import { createArrivalPopup } from './ui/arrivalPopup.js';

// Core
import { enterWalkMode, enterExploreMode, isWalkMode } from './core/modeManager.js';
import { on, emit } from './core/eventBus.js';

// UI
import { createTopNav, updateNavScene, updateNavFps, updateNavStatus } from './ui/topNav.js';
import { createExplorer, toggleExplorer, setExplorerObjects } from './ui/explorer.js';
import { createInspector } from './ui/inspector.js';
import { createViewerControls, setMarkerAvailability, setMarkerVisibleState } from './ui/viewerControls.js';
import { createLoadingIndicator, setLoadingText, setLoadingError, hideLoading } from './ui/overlay.js';
import { createMinimap, toggleMinimap, updateMinimap } from './ui/minimap.js';
import { createNavHud } from './ui/navHud.js';
import { createLookAtHud } from './ui/lookAtHud.js';

// Scene interaction
import { ObjectMarkers } from './scene/objectMarkers.js';
import { CameraAnimator } from './scene/cameraAnimator.js';

// Navigation
import { isPlatformPreview } from './bundle/sceneContract.js';
import { platformDisplay } from './navigation/platformDisplay.js';
import { RouteRenderer } from './navigation/routeRenderer.js';
import {
  setRouteProvider, clearCurrentRoute, setStartPositionProvider, getActiveRoute, completeCurrentRoute,
} from './navigation/navigationAdapter.js';
import { connectNavigation } from './navigation/navigationIntegration.js';
import { getOriginalObject } from './data/annotationManager.js';

// Data
import { loadSceneObjects, allowsMockObjects, catalogueRevision } from './data/sceneObjects.js';
import { loadAnnotations, getActiveObjects, getAllAnnotatedObjects } from './data/annotationManager.js';
import { deselect, select } from './core/selectionManager.js';

// CSS
import './styles/main.css';

// ---------------------------------------------------------------------------
// Error panel (debug, carried over from original)
// ---------------------------------------------------------------------------
const errPanel = document.createElement('div');
errPanel.style.cssText = 'position:fixed;top:52px;right:8px;max-width:40vw;max-height:50vh;overflow:auto;'
  + 'z-index:999;font:11px/1.4 monospace;color:#ff9b9b;background:rgba(30,0,0,0.82);'
  + 'padding:8px 10px;border:1px solid #663;border-radius:6px;white-space:pre-wrap;display:none;';
document.body.appendChild(errPanel);
function logErr(tag, msg) {
  errPanel.style.display = 'block';
  errPanel.textContent += `[${tag}] ${msg}\n`;
}
window.addEventListener('error', (e) => logErr('error', e.message + (e.filename ? ` @ ${e.filename}:${e.lineno}` : '')));
window.addEventListener('unhandledrejection', (e) => logErr('promise', String(e.reason && e.reason.message || e.reason)));
const _cerr = console.error.bind(console);
console.error = (...a) => { logErr('console', a.map(String).join(' ')); _cerr(...a); };

// ---------------------------------------------------------------------------
// Scene selection (from URL query)
// ---------------------------------------------------------------------------
const _sceneId = new URLSearchParams(location.search).get('scene') || 'room2';
const SCENE_URL = `/scenes/${_sceneId}/scene.json`;

// ---------------------------------------------------------------------------
// Three.js core (PRESERVED)
// ---------------------------------------------------------------------------
const appEl = document.getElementById('app');

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
appEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2D3032);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 1000);

let controls = null;
let requestWalkFn = null;
let objectMarkers = null;
let cameraAnimator = null;
let routeRenderer = null;
let navigationConnection = null;
let markersVisible = false;
let navHud = null;
let lookAtHud = null;
let sceneRootRef = null;
let sceneConfigRef = null;
const clock = new THREE.Clock();

// ---------------------------------------------------------------------------
// Create UI shell immediately (before scene loads)
// ---------------------------------------------------------------------------
createTopNav('', {
  onWalk: () => requestWalkFn?.(),
  onExplore: () => enterExploreMode(),
});
createExplorer();      // hidden by default (has .closed class)
createInspector();
createLoadingIndicator();
const arrivalPopup=createArrivalPopup();
const crosshair = document.getElementById('crosshair');

// ---------------------------------------------------------------------------
// Initialise
// ---------------------------------------------------------------------------
async function init() {
  updateNavStatus('Loading…', false);
  setLoadingText('Loading scene…');

  const { config, root, debug } = await loadScene(SCENE_URL);
  scene.add(root);
  sceneRootRef = root;
  sceneConfigRef = config;
  const preview = isPlatformPreview(_sceneId,config);
  if (preview) {
    camera.near = .003;
    camera.updateProjectionMatrix();
  }

  const sceneName = config.name ?? config.id ?? 'Scene';
  updateNavScene(sceneName);
  updateNavStatus('Ready', true);
  hideLoading();

  // First-person controls (PRESERVED)
  controls = new FirstPersonControls(camera, renderer.domElement, config);
  scene.add(controls.object);

  // AR heads-up displays: turn-by-turn navigation + look-at object identity.
  navHud = createNavHud(preview ? .05 : 1);
  lookAtHud = createLookAtHud();

  // Object markers share the visual scene root's local coordinates. All real
  // scenes require an explicitly configured assets.objects catalogue.
  objectMarkers = new ObjectMarkers(root, camera, renderer.domElement, [], preview ? .06 : 1);
  cameraAnimator = new CameraAnimator(camera, { controls, sceneRoot: root });

  const objectCatalogue = await loadSceneObjects({ sceneId: _sceneId, config, sceneUrl: SCENE_URL });
  // Load annotations: merge saved corrections with the original catalogue.
  // For mock objects, we still use them directly but wrap through the annotation layer.
  loadAnnotations(_sceneId, objectCatalogue.objects, {version:catalogueRevision(config, objectCatalogue.objects)});
  replaceSceneObjects(objectCatalogue);
  if (objectCatalogue.error) console.warn('[NammaSpace]', objectCatalogue.error);

  // Minimap
  createMinimap(camera, config, { sceneRoot: root, sceneId: _sceneId });

  // -----------------------------------------------------------------------
  // Route Renderer & Navigation Setup
  // -----------------------------------------------------------------------
  routeRenderer = new RouteRenderer(root, camera, { ...(preview ? platformDisplay : {}), heightOffset: config.navigation?.routeLift ?? 0.03 });
  setStartPositionProvider(() => {
    const worldPos = camera.getWorldPosition(new THREE.Vector3());
    return root.worldToLocal(worldPos).toArray();
  });

  navigationConnection = await connectNavigation({
    sceneId: _sceneId, config, sceneUrl: SCENE_URL, root, controls,
    getObjects: getAllAnnotatedObjects, getOriginal: getOriginalObject, objectCatalogueError: objectCatalogue.error, geometryError: debug.splatError,
  });
  cameraAnimator.controlsRef.preservePosition = navigationConnection.ready;
  if (new URLSearchParams(location.search).has('debug')) {
    window.__nammaDebug = { camera, root, controls, navigation: navigationConnection, routeRenderer, renderer, objectMarkers, navHud, lookAtHud };
  }
  updateNavStatus(navigationConnection.message, navigationConnection.ready);
  const notice = document.createElement('div');
  notice.id = 'navigation-notice';
  notice.textContent = config.demonstration?.synthetic === true
    ? 'SYNTHETIC WORKFLOW TEST · invented geometry, calibration and objects'
    : config.syntheticNavigationFixture === true
    ? 'SYNTHETIC TEST ROOM · scene units · select Test Desk, then Navigate'
    : preview && navigationConnection.ready ? navigationConnection.message
    : navigationConnection.ready ? 'Ground navigation ready' : 'Explore mode · no reviewed navigation map';
  const baseNotice = notice.textContent;
  document.body.appendChild(notice);

  on('navigation:route-found', (route) => {
    arrivalPopup.hide({immediate:true});
    notice.textContent = `${baseNotice} · Click the scene to walk · Esc for cursor`;
    updateNavStatus('Route active',true);
    // Selecting a rear seat faces the seat through the seating block.
    // Start the walk looking along the aisle instead.
    if (preview && !isWalkMode()) {
      const next = route.waypoints.slice(1).find(([x,,z]) =>
        Math.hypot(x-route.waypoints[0][0], z-route.waypoints[0][2]) > .001);
      if (next) {
        const target = root.localToWorld(new THREE.Vector3(...next));
        target.y = camera.position.y;
        camera.lookAt(target);
        camera.rotateX(-.37);
      }
    }
    routeRenderer?.renderRoute(route);
  });
  on('navigation:route-cleared', () => {
    arrivalPopup.hide({immediate:true});
    routeRenderer?.clearRoute();
    notice.textContent = baseNotice;
    updateNavStatus(navigationConnection.message,navigationConnection.ready);
  });
  on('navigation:arrived', ({sceneId,destinationId}) => {
    if (sceneId!==_sceneId) return;
    arrivalPopup.show(getActiveObjects().find(object=>object.id===destinationId)?.name);
    notice.textContent = `${baseNotice} · Destination reached`;
    updateNavStatus('Destination reached',true);
  });

  // -----------------------------------------------------------------------
  // Annotation event sync — keep markers and explorer in sync with edits
  // -----------------------------------------------------------------------
  on('annotation:updated', () => _handleAnnotationSync());
  on('annotation:rejected', () => _handleAnnotationSync());
  on('annotation:reset', () => _handleAnnotationSync());

  // -----------------------------------------------------------------------
  // MODE SYSTEM — the critical fix
  // -----------------------------------------------------------------------
  // Pointer lock change: this is the SINGLE source of truth for mode state.
  // When pointer lock is acquired → Walk mode.
  // When pointer lock is released (Escape, blur, API) → Explore mode.
  // NO overlay is shown on unlock. Just mode transition.
  controls.onLockChange(
    () => {
      // Pointer lock acquired → Walk mode
      enterWalkMode();
      crosshair.style.display = 'block';
      notice.textContent=baseNotice;
      if (navigationConnection?.ready) updateNavStatus(getActiveRoute() ? 'Route active' : navigationConnection.message,true);
    },
    () => {
      // Pointer lock released → Explore mode (Escape, tab switch, etc.)
      enterExploreMode();
      crosshair.style.display = 'none';
      if (getActiveRoute()) notice.textContent=`${baseNotice} · Click the scene to walk · Esc for cursor`;
    },
  );

  // A direct user click keeps browser pointer-lock permission attached to the gesture.
  // The same clearance checks apply to the toolbar and scene entry points.
  function requestWalk() {
    if (!controls || isWalkMode() || document.pointerLockElement) return;
    if (navigationConnection?.ready && !navigationConnection.canWalk()) {
      updateNavStatus('Current position is blocked; use Reset',false);
      return;
    }
    cameraAnimator?.cancel();
    renderer.domElement.focus({preventScroll:true});
    controls.lock();
  }
  requestWalkFn = requestWalk;
  renderer.domElement.tabIndex=0;
  renderer.domElement.setAttribute('aria-label','3D scene: click to walk; press Escape to restore the cursor');
  renderer.domElement.addEventListener('click',event=>{
    // Object-marker clicks consume their event before this listener runs.
    // Panel and toolbar clicks never target this scene canvas.
    if (event.defaultPrevented || event.button!==0 || event.ctrlKey || event.metaKey || event.altKey) return;
    // While locked (walk mode) a click inspects whatever the crosshair is on.
    if (document.pointerLockElement === renderer.domElement) {
      const look = objectMarkers?.objectAtScreenCenter(camera);
      if (look?.object) { select(look.object); return; }
    }
    requestWalk();
  });

  // -----------------------------------------------------------------------
  // Viewer toolbar callbacks
  // -----------------------------------------------------------------------
  // Elevation / fly toggle (toolbar button or the F key both route here).
  function restoreGroundStatus() {
    if (navigationConnection?.ready) updateNavStatus(getActiveRoute() ? 'Route active' : navigationConnection.message, true);
    else updateNavStatus(navigationConnection?.message ?? 'Ready', navigationConnection?.ready ?? true);
  }
  controls.onElevationChange = (isOn, info = {}) => {
    emit(isOn ? 'elevation:on' : 'elevation:off');
    if (isOn) updateNavStatus('Elevation on · E/Space up · Q/Ctrl down · F to land', true);
    else if (info.relocated) updateNavStatus('Landed on nearest clear floor — walk collision on', true);
    else restoreGroundStatus();
  };

  createViewerControls({
    onToggleExplorer: () => toggleExplorer(),
    onWalk: requestWalk,
    onToggleElevation: () => {
      if (!controls) return;
      // Vertical keys need pointer lock; enter walk first if we're not already.
      if (!isWalkMode() && !document.pointerLockElement) requestWalk();
      controls.toggleElevation();
    },
    onReset: () => {
      if (controls && controls.reset() === false) updateNavStatus('Reset position is blocked', false);
    },
    onToggleMarkers: () => {
      if (!objectMarkers?.markerMap.size) return;
      markersVisible = !markersVisible;
      objectMarkers.setVisible(markersVisible);
      setMarkerVisibleState(markersVisible);
    },
    onToggleMap: () => toggleMinimap(),
  });

  // The catalogue loads before the toolbar exists; sync its initial marker state now.
  setMarkerAvailability(objectMarkers.markerMap.size>0);
  setMarkerVisibleState(markersVisible);

  createMapReview({ root, config, sceneId: _sceneId, onOpen: () => cameraAnimator?.cancel() });

  // Start render loop
  animate();
}

/** Replace the displayed object data without leaking selection or old markers. */
function replaceSceneObjects(catalogue) {
  deselect(); // closes inspector and clears selected-object state
  clearCurrentRoute();
  routeRenderer?.clearRoute();
  cameraAnimator?.cancel();
  markersVisible = false;
  // Use annotated (merged) active objects for 3D markers; provide all objects to explorer so rejected ones can be viewed/restored
  const activeObjs = getActiveObjects();
  const allObjs = getAllAnnotatedObjects();
  objectMarkers?.setObjects(activeObjs);
  objectMarkers?.setVisible(false);
  setExplorerObjects(allObjs, { isMock: catalogue.source === 'mock' });
  setMarkerAvailability(activeObjs.length > 0);
  setMarkerVisibleState(false);
}

/** Resync explorer and markers when annotations change (without full reload). */
function _handleAnnotationSync() {
  navigationConnection?.refreshObjects();
  const activeObjs = getActiveObjects();
  const allObjs = getAllAnnotatedObjects();
  objectMarkers?.setObjects(activeObjs);
  objectMarkers?.setVisible(markersVisible && activeObjs.length > 0);
  setExplorerObjects(allObjs, { isMock: false });
  setMarkerAvailability(activeObjs.length > 0);
  if (!activeObjs.length) setMarkerVisibleState(false);
}

// ---------------------------------------------------------------------------
// FPS smoothing
// ---------------------------------------------------------------------------
let fpsAccum = 0, fpsFrames = 0, fpsTimer = 0;

// ---------------------------------------------------------------------------
// Animation loop
// ---------------------------------------------------------------------------
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.1);

  const arrivalFrom=navigationConnection?.ready && isWalkMode() ? camera.getWorldPosition(new THREE.Vector3()) : null;

  // Camera animation takes priority over walk controls
  const animating = cameraAnimator?.update(dt);
  if (!animating && controls && isWalkMode()) {
    controls.update(dt);
  }

  // Check the grounded camera against the active endpoint after movement.
  // Explore/focus animations do not complete a route.
  if (!animating && navigationConnection?.ready && isWalkMode()) {
    const route=getActiveRoute();
    if (route && navigationConnection.hasArrived?.(route,camera.getWorldPosition(new THREE.Vector3()),true,arrivalFrom)) {
      completeCurrentRoute(route);
    }
  }

  // Update 3D markers
  if (objectMarkers) objectMarkers.update();

  // Update 3D route animation
  if (routeRenderer) routeRenderer.update(dt);

  // AR turn-by-turn HUD (whenever a route is active)
  if (navHud && sceneRootRef) {
    const route = getActiveRoute();
    if (route) {
      const dest = getActiveObjects().find((o) => o.id === route.destinationId);
      navHud.update(camera, sceneRootRef, route, dest?.name);
    } else {
      navHud.hide();
    }
  }

  // Look-at object identification (walk mode only)
  if (lookAtHud && objectMarkers) {
    if (isWalkMode()) {
      lookAtHud.update(objectMarkers.objectAtScreenCenter(camera), sceneConfigRef?.units);
    } else {
      objectMarkers.lastLookAt = null;
      lookAtHud.hide();
    }
  }

  // Update minimap
  updateMinimap();

  // Render
  renderer.render(scene, camera);

  // FPS counter
  fpsAccum += dt;
  fpsFrames++;
  fpsTimer += dt;
  if (fpsTimer >= 0.5) {
    updateNavFps(Math.round(fpsFrames / fpsAccum));
    fpsAccum = 0;
    fpsFrames = 0;
    fpsTimer = 0;
  }
}

// ---------------------------------------------------------------------------
// Resize handler (PRESERVED)
// ---------------------------------------------------------------------------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------
init().catch((err) => {
  console.error(err);
  setLoadingError(`Failed to load scene: ${err.message}`);
  updateNavStatus('Error', false);
});
