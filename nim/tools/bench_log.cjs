const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {execFileSync: run} = require('node:child_process');
const root = path.resolve(__dirname, '../..');
process.chdir(root);
const ref = 'f1324bb43b022a981abc9c79b5762391aeef6746';
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'guia-bench-'));
const input = path.join(dir,'Client.txt');
const exe = path.join(dir,'parser.exe');
try {
  for (const file of ['host-files/log-watcher.cjs','trade/whisper-parse.cjs']) {
    const dest = path.join(dir,file);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,run('git',['show',ref+':main/src/'+file]));
  }
  fs.writeFileSync(path.join(dir,'parser.cjs'),`
    const {parseLine} = require('./host-files/log-watcher.cjs');
    const c = {area:0,level:0,death:0,none:0};
    for(const line of require('node:fs').readFileSync(process.argv[2],'utf8').trimEnd().split('\\n'))
      c[parseLine(line)?.type || 'none']++;
    console.log(Object.values(c).join(','));
  `);
  const sample = ['Generating level 2 area "C_G1_2" with seed 123456',
    ': Hero (Monk) chegou ao nível 14', ': Hero morreu.', 'Background noise'];
  fs.writeFileSync(input,sample.map(s=>'2026/12/14 01:40:36 160 [INFO Client 1] '+s+'\n').join('').repeat(50000));
  run('nim',['c','-d:release','--hints:off','--nimcache:'+path.join(dir,'cache'),'--out:'+exe,'nim/tools/bench_log.nim']);
  if(process.argv.includes('--resources')) {
    const psExe = fs.existsSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe') ? 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' : 'powershell.exe';
    const data = run(psExe,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'log_resources.ps1'),dir,process.execPath],{encoding:'utf8'});
    console.log(ref,process.version,run('nim',['--version']).toString().split('\n')[0]);
    console.log(data);
    return;
  }
  const results = {node:[],nim:[]};
  for(let i=0;i<8;i++) for(const key of i%2?['nim','node']:['node','nim']){
    const start = performance.now();
    const out = key==='nim'?run(exe,[input]):run(process.execPath,[path.join(dir,'parser.cjs'),input]);
    const ms = performance.now()-start;
    if(out.toString().trim()!=='50000,50000,50000,50000') throw Error(key+' '+out);
    if(i) results[key].push(+ms.toFixed(2));
  }
  console.log(ref,process.version,run('nim',['--version']).toString().split('\n')[0]);
  console.log('200000 lines, counts OK, elapsed ms including launch and I/O',results);
  for(const k in results) console.log(k,'median ms',results[k].sort((a,b)=>a-b)[3]);
} finally {
  fs.rmSync(dir,{recursive:true,force:true});
}
