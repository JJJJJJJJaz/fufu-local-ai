'use strict';
/** 独立临时更新器：由主程序复制到安装目录之外，等待其退出后安装并验证新版本；失败则恢复旧程序与升级前数据快照。 */
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),{spawn,spawnSync}=require('node:child_process');
const cfg=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));const logFile=cfg.logFile||path.join(os.tmpdir(),'fufu-updater.log');function log(s){try{fs.appendFileSync(logFile,`${new Date().toISOString()} ${s}\n`);}catch{}}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function alive(pid){try{process.kill(pid,0);return true;}catch{return false;}}
function ping(){return new Promise(resolve=>{const req=http.get(cfg.pingUrl,{timeout:1200},res=>{let data='';res.setEncoding('utf8');res.on('data',c=>data+=c);res.on('end',()=>{try{resolve(JSON.parse(data));}catch{resolve(null);}});});req.on('error',()=>resolve(null));req.on('timeout',()=>{req.destroy();resolve(null);});});}
async function waitForVersion(version,ms){const end=Date.now()+ms;while(Date.now()<end){const p=await ping();if(p&&p.version===version)return true;await sleep(500);}return false;}
function killTree(pid){if(!pid)return;try{spawnSync('taskkill.exe',['/PID',String(pid),'/T','/F'],{windowsHide:true,timeout:15000});}catch{}}
function result(status,extra={}){const data={status,version:cfg.version,oldVersion:cfg.oldVersion,updatedAt:new Date().toISOString(),...extra};try{fs.mkdirSync(cfg.dataDir,{recursive:true});fs.writeFileSync(path.join(cfg.dataDir,'update-result.json'),JSON.stringify(data,null,2)+'\n');}catch{}log(JSON.stringify(data));}
function launch(exe){const child=spawn(exe,[],{cwd:path.dirname(exe),detached:true,stdio:'ignore',windowsHide:false});child.unref();return child.pid;}
function snapshotProgram(){fs.cpSync(cfg.installDir,cfg.backupProgram,{recursive:true,force:true,filter:(src)=>path.resolve(src)!==path.resolve(cfg.dataDir)&&!path.resolve(src).startsWith(path.resolve(cfg.dataDir)+path.sep)});}
function snapshotData(){fs.cpSync(cfg.dataDir,cfg.backupData,{recursive:true,force:true,filter:(src)=>{const rel=path.relative(cfg.dataDir,src);return !(rel==='logs'||rel.startsWith('logs'+path.sep)||rel==='mobile-updates'||rel.startsWith('mobile-updates'+path.sep)||rel==='backups'||rel.startsWith('backups'+path.sep));}});}
function restore(){log('rollback: restoring previous program and pre-update data');for(const name of fs.readdirSync(cfg.installDir)){if(path.resolve(cfg.installDir,name)===path.resolve(cfg.dataDir))continue;fs.rmSync(path.join(cfg.installDir,name),{recursive:true,force:true});}fs.cpSync(cfg.backupProgram,cfg.installDir,{recursive:true,force:true});for(const name of fs.readdirSync(cfg.dataDir)){if(['logs','backups','mobile-updates'].includes(name))continue;fs.rmSync(path.join(cfg.dataDir,name),{recursive:true,force:true});}fs.cpSync(cfg.backupData,cfg.dataDir,{recursive:true,force:true});}
let backupReady=false;
async function main(){
 log(`starting update ${cfg.oldVersion} -> ${cfg.version}, parent=${cfg.parentPid}`);if(process.platform!=='win32')throw new Error('desktop updater only supports Windows');
 const waitEnd=Date.now()+45000;while(alive(cfg.parentPid)&&Date.now()<waitEnd)await sleep(300);if(alive(cfg.parentPid))throw new Error('旧程序未在 45 秒内退出，更新取消');await sleep(1200);
 const free=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`(Get-PSDrive -Name ([IO.Path]::GetPathRoot('${cfg.installDir.replace(/'/g,"''")}')).Name).Free`],{encoding:'utf8',windowsHide:true});log('disk free check attempted: '+String(free.stdout||'').trim());
 fs.rmSync(cfg.backupRoot,{recursive:true,force:true});fs.mkdirSync(cfg.backupProgram,{recursive:true});fs.mkdirSync(cfg.backupData,{recursive:true});log('snapshot program');snapshotProgram();log('snapshot data');snapshotData();backupReady=true;
 log('run installer silently');const run=spawnSync(cfg.installerFile,['/S',`/DIR=${cfg.installDir}`,'/NOLAUNCH'],{windowsHide:true,timeout:240000,encoding:'utf8'});log('installer exit '+run.status+' '+(run.error?.message||''));
 if(run.status!==0)throw new Error('更新安装器返回失败（'+run.status+'）');
 if(!fs.existsSync(cfg.exePath))throw new Error('安装后找不到 Fufu.exe');
 const pid=launch(cfg.exePath);log('new app pid '+pid);if(!(await waitForVersion(cfg.version,90000))){log('new version health timeout');killTree(pid);throw new Error('新版本未通过健康检查');}
 log('update healthy');result('success',{message:`已更新到 v${cfg.version}`});try{fs.rmSync(cfg.backupRoot,{recursive:true,force:true});}catch{}
}
main().catch(async(err)=>{log('UPDATE FAILED '+(err?.stack||err));let restored=false;if(backupReady){try{restore();log('restored files');const pid=launch(cfg.exePath);log('old app pid '+pid);restored=await waitForVersion(cfg.oldVersion,90000);log('old health '+restored);}catch(e){log('ROLLBACK ERROR '+(e?.stack||e));}}result('failed',{message:`更新失败，${restored?'已恢复旧版本':backupReady?'自动恢复也失败，请手动运行原安装器/使用升级前备份':'升级前备份未完成，未改动程序与数据'}`,detail:String(err?.message||err),rolledBack:restored});process.exit(1);});
