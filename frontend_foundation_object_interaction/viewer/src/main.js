/**
 * NammaSpace — Main entry point (Round 2).
 *
 * Architecture:
 *   - Preserves the Three.js renderer, sceneLoader, FirstPersonControls pipeline.
 *   - Adds two explicit interaction modes: EXPLORE (default) and WALK.
 *   - Explore mode: free cursor, UI panels interactive, marker clicking works.
 *   - Walk mode: pointer-locked WASD+mouse-look, activated only by Walk button.
 *   - Escape ONLY releases pointer lock → returns to Explore mode. No overlay.
 *   - Explorer sidebar is hidden by default, toggled from the toolbar.
 *   - Inspector appears contextually on object selection.
 *   - Minimap shows camera position/heading, no fabricated floor plans.
 */

import * as THREE from 'three';
import { FirstPersonControls } from './firstPersonControls.js';
import { loadScene } from './sceneLoader.js';

// Core
import { enterWalkMode, enterExploreMode, isWalkMode } from './core/modeManager.js';
import { on } from './core/eventBus.js';

// UI
import { createTopNav, updateNavScene, updateNavFps, updateNavStatus } from './ui/topNav.js';
import { createExplorer, toggleExplorer, setExplorerObjects } from './ui/explorer.js';
import { createInspector } from './ui/inspector.js';
import { createViewerControls, setMarkerAvailability, setMarkerVisibleState } from './ui/viewerControls.js';
import { createLoadingIndicator, setLoadingText, setLoadingError, hideLoading } from './ui/overlay.js';
import { createMinimap, toggleMinimap, updateMinimap } from './ui/minimap.js';

// Scene interaction
import { ObjectMarkers } from './scene/objectMarkers.js';
import { CameraAnimator } from './scene/cameraAnimator.js';

// Navigation
import { RouteRenderer } from './navigation/routeRenderer.js';
import {
  setRouteProvider, clearCurrentRoute, setStartPositionProvider,
} from './navigation/navigationAdapter.js';
import { DevRouteProvider } from './navigation/devRouteProvider.js';

// Data
import { loadSceneObjects, allowsMockObjects } from './data/sceneObjects.js';
import { loadAnnotations, getActiveObjects, getAllAnnotatedObjects } from './data/annotationManager.js';
import { deselect } from './core/selectionManager.js';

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
const _sceneId = new URLSearchParams(location.search).get('scene') || 'placeholder-room';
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
scene.background = new THREE.Color(0x0F1724);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 1000);

let controls = null;
let objectMarkers = null;
let cameraAnimator = null;
let routeRenderer = null;
let markersVisible = false;
const clock = new THREE.Clock();

// ---------------------------------------------------------------------------
// Create UI shell immediately (before scene loads)
// ---------------------------------------------------------------------------
createTopNav('');
createExplorer();      // hidden by default (has .closed class)
createInspector();
createLoadingIndicator();
const crosshair = document.getElementById('crosshair');

// ---------------------------------------------------------------------------
// Initialise
// ---------------------------------------------------------------------------
async function init() {
  updateNavStatus('Loading…', false);
  setLoadingText('Loading scene…');

  const { config, root, debug } = await loadScene(SCENE_URL);
  scene.add(root);

  const sceneName = config.name ?? config.id ?? 'Scene';
  updateNavScene(sceneName);
  updateNavStatus('Ready', true);
  hideLoading();

  // First-person controls (PRESERVED)
  controls = new FirstPersonControls(camera, renderer.domElement, config);
  scene.add(controls.object);

  // Object markers share the visual scene root's local coordinates. All real
  // scenes require an explicitly configured assets.objects catalogue.
  objectMarkers = new ObjectMarkers(root, camera, renderer.domElement, []);
  cameraAnimator = new CameraAnimator(camera, { controls, sceneRoot: root });

  const objectCatalogue = await loadSceneObjects({ sceneId: _sceneId, config, sceneUrl: SCENE_URL });
  // Load annotations: merge saved corrections with the original catalogue.
  // For mock objects, we still use them directly but wrap through the annotation layer.
  loadAnnotations(_sceneId, objectCatalogue.objects);
  replaceSceneObjects(objectCatalogue);
  if (objectCatalogue.error) console.warn('[NammaSpace]', objectCatalogue.error);

  // Minimap
  createMinimap(camera, config);

  // -----------------------------------------------------------------------
  // Route Renderer & Navigation Setup
  // -----------------------------------------------------------------------
  routeRenderer = new RouteRenderer(root, camera);
  setStartPositionProvider(() => {
    const worldPos = camera.getWorldPosition(new THREE.Vector3());
    return root.worldToLocal(worldPos).toArray();
  });

  // Only the designated development fixture (placeholder-room) gets the dev route provider.
  // Real reconstructed scenes (such as room2) report "Navigation data not available"
  // until Amartya's real navigation system is integrated.
  if (allowsMockObjects(_sceneId, config)) {
    const devProvider = new DevRouteProvider({ supportedScene: 'placeholder-room' });
    setRouteProvider(devProvider);
    const checker = devProvider.getCollisionChecker('placeholder-room');
    if (checker) controls.setCollisionChecker(checker);
  } else {
    setRouteProvider(null);
  }

  on('navigation:route-found', (route) => {
    routeRenderer?.renderRoute(route);
  });
  on('navigation:route-cleared', () => {
    routeRenderer?.clearRoute();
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
    },
    () => {
      // Pointer lock released → Explore mode (Escape, tab switch, etc.)
      enterExploreMode();
      crosshair.style.display = 'none';
    },
  );

  // -----------------------------------------------------------------------
  // Viewer toolbar callbacks
  // -----------------------------------------------------------------------
  createViewerControls({
    onToggleExplorer: () => toggleExplorer(),
    onWalk: () => {
      if (controls && !isWalkMode()) {
        controls.lock(); // browser requests pointer lock
      }
    },
    onReset: () => {
      if (controls) controls.reset();
    },
    onToggleMarkers: () => {
      if (!objectMarkers?.markerMap.size) return;
      markersVisible = !markersVisible;
      objectMarkers.setVisible(markersVisible);
      setMarkerVisibleState(markersVisible);
    },
    onToggleMap: () => toggleMinimap(),
  });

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

  // Camera animation takes priority over walk controls
  const animating = cameraAnimator?.update(dt);
  if (!animating && controls && isWalkMode()) {
    controls.update(dt);
  }

  // Update 3D markers
  if (objectMarkers) objectMarkers.update();

  // Update 3D route animation
  if (routeRenderer) routeRenderer.update(dt);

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
