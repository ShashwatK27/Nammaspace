import path from 'node:path';
import {spawn} from 'node:child_process';
import {cli,onlyArgs,sceneKey,viewerRoot,exists} from './bundle-io.mjs';
function run(command,args,cwd){return new Promise((resolve,reject)=>{
  const child=spawn(command,args,{cwd,stdio:'inherit',shell:false});child.on('error',reject);child.on('exit',(code,signal)=>code===0?resolve():reject(new Error(`Process failed: exit ${code}, signal ${signal??'none'}`)));
});}
await cli(async args=>{
  onlyArgs(args,['video','scene-id','backend-root','python','config','run','replace']);
  if(args.help||!args.video||!args['scene-id']||!args['backend-root']){
    console.log('node tools/process-video.mjs --video VIDEO_PATH --scene-id ID --backend-root RECONSTRUCTION_REPO [--python python] [--config PIPELINE_JSON] [--run] [--replace]');
    console.log('Default: print the command only. --run invokes the existing reconstruction backend, then validates/imports its output. Does not estimate metric scale or manufacture objects/maps.');return;
  }
  const id=sceneKey(args['scene-id']), backend=path.resolve(args['backend-root']), video=path.resolve(args.video), script=path.join(backend,'scripts/reconstruct.py');
  if(!await exists(video))throw new Error(`Video not found: ${video}`);
  if(!await exists(script))throw new Error(`Reconstruction entry point not found: ${script}`);
  const command=args.python??'python', params=[script,'--video',video,'--scene-id',id,'--run'];
  if(args.config)params.push('--config',path.resolve(args.config));
  console.log(JSON.stringify({mode:args.run?'execute':'plan-only',command,args:params,cwd:backend,expectedOutput:path.join(backend,'output/scenes',id)},null,2));
  if(!args.run)return;
  if(await exists(path.join(backend,'output/scenes',id)))throw new Error('Backend output already exists. Use a NEW scene-id so an old export cannot be mistaken for this video');
  if(await exists(path.join(viewerRoot,'public/scenes',id))&&!args.replace)throw new Error('Viewer scene already exists. Use a NEW scene-id or explicitly request --replace');
  await run(command,params,backend);
  const ingest=[path.join(viewerRoot,'tools/ingest-scene.mjs'),'--source',path.join(backend,'output/scenes',id),'--scene-id',id];
  if(args.replace)ingest.push('--replace');
  await run(process.execPath,ingest,viewerRoot);
});
