'use strict';
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawn}=require('node:child_process');
const DB=require('./database');

const HOST=process.env.MOTOPECAS_HOST||'0.0.0.0';
const PORT=Number(process.env.MOTOPECAS_PORT||4173);
const PAGE=path.join(__dirname,'index.html');
const BACKUP_DIR=path.join(__dirname,'backups');
let db=DB.openDatabase();
let shuttingDown=false;
if(!Number.isInteger(PORT)||PORT<1||PORT>65535) throw new Error('MOTOPECAS_PORT inválida.');

function json(res,status,data,headers={}) {
  const body=JSON.stringify(data);
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});
  res.end(body);
}
function fail(res,error,status=400) { json(res,status,{ok:false,error:String(error.message||error)}); }
function readBody(req,limit=2*1024*1024) {
  return new Promise((resolve,reject)=>{
    let size=0,chunks=[];
    req.on('data',chunk=>{size+=chunk.length;if(size>limit){reject(new Error('Corpo da requisição excede o limite permitido.'));req.destroy();}else chunks.push(chunk);});
    req.on('end',()=>{try{resolve(chunks.length?JSON.parse(Buffer.concat(chunks).toString('utf8')):{});}catch{reject(new Error('JSON inválido.'));}});
    req.on('error',reject);
  });
}
function csvCell(v) { let s=String(v??''); if(/^\s*[=+@-]/.test(s)) s="'"+s; return /[;"\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s; }
function toCsv(rows,columns) { return '\uFEFF'+[columns.map(x=>csvCell(x[1])).join(';'),...rows.map(r=>columns.map(x=>csvCell(r[x[0]])).join(';'))].join('\r\n'); }
function localAddresses() {
  const out=[];
  for(const list of Object.values(os.networkInterfaces())) for(const item of list||[]) if(item.family==='IPv4'&&!item.internal) out.push('http://'+item.address+':'+PORT);
  return [...new Set(out)];
}
function backupFile() {
  fs.mkdirSync(BACKUP_DIR,{recursive:true});
  const filename='motopeças-'+new Date().toISOString().replace(/[:.]/g,'-')+'.sqlite';
  const target=path.join(BACKUP_DIR,filename);
  db.exec("VACUUM INTO '"+target.replace(/'/g,"''")+"'");
  return target;
}
function validateBackup(file) {
  const test=DB.openDatabase(file);
  try {
    const integrity=test.prepare('PRAGMA integrity_check').all();
    if(integrity.length!==1||integrity[0].integrity_check!=='ok') throw new Error('O arquivo de backup não passou na verificação de integridade.');
    test.prepare('SELECT COUNT(*) AS n FROM products').get();
    test.prepare('SELECT COUNT(*) AS n FROM movements').get();
  } finally { test.close(); }
}
function autoBackupIfDue() {
  fs.mkdirSync(BACKUP_DIR,{recursive:true});
  const marker=path.join(BACKUP_DIR,'.last-daily-backup');
  const today=new Date().toISOString().slice(0,10);
  let last=''; try{last=fs.readFileSync(marker,'utf8').trim()}catch{}
  if(last!==today){backupFile();fs.writeFileSync(marker,today,'utf8');console.log('Backup diário criado.');}
}
async function api(req,res,url) {
  const method=req.method,pathName=url.pathname;
  if(method==='GET'&&pathName==='/api/status') return json(res,200,{ok:true,version:2,storage:'sqlite',database:path.basename(DB.DB_PATH),addresses:localAddresses()});
  if(method==='GET'&&pathName==='/api/dashboard') return json(res,200,{ok:true,data:DB.dashboard(db)});
  if(method==='GET'&&pathName==='/api/products') {
    const data=DB.listProducts(db,{search:url.searchParams.get('q')||'',includeArchived:url.searchParams.get('archived')==='all',archivedOnly:url.searchParams.get('archived')==='only',lowOnly:url.searchParams.get('low')==='1',zeroOnly:url.searchParams.get('zero')==='1'});
    return json(res,200,{ok:true,data});
  }
  if(method==='POST'&&pathName==='/api/products') {const b=await readBody(req);if(Number(b.initialStock)>0)backupFile();return json(res,201,{ok:true,data:DB.createProduct(db,b)});}
  const productMatch=pathName.match(/^\/api\/products\/([^/]+)$/);
  if(productMatch&&method==='PATCH') return json(res,200,{ok:true,data:DB.updateProduct(db,decodeURIComponent(productMatch[1]),await readBody(req))});
  const archiveMatch=pathName.match(/^\/api\/products\/([^/]+)\/archive$/);
  if(archiveMatch&&method==='POST') {const b=await readBody(req);backupFile();return json(res,200,{ok:true,data:DB.archiveProduct(db,decodeURIComponent(archiveMatch[1]),b.archived!==false)});}
  const deleteMatch=pathName.match(/^\/api\/products\/([^/]+)\/permanent$/);
  if(deleteMatch&&method==='DELETE') {backupFile();DB.permanentlyDeleteProduct(db,decodeURIComponent(deleteMatch[1]));return json(res,200,{ok:true});}
  if(method==='GET'&&pathName==='/api/movements') {
    const data=DB.listMovements(db,{productId:url.searchParams.get('productId'),type:url.searchParams.get('type'),from:url.searchParams.get('from'),to:url.searchParams.get('to'),limit:Number(url.searchParams.get('limit')||500)});
    return json(res,200,{ok:true,data});
  }
  if(method==='POST'&&pathName==='/api/movements') {const b=await readBody(req);backupFile();return json(res,201,{ok:true,data:DB.changeStock(db,b)});}
  if(method==='POST'&&pathName==='/api/inventory') {const b=await readBody(req);backupFile();return json(res,200,{ok:true,data:DB.physicalInventory(db,b)});}
  if(method==='POST'&&pathName==='/api/backup') {
    const file=backupFile();return json(res,201,{ok:true,file:path.basename(file),download:'/api/backup/download/'+encodeURIComponent(path.basename(file))});
  }
  if(method==='GET'&&pathName==='/api/backup/download') {
    const file=backupFile();res.writeHead(200,{'Content-Type':'application/vnd.sqlite3','Content-Disposition':'attachment; filename="'+path.basename(file)+'"','Cache-Control':'no-store'});return fs.createReadStream(file).pipe(res);
  }
  const backupDownload=pathName.match(/^\/api\/backup\/download\/([^/]+)$/);
  if(method==='GET'&&backupDownload) {
    const name=path.basename(decodeURIComponent(backupDownload[1]));
    if(!/^motopeças-[\w.-]+\.sqlite$/u.test(name)) return fail(res,new Error('Nome de backup inválido.'),404);
    const file=path.join(BACKUP_DIR,name);if(!fs.existsSync(file)) return fail(res,new Error('Backup não encontrado.'),404);
    res.writeHead(200,{'Content-Type':'application/vnd.sqlite3','Content-Disposition':'attachment; filename="'+name+'"','Cache-Control':'no-store'});return fs.createReadStream(file).pipe(res);
  }
  if(method==='POST'&&pathName==='/api/backup/restore') {
    const body=await readBody(req,36*1024*1024);
    if(typeof body.base64!=='string'||body.base64.length>34*1024*1024) throw new Error('Arquivo de backup inválido ou maior que 25 MB.');
    fs.mkdirSync(BACKUP_DIR,{recursive:true});
    const temp=path.join(BACKUP_DIR,'restore-'+Date.now()+'.sqlite');
    const previous=backupFile(),oldPath=DB.DB_PATH+'.pre-restore';
    try {
      fs.writeFileSync(temp,Buffer.from(body.base64,'base64'),{flag:'wx'});
      validateBackup(temp);
      db.close();
      try {
        if(fs.existsSync(oldPath)) fs.rmSync(oldPath,{force:true});
        fs.renameSync(DB.DB_PATH,oldPath);
        fs.renameSync(temp,DB.DB_PATH);
        db=DB.openDatabase();
      } catch(error) {
        try {
          if(fs.existsSync(oldPath)) {
            if(fs.existsSync(DB.DB_PATH)) fs.rmSync(DB.DB_PATH,{force:true});
            fs.renameSync(oldPath,DB.DB_PATH);
          }
        } catch(rollbackError) { console.error('Falha ao reverter restauração:',rollbackError); }
        db=DB.openDatabase();
        throw error;
      }
      try{fs.rmSync(oldPath,{force:true});}catch(error){console.warn('Backup anterior mantido em',oldPath,error.message);}
      return json(res,200,{ok:true,previousBackup:path.basename(previous)});
    } catch(error) {
      try{if(fs.existsSync(temp))fs.rmSync(temp,{force:true});}catch{}
      throw error;
    }
  }
  if(method==='GET'&&pathName==='/api/export/products.csv') {
    const rows=DB.listProducts(db,{includeArchived:true});
    const csv=toCsv(rows,[['id','ID'],['name','Nome'],['internal_code','Código interno'],['barcode','Código de barras'],['stock','Estoque'],['min_stock','Estoque mínimo'],['sale_price_cents','Preço (centavos)'],['archived','Arquivado'],['created_at','Criado em'],['updated_at','Atualizado em']]);
    res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="produtos.csv"'});return res.end(csv);
  }
  if(method==='GET'&&(pathName==='/api/export/low.csv'||pathName==='/api/export/zero.csv')) {
    const rows=DB.listProducts(db,{lowOnly:pathName.endsWith('/low.csv'),zeroOnly:pathName.endsWith('/zero.csv')});
    const csv=toCsv(rows,[['name','Nome'],['internal_code','Código interno'],['barcode','Código de barras'],['stock','Estoque atual'],['min_stock','Estoque mínimo']]);
    res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="'+(pathName.endsWith('/low.csv')?'estoque-baixo.csv':'estoque-zerado.csv')+'"'});return res.end(csv);
  }
  if(method==='GET'&&pathName==='/api/export/movements.csv') {
    const rows=DB.listMovements(db,{limit:5000});
    const csv=toCsv(rows,[['id','ID'],['product_id','Produto ID'],['product_name','Produto'],['internal_code_snapshot','Código interno'],['barcode_snapshot','Código de barras'],['type','Tipo'],['direction','Direção'],['quantity','Quantidade'],['note','Observação'],['occurred_at','Data/hora']]);
    res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="movimentacoes.csv"'});return res.end(csv);
  }
  if(method==='POST'&&pathName==='/api/migration/localstorage') {
    const payload=await readBody(req,10*1024*1024),products=Array.isArray(payload.products)?payload.products:[],moves=Array.isArray(payload.moves)?payload.moves:[];
    const report={productsImported:0,movementsImported:0,productsSkipped:0,movementsSkipped:0};
    db.exec('BEGIN IMMEDIATE');
    try {
      for(const p of products) {
        try {
          const id=String(p.id||require('node:crypto').randomUUID());
          const existing=db.prepare('SELECT id FROM products WHERE id=?').get(id);if(existing){report.productsSkipped++;continue;}
          const name=String(p.name||p.nome||'').trim();if(!name)throw new Error('Nome vazio');
          const stock=Math.max(0,Math.trunc(Number(p.stock??p.estoque??0)||0));
          db.prepare('INSERT INTO products(id,name,internal_code,barcode,stock,min_stock,sale_price_cents,archived,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
            .run(id,name,p.internal_code||p.internalCode||p.code||null,p.barcode||p.codigoBarras||null,stock,Math.max(0,Math.trunc(Number(p.min_stock??p.min??p.minimum??0)||0)),(p.sale_price_cents??p.salePriceCents??(p.price==null?null:Math.round(Number(p.price)*100))),p.archived?1:0,p.created_at||new Date().toISOString(),p.updated_at||new Date().toISOString());
          report.productsImported++;
        } catch {report.productsSkipped++;}
      }
      for(const m of moves) {
        try {
          const productId=m.productId||m.product_id||null;
          const p=productId?db.prepare('SELECT * FROM products WHERE id=?').get(productId):null;
          const productName=String(m.productName||m.product_name||p?.name||'Produto histórico').trim();
          const type=['entrada','saida','ajuste'].includes(m.type)?m.type:(m.kind==='in'?'entrada':m.kind==='out'?'saida':'ajuste');
          const direction=m.direction==='saida'||type==='saida'?'saida':'entrada';
          const quantity=Math.max(1,Math.trunc(Number(m.qty??m.quantity??1)||1));
          db.prepare('INSERT INTO movements(id,product_id,product_name,internal_code_snapshot,barcode_snapshot,type,direction,quantity,note,occurred_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
            .run(String(m.id||require('node:crypto').randomUUID()),p?.id||null,productName,p?.internal_code||null,p?.barcode||null,type,direction,quantity,String(m.note||m.reason||'Migração do armazenamento anterior'),m.created||m.date||new Date().toISOString(),m.created||new Date().toISOString());
          report.movementsImported++;
        } catch {report.movementsSkipped++;}
      }
      for(const p of db.prepare('SELECT * FROM products').all()) {
        const count=db.prepare('SELECT COUNT(*) AS total FROM movements WHERE product_id=?').get(p.id).total;
        if(count===0&&p.stock>0) {
          const stamp=new Date().toISOString();
          db.prepare('INSERT INTO movements(id,product_id,product_name,internal_code_snapshot,barcode_snapshot,type,direction,quantity,note,occurred_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
            .run(require('node:crypto').randomUUID(),p.id,p.name,p.internal_code,p.barcode,'entrada','entrada',p.stock,'Saldo importado sem histórico anterior',stamp,stamp);
        }
      }
      db.exec('COMMIT');
    } catch(e){db.exec('ROLLBACK');throw e;}
    return json(res,200,{ok:true,data:report});
  }
  return fail(res,new Error('Rota não encontrada.'),404);
}
const server=http.createServer(async(req,res)=>{
  if(shuttingDown){res.writeHead(503,{'Connection':'close'}).end('Servidor encerrando');return;}
  const url=new URL(req.url,'http://localhost:'+PORT);
  if(url.pathname.startsWith('/api/')) {
    if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Methods':'GET,POST,PATCH,DELETE,OPTIONS','Access-Control-Allow-Headers':'Content-Type'}).end();return;}
    try {await api(req,res,url);} catch(error){console.error('[API]',req.method,url.pathname,error);fail(res,error,/não encontrado/i.test(error.message)?404:400);}
    return;
  }
  if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405,{'Allow':'GET, HEAD'}).end();return;}
  const routes={'/':'index.html','/index.html':'index.html','/manifest.webmanifest':'manifest.webmanifest','/sw.js':'sw.js'};
  const filename=routes[url.pathname];if(!filename){res.writeHead(404).end('Não encontrado');return;}
  const file=path.join(__dirname,filename);fs.readFile(file,(err,data)=>{
    if(err){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'}).end('Arquivo não encontrado');return;}
    const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.webmanifest':'application/manifest+json'};
    res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':filename==='index.html'?'no-store':'no-cache','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"});
    if(req.method==='HEAD')res.end();else res.end(data);
  });
});
function shutdown(signal) {
  if(shuttingDown)return;shuttingDown=true;
  console.log('\n'+signal+': encerrando com segurança. Aguarde...');
  server.close(()=>{try{db.close();console.log('Banco SQLite fechado. Dados persistidos.');process.exit(0);}catch(e){console.error('Erro ao fechar banco:',e);process.exit(1);}});
  setTimeout(()=>{console.error('Tempo de encerramento excedido.');process.exit(1);},10000).unref();
}
process.on('SIGINT',()=>shutdown('SIGINT'));
process.on('SIGTERM',()=>shutdown('SIGTERM'));
server.on('error',e=>{console.error('Falha no servidor:',e);process.exitCode=1;});
server.listen(PORT,HOST,()=>{
  try{autoBackupIfDue();}catch(error){console.error('Aviso: backup diário falhou:',error.message);}
  setInterval(()=>{try{autoBackupIfDue();}catch(error){console.error('Backup diário falhou:',error.message);}},3600000).unref();
  console.log('Motopeças Display iniciado.');
  console.log('Banco: '+DB.DB_PATH);
  console.log('Este computador: http://127.0.0.1:'+PORT+'/');
  for(const address of localAddresses())console.log('Acesso pela rede local: '+address+'/');
  console.log('Mantenha esta janela aberta. Ctrl+C encerra com segurança.');
  if(process.platform==='win32'&&process.env.MOTOPECAS_NO_BROWSER!=='1'){
    const opener=spawn('cmd.exe',['/d','/s','/c','start','""','http://127.0.0.1:'+PORT+'/'],{detached:true,stdio:'ignore',windowsHide:true});opener.unref();
  }
});
