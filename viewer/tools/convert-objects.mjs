import path from 'node:path';
import {cli,onlyArgs,jsonRead,jsonWrite,convertObjects,exists} from './bundle-io.mjs';
await cli(async args=>{
  onlyArgs(args,['input','scene','scene-id','output']);
  if(args.help||!args.input||!args.scene||!args.output){console.log('node tools/convert-objects.mjs --input OBJECTS_JSON --scene SCENE_JSON --scene-id ID --output NEW_JSON');console.log('Input wrapper must declare schema:nammaspace/objects@1, sceneId, sceneVersion, units, coordinateSpace:scene-root, objects:[...]');return;}
  if(await exists(args.output))throw new Error('Output exists; choose a new filename');
  const scene=await jsonRead(args.scene), id=args['scene-id']??scene.id;
  const result=convertObjects(await jsonRead(args.input),id,scene);
  await jsonWrite(path.resolve(args.output),result);console.log(`Converted ${result.objects.length} objects to ${path.resolve(args.output)}. No coordinate scaling was applied.`);
});
