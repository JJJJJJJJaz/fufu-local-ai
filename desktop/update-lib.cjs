'use strict';
/** v0.12.10 更新信任根：只认内嵌公钥验证过的正式稳定清单；下载后强制校验大小与 SHA-256。 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

// 与仓库外 fufu-update-ed25519-private.pem 对应的 SPKI DER 公钥；私钥绝不进入仓库或安装包。
const UPDATE_PUBLIC_KEY_SPKI = 'MCowBQYDK2VwAyEAdr1JpFQPzQHjk535OUYVgnfOHE+4HmlZOFIbnUH3KKA=';
const DEFAULT_FEED = 'https://github.com/JJJJJJJJaz/fufu-local-ai/releases/latest/download/';
function compareVersions(a, b) { const x=String(a).replace(/^v/,'').split('.').map(Number), y=String(b).replace(/^v/,'').split('.').map(Number); for(let i=0;i<3;i++){const n=x[i]||0,m=y[i]||0;if(n!==m)return n>m?1:-1;}return 0; }
function verifyManifest(raw, signatureText, publicKeySpki = UPDATE_PUBLIC_KEY_SPKI) {
  const rawBytes = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8');
  const sigText = String(signatureText || '').trim(); let signature;
  try { signature = Buffer.from(sigText, 'base64'); } catch { throw Object.assign(new Error('更新清单签名不是有效 Base64'), { code: 'update_signature_invalid' }); }
  if (signature.length !== 64) throw Object.assign(new Error('更新清单签名长度无效'), { code: 'update_signature_invalid' });
  let valid = false; try { valid = crypto.verify(null, rawBytes, crypto.createPublicKey({ key: Buffer.from(publicKeySpki, 'base64'), format: 'der', type: 'spki' }), signature); } catch { valid = false; }
  if (!valid) throw Object.assign(new Error('更新清单签名无效，已拒绝此更新'), { code: 'update_signature_invalid' });
  let manifest; try { manifest = JSON.parse(rawBytes.toString('utf8')); } catch { throw Object.assign(new Error('更新清单不是有效 JSON'), { code: 'update_manifest_invalid' }); }
  if (manifest.schema !== 1) throw Object.assign(new Error('不支持的更新清单版本'), { code: 'update_manifest_invalid' });
  if (manifest.channel !== 'stable') throw Object.assign(new Error('只接受正式 stable 渠道更新'), { code: 'update_channel_invalid' });
  if (!/^\d+\.\d+\.\d+$/.test(String(manifest.version || ''))) throw Object.assign(new Error('更新版本号无效'), { code: 'update_manifest_invalid' });
  const installer = manifest.installer || {};
  let url; try { url = new URL(installer.url); } catch { throw Object.assign(new Error('更新安装包地址无效'), { code: 'update_manifest_invalid' }); }
  if (url.protocol !== 'https:') throw Object.assign(new Error('更新安装包必须使用 HTTPS'), { code: 'update_manifest_invalid' });
  if (!/^[a-f0-9]{64}$/.test(String(installer.sha256 || ''))) throw Object.assign(new Error('更新安装包缺少有效 SHA-256'), { code: 'update_manifest_invalid' });
  if (!Number.isSafeInteger(installer.size) || installer.size < 1024 || installer.size > 400 * 1024 * 1024) throw Object.assign(new Error('更新安装包大小不在允许范围'), { code: 'update_manifest_invalid' });
  return manifest;
}
function feedBase(env=process.env){ return String(env.FUFU_UPDATE_FEED_URL || DEFAULT_FEED).replace(/\/+$/, '') + '/'; }
async function fetchSignedManifest({ env=process.env } = {}) {
  const base=feedBase(env); let lastErr;
  for(let attempt=1;attempt<=2;attempt++){ try{
    const [mres,sres]=await Promise.all([fetch(base+'latest-win.json',{redirect:'follow',signal:AbortSignal.timeout(12000),headers:{'Cache-Control':'no-cache'}}),fetch(base+'latest-win.json.sig',{redirect:'follow',signal:AbortSignal.timeout(12000),headers:{'Cache-Control':'no-cache'}})]); if(!mres.ok||!sres.ok) throw new Error('更新服务返回 HTTP '+mres.status+'/'+sres.status);
    const raw=Buffer.from(await mres.arrayBuffer()); if(raw.length>200000) throw new Error('更新清单过大'); return verifyManifest(raw,await sres.text());
  }catch(err){lastErr=err;if(err.code==='update_signature_invalid')break;if(attempt<2)await new Promise(r=>setTimeout(r,900));}}
  throw lastErr;
}
async function checkForUpdate(currentVersion,{env=process.env,feed}={}){
  let manifest; try{manifest=await (feed||(()=>fetchSignedManifest({env})))();}catch(err){throw Object.assign(err,{code:err.code||'update_check_failed'});}
  if(compareVersions(manifest.version,currentVersion)<=0)return null;
  if(manifest.minimumVersion && compareVersions(currentVersion,manifest.minimumVersion)<0)throw Object.assign(new Error(`当前版本过旧，请先手动安装 ${manifest.minimumVersion} 或更新版本`),{code:'update_manual_intermediate_required'});
  return manifest;
}
async function downloadVerifiedInstaller(manifest,{dir,onProgress}={}){
  const sha=String(manifest.installer.sha256).toLowerCase(), expected=manifest.installer.size; const targetDir=dir||path.join(os.tmpdir(),'fufu-updater-download');fs.mkdirSync(targetDir,{recursive:true});const file=path.join(targetDir,`Fufu-Setup-${manifest.version}.exe`);const temp=file+'.part';try{fs.rmSync(temp,{force:true});const res=await fetch(manifest.installer.url,{redirect:'follow',signal:AbortSignal.timeout(10*60000)});if(!res.ok||!res.body)throw new Error('下载安装包失败（HTTP '+res.status+'）');const len=Number(res.headers.get('content-length')||0);if(len&&len!==expected)throw new Error('下载大小与签名清单不一致');const hash=crypto.createHash('sha256');let got=0;const meter=new Transform({transform(chunk,enc,cb){got+=chunk.length;if(got>expected)return cb(new Error('下载内容超过签名清单大小'));hash.update(chunk);if(onProgress)onProgress({got,total:expected});cb(null,chunk);}});await pipeline(Readable.fromWeb(res.body),meter,fs.createWriteStream(temp,{mode:0o600}));const digest=hash.digest('hex');if(got!==expected||digest!==sha){fs.rmSync(temp,{force:true});throw Object.assign(new Error(`安装包校验失败：期望 ${sha.slice(0,12)}… 实际 ${digest.slice(0,12)}…`),{code:'update_hash_invalid'});}fs.rmSync(file,{force:true});fs.renameSync(temp,file);return{file,sha256:digest,bytes:got};}catch(err){try{fs.rmSync(temp,{force:true});}catch{}throw err;}
}
module.exports={UPDATE_PUBLIC_KEY_SPKI,DEFAULT_FEED,compareVersions,verifyManifest,fetchSignedManifest,checkForUpdate,downloadVerifiedInstaller,feedBase};
