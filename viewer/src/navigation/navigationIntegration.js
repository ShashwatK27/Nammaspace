import * as THREE from 'three';
import { routeHasArrived } from './routeArrival.js';
import { objectBounds as objectNavigationBounds } from '../data/objectGeometry.js';
import { assertMapBinding, versionedAsset } from '../bundle/sceneContract.js';
import { createNavigationService } from './navigationService.js';
import { createViewerNavigationProvider, toViewerMap } from './viewerNavigationBridge.js';
import { setRouteProvider, clearCurrentRoute } from './navigationAdapter.js';
import { setMapData } from '../ui/minimap.js';
import { isSafeCataloguePath } from '../data/sceneObjects.js';

export { objectBounds as objectNavigationBounds } from '../data/objectGeometry.js';
/** Connect the existing viewer without treating missing maps as free space. */
export async function connectNavigation({ sceneId, config, sceneUrl, root, controls, getObjects, getOriginal, objectCatalogueError = null, geometryError = null }) {
  const synthetic = sceneId === 'navigation-test-room' && config.id === sceneId && config.syntheticNavigationFixture === true;
  const options = { allowSynthetic: synthetic, allowSceneUnits: true };
  const service = createNavigationService(options);
  let map = null;
  const local = point => root.worldToLocal(point.clone());
  const convention = config.navigation?.objectBoundsConvention;
  const resolve = id => {
    const object = getObjects().find(o => o.id === id && o._reviewStatus !== 'rejected');
    return objectNavigationBounds(object, convention);
  };
  const provider = createViewerNavigationProvider(service, {
    resolveObject: (_sceneId, id) => resolve(id),
    maxApproachDistance: config.navigation?.maxApproachDistance,
  });
  const check = provider.getCollisionChecker(sceneId);
  const worldCheck = (from, to) => check(local(from), local(to));
  worldCheck.canOccupy = point => check.canOccupy(local(point));

  function refreshObjects() {
    clearCurrentRoute();
    if (!map) return;
    // Retain original and corrected footprints, including rejected detections:
    // hiding a marker must not silently open a passage through an obstacle.
    const extraObstacles = [];
    for (const current of getObjects()) for (const object of [current, getOriginal(current.id)]) {
      const bounds = objectNavigationBounds(object, convention)?.aabb;
      if (bounds && bounds.max[1] >= map.yRange[0] && bounds.min[1] <= map.yRange[1]) {
        extraObstacles.push([bounds.min[0], bounds.min[2], bounds.max[0], bounds.max[2]]);
      }
    }
    service.registerMap(map, { extraObstacles });
    const display = service.getMap(sceneId);
    // Show the same conservative footprints that movement and routing use.
    const h = display.cellSize;
    for (let row = 0; row < display.size[1]; row++) for (let col = 0; col < display.size[0]; col++) {
      const i = row * display.size[0] + col;
      if (display.grid[i] !== 0) continue;
      // Base grid plus geometry of annotated objects; clearance is still applied only by the engine.
      const x0 = col * h, z0 = row * h;
      // Transform all corners because a map may have yaw.
      const c = Math.cos(map.rotation), s = Math.sin(map.rotation);
      const points = [[x0,z0],[x0+h,z0],[x0,z0+h],[x0+h,z0+h]].map(([x,z]) => [map.origin[0]+c*x+s*z,map.origin[1]-s*x+c*z]);
      const loX = Math.min(...points.map(p=>p[0])), hiX = Math.max(...points.map(p=>p[0]));
      const loZ = Math.min(...points.map(p=>p[1])), hiZ = Math.max(...points.map(p=>p[1]));
      if (extraObstacles.some(b => hiX > b[0] && loX < b[2] && hiZ > b[1] && loZ < b[3])) display.grid[i] = 1;
    }
    setMapData(toViewerMap(display, options), sceneId);
  }
  try {
    setRouteProvider(null); setMapData(null, sceneId);
    controls.setCollisionChecker(null);
    if (geometryError) throw new Error('Reconstruction geometry failed to load');
    // Schema @3 makes calibration.status authoritative. metricScale is never applied here.
    // Only the isolated synthetic test scene may navigate in arbitrary scene units.
    if (!synthetic && config.calibration?.status !== 'calibrated') {
      return { ready: false, message: 'Explore only — metric calibration pending', refreshObjects() {} };
    }
    if (!synthetic && config.units !== 'm') {
      throw new Error('Calibrated scene coordinates must already be exported in metres');
    }
    if (!synthetic && !config.assets?.splat && !config.assets?.mesh) throw new Error('Reconstructed geometry unavailable');
    if (objectCatalogueError) throw new Error('Object catalogue failed validation; obstacle overlay unavailable');
    const path = config.assets?.navmap;
    if (!path) return { ready: false, message: 'Explore only — navigation map unavailable', refreshObjects() {} };
    if (!isSafeCataloguePath(path)) throw new Error('Invalid navigation map path');
    const response = await fetch(versionedAsset(sceneUrl.slice(0, sceneUrl.lastIndexOf('/') + 1), path, config));
    if (!response.ok) throw new Error(`Navigation map HTTP ${response.status}`);
    map = await response.json();
    if (map.sceneId !== sceneId || map.coordinateSpace !== 'scene-root') throw new Error('Navigation map scene/frame mismatch');
    if (!synthetic && map.units !== 'm') throw new Error('Real navigation maps must use the exported metre coordinates directly');
    if (!synthetic) assertMapBinding(sceneId, config, map);
    root.updateWorldMatrix(true, false);
    const q = root.getWorldQuaternion(new THREE.Quaternion());
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const scale = root.getWorldScale(new THREE.Vector3());
    if (up.distanceTo(new THREE.Vector3(0, 1, 0)) > 1e-6 || scale.x <= 0
      || Math.abs(scale.x-scale.y) > 1e-6 || Math.abs(scale.y-scale.z) > 1e-6) throw new Error('Ground navigation requires Y-up and uniform positive scene scale');
    const arrivalRadius=config.navigation?.arrivalRadius;
    if (arrivalRadius!=null && (!Number.isFinite(arrivalRadius)||arrivalRadius<=0)) throw new Error('arrivalRadius must be positive in map units');
    const height = config.player?.heightAboveFloor;
    if (!Number.isFinite(height) || height <= 0 || height > map.yRange[1] - map.floorY) throw new Error('Configure heightAboveFloor in map units within the reviewed body slab');
    refreshObjects();
    if (!worldCheck.canOccupy(controls.camera.position)) throw new Error('Spawn lacks navigation clearance');
    controls.eyeHeight = root.localToWorld(new THREE.Vector3(0, map.floorY + height, 0)).y;
    controls.camera.position.y = controls.eyeHeight;
    controls.spawn.position[1] = controls.eyeHeight;
    controls.flyVertical = false;
    controls.setCollisionChecker(worldCheck);
    setRouteProvider(provider);
    return { ready: true, message: synthetic ? 'Synthetic navigation test' : 'Navigation ready', refreshObjects,
      canWalk: () => worldCheck.canOccupy(controls.camera.position),
      hasArrived: (route,worldPosition,walking=false,previousWorldPosition=null) => routeHasArrived({sceneId,route,map,position:local(worldPosition).toArray(),heightAboveFloor:height,walking,arrivalRadius,checker:check,previousPosition:previousWorldPosition ? local(previousWorldPosition).toArray() : null}),
      service, provider };
  } catch (error) {
    map = null; service.unregisterMap(sceneId); setRouteProvider(null); setMapData(null, sceneId);
    controls.setCollisionChecker(null);
    return { ready: false, message: `Explore only — ${error.message}`, refreshObjects() {} };
  }
}
