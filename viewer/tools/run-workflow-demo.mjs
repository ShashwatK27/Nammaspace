import path from 'node:path';
import {makeWorkflowFixture} from './workflow-fixture.mjs';
import {viewerRoot,readBundle,enforce,stageBundle,jsonWrite} from './bundle-io.mjs';
import {NavigationEngine} from '../src/navigation/navigationCore.js';
import {objectObstacles} from '../src/data/objectGeometry.js';
const source=path.join(viewerRoot,'tools/generated/workflow-demo/source');
try{
  const fixture=await makeWorkflowFixture(source), bundle=await readBundle(source,{sceneId:'workflow-demo'});
  enforce(bundle,{navigation:true,objects:true});
  const engine=new NavigationEngine(fixture.map,{extraObstacles:objectObstacles(fixture.catalogue.objects,fixture.map)});
  const route=engine.findRoute({start:fixture.scene.spawn.position,object:fixture.catalogue.objects[0]});
  if(route.status!=='ok'||engine.canMove([3.125,1.6,1.125],[5.125,1.6,1.125]))throw new Error('Route/collision workflow check failed');
  for(let i=1;i<route.waypoints.length;i++)if(!engine.canMove(route.waypoints[i-1],route.waypoints[i]))throw new Error('Route contains an invalid swept movement');
  const result=await stageBundle(source,path.join(viewerRoot,'public/scenes/workflow-demo'),{sceneId:'workflow-demo',scene:fixture.scene,replace:true});
  const report={...bundle.report,synthetic:true,wallCrossingAllowed:false,route,installed:result.target,backup:result.backup};
  await jsonWrite(path.join(viewerRoot,'tools/generated/workflow-results.json'),report);
  console.log(JSON.stringify({...report,url:'http://localhost:5173/?scene=workflow-demo&debug=1'},null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
