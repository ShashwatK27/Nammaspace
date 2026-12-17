import { isPlatformPreview, assertPreviewBinding, assertMetricScene, assertMapBinding, assertObjectBinding, sceneVersion } from './sceneContract.js';
import { normalizeObjectCatalogue } from '../data/sceneObjects.js';
import { objectBounds, objectObstacles } from '../data/objectGeometry.js';
import { NavigationEngine } from '../navigation/navigationCore.js';

export function validateBundleData({sceneId, scene, map=null, catalogue=null}) {
  const errors=[], navigationErrors=[], warnings=[], routes=[];
  let objects=[], engine=null;
  try {
    sceneVersion(scene);
    if (scene.id !== sceneId) throw new Error('scene.id must equal the scene folder ID');
    if (scene.schema !== 'nammaspace/scene@3') throw new Error('Expected nammaspace/scene@3 (use scene:ingest for legacy exports)');
    const b=scene.bounds, p=scene.spawn?.position;
    if (!b || !['min','max'].every(k=>Array.isArray(b[k])&&b[k].length===3&&b[k].every(Number.isFinite))
      || b.max.some((v,i)=>v<=b.min[i])) throw new Error('Finite nonempty 3D bounds required');
    if (!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite)||!Number.isFinite(scene.spawn.yaw)) throw new Error('Finite spawn position and yaw required');
    if (!scene.assets?.mesh && !scene.assets?.splat) throw new Error('Reconstructed bundle needs geometry; placeholders cannot pass');
    if (scene.assets.mesh && !/\.glb$/i.test(scene.assets.mesh)) throw new Error('Use a self-contained .glb mesh');
    if (scene.assets.splat && !/\.(ksplat|splat|ply)$/i.test(scene.assets.splat)) throw new Error('Unsupported splat format; export ksplat, splat or ply');
    const q=scene.transform?.quaternion;
    if (q && (!Array.isArray(q)||q.length!==4||!q.every(Number.isFinite)||Math.abs(Math.hypot(...q)-1)>0.001)) throw new Error('transform.quaternion must be normalized');
    // The current renderer applies this quaternion only to splats. Meshes must be baked Y-up.
    if (scene.assets.mesh && q && Math.hypot(q[0],q[1],q[2])>1e-6) throw new Error('Mesh geometry must already be Y-up; bake rotation into the GLB');
    if (scene.calibration?.status==='calibrated') assertMetricScene(scene);
    else if (scene.units!=='arbitrary' || scene.metricScale!==null || scene.calibration?.status!=='uncalibrated') throw new Error('Uncalibrated bundles require units:arbitrary, metricScale:null, calibration.status:uncalibrated');
  } catch(e) { errors.push(e.message); }
  if (catalogue) {
    try {
      assertObjectBinding(sceneId,scene,catalogue);
      objects=normalizeObjectCatalogue(catalogue);
      if (objects.length!==catalogue.objects?.length) throw new Error('Invalid or duplicate objects in catalogue');
      for (const o of objects) if (!objectBounds(o,scene.navigation?.objectBoundsConvention)) warnings.push(`Object ${o.id} has no supported 3D bounds; navigation to it is unavailable`);
    } catch(e) { errors.push(e.message); objects=[]; }
  } else warnings.push('No object catalogue; object search/navigation awaits detections or manual annotations');
  try {
    const preview=isPlatformPreview(sceneId,scene);
    if (preview) warnings.push('Unreviewed auditorium preview in scene units only');
    else assertMetricScene(scene);
    if (!map) throw new Error('Reviewed navigation map not supplied');
    if (preview) assertPreviewBinding(sceneId,scene,map);
    else assertMapBinding(sceneId,scene,map);
    engine=new NavigationEngine(map,{allowSceneUnits:preview,allowPlatformPreview:preview,extraObstacles:objectObstacles(objects,map,scene.navigation?.objectBoundsConvention)});
    if (!engine.canOccupy(scene.spawn.position)) throw new Error('Spawn lacks clearance, including object footprints');
    for (const object of objects) {
      const bounds=objectBounds(object,scene.navigation?.objectBoundsConvention);
      const result=bounds ? engine.findRoute({start:scene.spawn.position,object:bounds,maxApproachDistance:scene.navigation?.maxApproachDistance}) : {status:'unavailable',reason:'missing-object-bounds'};
      routes.push({id:object.id,status:result.status,reason:result.reason??null,distance:result.distance??null});
      if (result.status!=='ok') warnings.push(`Object ${object.id}: ${result.reason??result.status}`);
    }
  } catch(e) { navigationErrors.push(e.message); }
  return {sceneId,sceneVersion:scene.sceneVersion??scene.version??null,units:scene.units,
    viewReady:errors.length===0,navigationReady:errors.length===0&&navigationErrors.length===0,
    objectCount:objects.length,objectRoutes:routes,errors,navigationErrors,warnings};
}
