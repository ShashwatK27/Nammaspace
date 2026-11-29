import {cli,onlyArgs,readBundle,enforce} from './bundle-io.mjs';
await cli(async args=>{
  onlyArgs(args,['scene','scene-id','require-navigation','require-objects']);
  if(args.help||!args.scene){console.log('node tools/validate-scene.mjs --scene PATH [--scene-id ID] [--require-navigation] [--require-objects]');return;}
  const bundle=await readBundle(args.scene,{sceneId:args['scene-id']});
  console.log(JSON.stringify(bundle.report,null,2));
  enforce(bundle,{navigation:args['require-navigation'],objects:args['require-objects']});
});
