import path from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {cli,onlyArgs,jsonRead,jsonWrite,readBundle,enforce,stageBundle,sceneKey,safeFile} from './bundle-io.mjs';
import {copyFile,mkdir} from 'node:fs/promises';
import {assertMapBinding} from '../src/bundle/sceneContract.js';
import {draftSource} from '../src/review/draftMapModel.js';
await cli(async args=>{
  onlyArgs(args,['scene','review']);
  if(args.help||!args.scene||!args.review){console.log('node tools/apply-review.mjs --scene BUNDLE_FOLDER --review DOWNLOADED_REVIEW_JSON');return;}
  const target=path.resolve(args.scene), current=await jsonRead(path.join(target,'scene.json')), result=await jsonRead(args.review);
  const id=sceneKey(current.id);
  if(result.schema!=='nammaspace/navigation-review@1'||result.sceneId!==id)throw new Error('Invalid navigation review export');
  assertMapBinding(id,result.scene,result.map);
  if(draftSource(id,current).configurationKey!==result.map.source.configurationKey)throw new Error('Review belongs to an older/different geometry export');
  // Only permit the reviewed navigation settings to change. Never replace geometry/calibration via a review file.
  const scene=structuredClone(current);scene.assets={...scene.assets,navmap:'navmap.json'};
  scene.player={...scene.player,radius:result.map.playerRadius,heightAboveFloor:result.scene.player.heightAboveFloor,eyeHeight:result.map.floorY+result.scene.player.heightAboveFloor,flyVertical:false};
  scene.spawn.position[1]=scene.player.eyeHeight;
  assertMapBinding(id,scene,result.map);
  const temp=await mkdtemp(path.join(tmpdir(),'nammaspace-review-'));
  try{
    for(const [key,relative]of Object.entries(scene.assets))if(relative&&key!=='navmap'){
      const dest=path.join(temp,relative);await mkdir(path.dirname(dest),{recursive:true});await copyFile(await safeFile(target,relative),dest);
    }
    await jsonWrite(path.join(temp,'scene.json'),scene);await jsonWrite(path.join(temp,'navmap.json'),result.map);
    enforce(await readBundle(temp,{sceneId:id}),{navigation:true});
    console.log(JSON.stringify(await stageBundle(temp,target,{sceneId:id,scene,replace:true}),null,2));
  }finally{await rm(temp,{recursive:true,force:true});}
});
