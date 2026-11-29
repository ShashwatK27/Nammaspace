import path from 'node:path';
import {cli,onlyArgs,jsonRead,readBundle,enforce,stageBundle,viewerRoot,digest,safeFile,exists,sceneKey} from './bundle-io.mjs';
import {readFile} from 'node:fs/promises';
await cli(async args=>{
  onlyArgs(args,['source','scene-id','target-root','replace','require-navigation','require-objects']);
  if(args.help||!args.source||!args['scene-id']){console.log('node tools/ingest-scene.mjs --source BUNDLE_FOLDER --scene-id ID [--replace] [--require-navigation] [--require-objects] [--target-root PATH]');return;}
  const id=sceneKey(args['scene-id']), source=path.resolve(args.source), original=await jsonRead(path.join(source,'scene.json'));
  const scene=structuredClone(original);scene.id=id;
  // Legacy exporters never established calibration. Preserve raw coordinates and say so explicitly.
  if(scene.calibration?.status!=='calibrated'){
    scene.units='arbitrary';scene.metricScale=null;
    scene.calibration={...scene.calibration,status:'uncalibrated',method:null,scaleFactorApplied:null,reference:null,date:null};
  }
  scene.schema='nammaspace/scene@3';
  let geometry='';for(const k of ['mesh','splat'])if(scene.assets?.[k])geometry+=digest(await readFile(await safeFile(source,scene.assets[k])));
  if(!scene.sceneVersion)scene.sceneVersion='import-'+digest(JSON.stringify({geometry,transform:scene.transform,bounds:scene.bounds,calibration:scene.calibration})).slice(0,20);
  const bundle=await readBundle(source,{sceneId:id,sceneOverride:scene});
  enforce(bundle,{navigation:args['require-navigation'],objects:args['require-objects']});
  const target=path.join(path.resolve(args['target-root']??path.join(viewerRoot,'public/scenes')),id);
  if(await exists(target)){
    const old=await jsonRead(path.join(target,'scene.json'));
    if(old.sceneVersion===scene.sceneVersion){
      const previous=await readBundle(target,{sceneId:id});enforce(previous);
      for(const k of ['mesh','splat'])if(old.assets?.[k]!==scene.assets?.[k] || previous.files[old.assets?.[k]]?.sha256!==bundle.files[scene.assets?.[k]]?.sha256)throw new Error('Changed geometry must use a NEW sceneVersion before replacement');
    }
  }
  const result=await stageBundle(source,target,{sceneId:id,scene,replace:args.replace});
  console.log(JSON.stringify({...result,url:`http://localhost:5173/?scene=${id}&review=1`},null,2));
});
