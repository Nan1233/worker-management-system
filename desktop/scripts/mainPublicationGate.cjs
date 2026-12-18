'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { resolvePublication } = require('./publicationConfig.cjs');
function validateMain(env, version, requireToken = true) {
  if (env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REPOSITORY?.toLowerCase() !== 'nan1233/worker-management-system') throw new Error('Invalid MAIN source');
  const config = resolvePublication('production', env, 'latest');
  if (requireToken && !env.GH_TOKEN?.trim()) throw new Error('Missing MAIN credential');
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw new Error('Invalid stable version');
  if (!/^[A-Fa-f0-9]{40}$/.test(env.KTC_MAIN_SIGNER_THUMBPRINT || '')) throw new Error('Missing MAIN signer pin');
  return config.publish[0];
}
// With --publish never, electron-builder may omit latest.yml. Generate only
// from the exact MAIN Setup bytes, never from a TEST or stale manifest.
function ensureMainManifest(directory, version, feed) {
  const installer='KTC-Production-Control-Setup.exe';
  const manifest=path.join(directory,'latest.yml');
  if (!fs.existsSync(manifest)) {
    const file=path.join(directory,installer);
    const stat=fs.statSync(file);
    if(!stat.isFile()||stat.size<=0) throw new Error('Missing MAIN installer');
    const hash=createHash('sha512').update(fs.readFileSync(file)).digest('base64');
    fs.writeFileSync(manifest,[
      'version: '+version,'files:','  - url: '+installer,'    sha512: '+hash,
      '    size: '+stat.size,'path: '+installer,'sha512: '+hash,
      "releaseDate: '"+new Date().toISOString()+"'",''
    ].join('\n'),{flag:'wx'});
  }
  verifyAssets(directory,version,feed);
}
function verifyAssets(directory, version, feed) {
  const installer = 'KTC-Production-Control-Setup.exe';
  const read = name => { const data = fs.readFileSync(path.join(directory,name)); if (!data.length) throw new Error('Empty asset'); return data; };
  const bytes = read(installer);
  read(installer + '.blockmap');
  read('KTC-Production-Control.exe');
  const manifest = read('latest.yml').toString('utf8');
  const hash = createHash('sha512').update(bytes).digest('base64');
  const fields = (text, key) => text.split(/\r?\n/).map(line => line.trim().replace(/^- /,'')).filter(line => line.startsWith(key+':')).map(line => line.slice(key.length+1).trim().replace(/^['"]|['"]$/g,''));
  const exact = (text,key,expected,count=1) => { const values=fields(text,key); if(values.length!==count || values.some(v=>v!==expected)) throw new Error('Invalid MAIN metadata: '+key); };
  exact(manifest,'version',version);
  exact(manifest,'url',installer);
  exact(manifest,'path',installer);
  exact(manifest,'sha512',hash,2);
  exact(manifest,'size',String(bytes.length));
  const embedded=read('win-unpacked/resources/app-update.yml').toString('utf8');
  for(const key of ['provider','owner','repo','channel']) exact(embedded,key,feed[key]);
}
if(require.main===module) {
  try {
    const assets=process.argv.includes('--verify-assets');
    const version=require('../package.json').version;
    const feed=validateMain(process.env,version,!assets);
    if(assets) ensureMainManifest(path.resolve(__dirname,'../release'),version,feed);
  } catch(error) { console.error(error.message); process.exitCode=1; }
}
module.exports={validateMain,verifyAssets,ensureMainManifest};
