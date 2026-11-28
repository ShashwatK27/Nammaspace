import {readFile,writeFile,mkdir,realpath,stat,access,rename,rm,copyFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {isSafeCataloguePath,normalizeObjectCatalogue} from '../src/data/sceneObjects.js';
import {assertObjectBinding} from '../src/bundle/sceneContract.js';
import {validateBundleData} from '../src/bundle/validateBundle.js';
export const viewerRoot=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const jsonRead=async file=>JSON.parse(await readFile(file,'utf8'));
export async function jsonWrite(file,data){await mkdir(path.dirname(file),{recursive:true});await writeFile(file,JSON.stringify(data,null,2)+'\n');}
export const digest=data=>createHash('sha256').update(data).digest('hex');
export async function exists(file){try{await access(file);return true;}catch{return false;}}
export function sceneKey(id){if(typeof id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id))throw new Error('scene-id must contain letters, digits, _ or - (max 80)');return id;}
export async function safeFile(folder,relative){
  if(!isSafeCataloguePath(relative))throw new Error(`Unsafe asset path: ${relative}`);
  const root=await realpath(folder), file=await realpath(path.join(root,relative));
  if(!file.startsWith(root+path.sep)||!(await stat(file)).isFile())throw new Error(`Asset escapes bundle or is not a file: ${relative}`);
  return file;
}
export async function readBundle(folder,{sceneId=path.basename(path.resolve(folder)),sceneOverride=null}={}){
  sceneKey(sceneId); const scene=sceneOverride??await jsonRead(path.join(folder,'scene.json'));
  const assets=scene.assets??{}, files={}, errors=[];
  for(const [key,relative] of Object.entries(assets)){
    if(relative==null||relative==='')continue;
    if(!['mesh','splat','navmap','objects','cameras'].includes(key)){errors.push(`Unsupported assets.${key}; keep metadata outside assets`);continue;}
    try{const file=await safeFile(folder,relative), bytes=await readFile(file);if(!bytes.length)throw new Error('empty file');
      files[relative]={file,sha256:digest(bytes),bytes:bytes.length};
      if(key==='mesh'&&(bytes.length<20||bytes.readUInt32LE(0)!==0x46546c67||bytes.readUInt32LE(4)!==2||bytes.readUInt32LE(8)!==bytes.length))throw new Error('Invalid GLB header/length');
    }catch(e){errors.push(`${key}: ${e.message}`);}
  }
  const load=async key=>assets[key]&&files[assets[key]] ? jsonRead(files[assets[key]].file) : null;
  let map=null,catalogue=null;
  try{map=await load('navmap');}catch(e){errors.push(`navmap JSON: ${e.message}`);}
  try{catalogue=await load('objects');}catch(e){errors.push(`objects JSON: ${e.message}`);}
  const report=validateBundleData({sceneId,scene,map,catalogue});
  if(assets.cameras&&files[assets.cameras])try{
    const cameras=await load('cameras');
    if(cameras.sceneId!==sceneId||cameras.sceneVersion!==scene.sceneVersion||cameras.units!==scene.units||JSON.stringify(cameras.calibration)!==JSON.stringify(scene.calibration))throw new Error('Camera poses metadata must match scene ID/version/units/calibration');
    if(!Array.isArray(cameras.cameras)||!cameras.cameras.length)throw new Error('Camera catalogue must contain cameras:[...]');
  }catch(e){errors.push(`cameras: ${e.message}`);}
  if(await exists(path.join(folder,'bundle-manifest.json')))try{
    const manifest=await jsonRead(path.join(folder,'bundle-manifest.json'));
    if(manifest.sceneId!==sceneId||manifest.sceneVersion!==scene.sceneVersion)throw new Error('Manifest scene version mismatch');
    const current={'scene.json':{sha256:digest(Buffer.from(JSON.stringify(scene)))},...files};
    for(const [relative,record] of Object.entries(manifest.files??{})) if(current[relative]?.sha256!==record.sha256)throw new Error(`Manifest hash mismatch: ${relative}; re-ingest an updated export`);
  }catch(e){errors.push(e.message);}
  report.errors.push(...errors);report.viewReady=report.viewReady&&!errors.length;report.navigationReady=report.navigationReady&&!errors.length;
  return {folder,sceneId,scene,map,catalogue,files,report};
}
export function enforce(bundle,{navigation=false,objects=false}={}){
  const r=bundle.report;
  if(!r.viewReady)throw new Error(r.errors.join('; '));
  if(navigation&&!r.navigationReady)throw new Error(r.navigationErrors.join('; '));
  if(objects&&(!r.navigationReady||!r.objectCount||r.objectRoutes.some(o=>o.status!=='ok')))throw new Error('Every supplied object needs bounds and a reachable approach from spawn');
}
export async function manifestFor(folder,sceneId){
  const bundle=await readBundle(folder,{sceneId});
  const files={'scene.json':{sha256:digest(Buffer.from(JSON.stringify(bundle.scene)))}};
  for(const [relative,{sha256,bytes}]of Object.entries(bundle.files))files[relative]={sha256,bytes};
  return {schema:'nammaspace/bundle-manifest@1',sceneId,sceneVersion:bundle.scene.sceneVersion,createdAt:new Date().toISOString(),files};
}
export function parseArgs(argv){
  const args={};for(let i=0;i<argv.length;i++){
    const name=argv[i];if(!name.startsWith('--'))throw new Error(`Unexpected argument: ${name}; use --help`);
    const key=name.slice(2);if(Object.hasOwn(args,key))throw new Error(`Duplicate option: ${name}`);
    if(['help','replace','require-navigation','require-objects','run'].includes(key))args[key]=true;
    else{if(!argv[i+1]||argv[i+1].startsWith('--'))throw new Error(`Missing value for ${name}`);args[key]=argv[++i];}
  }return args;
}
export function onlyArgs(args,allowed){for(const k of Object.keys(args))if(!allowed.includes(k)&&k!=='help')throw new Error(`Unknown option --${k}`);}
export async function cli(fn){try{await fn(parseArgs(process.argv.slice(2)));}catch(e){console.error(`NammaSpace: ${e.message}`);process.exitCode=1;}}
export async function stageBundle(source,target,{sceneId,scene,replace=false}={}){
  const parent=path.dirname(target);await mkdir(parent,{recursive:true});
  if(await exists(target)&&!replace)throw new Error('Target exists; use --replace to keep a backup and install this export');
  const staging=path.join(parent,`.nammaspace-stage-${randomUUID()}`);await mkdir(staging);
  let backup=null;
  try{
    for(const relative of new Set(Object.values(scene.assets??{}).filter(Boolean))){const from=await safeFile(source,relative);const to=path.join(staging,relative);await mkdir(path.dirname(to),{recursive:true});await copyFile(from,to);}
    await jsonWrite(path.join(staging,'scene.json'),scene);
    const bundle=await readBundle(staging,{sceneId});enforce(bundle);
    await jsonWrite(path.join(staging,'bundle-manifest.json'),await manifestFor(staging,sceneId));
    if(await exists(target)){backup=target+`.backup-${Date.now()}-${randomUUID().slice(0,8)}`;await rename(target,backup);}
    try{await rename(staging,target);}catch(e){if(backup)await rename(backup,target);throw e;}
    return {target,backup,report:bundle.report};
  }finally{await rm(staging,{recursive:true,force:true});}
}
export function convertObjects(payload,sceneId,scene){
  assertObjectBinding(sceneId,scene,payload);
  const objects=normalizeObjectCatalogue(payload);
  if(!objects.length||objects.length!==payload.objects?.length)throw new Error('All objects need unique IDs, names and finite positions or valid AABBs; no entries are silently dropped');
  return {...payload,objects};
}
