import { createRequire } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { strict as assert } from 'node:assert';
import { pathToFileURL } from 'node:url';

const [deps, repo, output] = process.argv.slice(2);
const { verifyMap } = await import(pathToFileURL(resolve(repo,'scripts/r1/map-range-proof.mjs')));
const { verifyValidators } = await import(pathToFileURL(resolve(repo,'scripts/r1/map-validator-proof.mjs')));
const require = createRequire(resolve(deps, 'package.json'));
const { Miniflare } = require('miniflare');
const root = resolve(output);
const files = 'public/maps/volta-redonda';
const map = 'volta-redonda.pmtiles';
const bytes = await readFile(join(repo, files, map));
const manifest = JSON.parse(await readFile(join(repo, files, 'manifest.json'), 'utf8')).output;
const info = JSON.parse(await readFile(join(root,'worker.config.json'),'utf8'));
const bundle = join(root, 'bundle');
const modules = {};
for (const file of await readdir(bundle, {recursive:true,withFileTypes:true})) {
  if(!file.isFile()) continue;
  const absolute = join(file.parentPath,file.name);
  const key=absolute.slice(bundle.length+1).replaceAll('\\','/');
  const type=key.endsWith('.js')?'esm':key.endsWith('.json')?'json':key.endsWith('.css')?'text':null;
  if(!type) throw new Error('Unhandled module: '+key);
  modules[key]={type,contents:await readFile(absolute,'utf8')};
}
const mf = new Miniflare({
  host:'127.0.0.1',port:0,telemetry:{enabled:false},
  workers:[{config:{...info,assets:{...info.assets,directory:join(root,'assets'),hasUserWorker:true},manifest:{mainModule:'index.js',modulesRoot:bundle,modules}}}]
});
try {
  const bucket = await mf.getR2Bucket('PUBLIC_MAP');
  await bucket.put(map, bytes);
  for(const [name, range] of [['headers',new Headers({Range:'bytes=0-126'})],['explicit',{offset:0,length:127}],['suffix',{suffix:128}]]){
    const o=await bucket.get(map,{range});
    console.log(JSON.stringify({name,range:o?.range,size:o?.size,firstBytes:o ? (await o.arrayBuffer()).byteLength : null}));
  }
  const listener = await mf.ready;
  if (listener.hostname !== '127.0.0.1') throw new Error('Expected loopback listener');
  const origin = listener.origin;
  const mapProof=await verifyMap({origin,bytes,expectedSha:manifest.sha256});
  console.log(JSON.stringify({proof:'COMUN_R1_MAP_RANGES',...mapProof}));
  const validators=await verifyValidators({origin,bytes,expectedSha:manifest.sha256});
  console.log(JSON.stringify({proof:'COMUN_R1_MAP_VALIDATORS',...validators}));
  if(mapProof.state!=='PASS'||validators.state!=='PASS') process.exitCode=2;
  for (const [name, path, init] of [
    ['map-range-etag','/maps/volta-redonda/'+map,{headers:{Range:'bytes=0-126'}}],
    ['map-head','/maps/volta-redonda/'+map,{method:'HEAD'}],
    ['map-get','/maps/volta-redonda/'+map,{}],
    ['map-if-range','/maps/volta-redonda/'+map,{headers:{Range:'bytes=0-126','If-Range':'"mismatch"'}}],
    ['root','/',{}], ['public-home','/comun',{}], ['robots','/robots.txt',{}], ['sitemap','/sitemap.xml',{}],
    ['private-account','/comun/conta',{}],
    ['private-attachment-get','/api/comun/relata/evidence/attachments',{}],
    ['private-attachment-post','/api/comun/relata/evidence/attachments',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mimeType:'image/png',sizeBytes:128})}], ['service-worker','/sw.js',{}],
  ]) {
    const r=await fetch(origin+path,{...init,redirect:'manual',signal:AbortSignal.timeout(15000)});
    const h=Object.fromEntries(['cache-control','content-range','content-length','etag','vary','x-robots-tag','content-type','location'].map(n=>[n,r.headers.get(n)]));
    const body= /^(public-home|robots|sitemap)$/.test(name) ? await r.text() : (await r.body?.cancel(),'');
    console.log(JSON.stringify({name,status:r.status,headers:h,canonical:/rel="canonical"/i.test(body),robotsNoindex:/<meta[^>]+name="robots"[^>]*noindex/i.test(body),robotsDisallowAll:/Disallow:\s*\/\s*(\r?\n|$)/i.test(body),xmlSitemap:/<urlset|<sitemapindex/i.test(body),sitemapUrls:(body.match(/<loc>/g)??[]).length}));
    if (name === 'public-home') {
      assert.equal(r.status, 200);
      assert.match(h['cache-control'] ?? '', /no-store/i);
      assert.match(h['x-robots-tag'] ?? '', /noindex/i);
    }
    if (name.startsWith('private-')) {
      assert.match(h['cache-control'] ?? '', /(?:^|,\s*)private(?:,|$)/i);
      assert.match(h['cache-control'] ?? '', /no-store/i);
      assert.equal(r.status, name === 'private-account' ? 307 : 404);
    }
    if (name === 'sitemap') {
      assert.equal(r.status, 200);
      assert.match(body, /<urlset/i);
      assert.doesNotMatch(body, /<loc>/);
    }
  }
  console.log(JSON.stringify({proof:'COMUN_R1_WORKERD_HTTP',passed:true}));
  if (process.argv.includes('--pwa')) {
    const child = spawn(process.execPath, [
      'node_modules/@playwright/test/cli.js','test',
      '-c','playwright.comun-pwa-experience.config.ts','--project','390x844',
      '--grep','conteúdo privado|shell offline|logout limpa',
      '--trace','off','--reporter','line',
    ], {
      cwd:repo,
      env:{...process.env, COMUN_BASE_URL:origin, PLAYWRIGHT_SKIP_WEBSERVER:'1'},
      stdio:'inherit',
    });
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', resolve);
    });
    console.log(JSON.stringify({proof:'COMUN_R1_WORKERD_PWA',passed:code===0}));
    if (code!==0) process.exitCode=2;
  }
} finally {await mf.dispose();}
