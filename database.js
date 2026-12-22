'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'motopecas.sqlite');

function openDatabase(filePath = DB_PATH) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const db = new DatabaseSync(filePath);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA busy_timeout=10000;');
  initializeSchema(db);
  return db;
}
function initializeSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS products(
      id TEXT PRIMARY KEY, name TEXT NOT NULL CHECK(length(trim(name))>0),
      internal_code TEXT, barcode TEXT,
      stock INTEGER NOT NULL DEFAULT 0 CHECK(typeof(stock)='integer' AND stock>=0),
      min_stock INTEGER NOT NULL DEFAULT 0 CHECK(typeof(min_stock)='integer' AND min_stock>=0),
      sale_price_cents INTEGER CHECK(sale_price_cents IS NULL OR (typeof(sale_price_cents)='integer' AND sale_price_cents>=0)),
      archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_products_internal ON products(lower(trim(internal_code))) WHERE internal_code IS NOT NULL AND trim(internal_code)<>'';
    CREATE UNIQUE INDEX IF NOT EXISTS uq_products_barcode ON products(lower(trim(barcode))) WHERE barcode IS NOT NULL AND trim(barcode)<>'';
    CREATE INDEX IF NOT EXISTS ix_products_name ON products(name);
    CREATE INDEX IF NOT EXISTS ix_products_archived ON products(archived);
    CREATE TABLE IF NOT EXISTS movements(
      id TEXT PRIMARY KEY, product_id TEXT,
      product_name TEXT NOT NULL, internal_code_snapshot TEXT, barcode_snapshot TEXT,
      type TEXT NOT NULL CHECK(type IN('entrada','saida','ajuste')),
      direction TEXT NOT NULL CHECK(direction IN('entrada','saida')),
      quantity INTEGER NOT NULL CHECK(typeof(quantity)='integer' AND quantity>0),
      note TEXT, occurred_at TEXT NOT NULL, created_at TEXT NOT NULL,
      FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS ix_movements_date ON movements(occurred_at);
    CREATE INDEX IF NOT EXISTS ix_movements_product ON movements(product_id);
    CREATE TRIGGER IF NOT EXISTS movements_immutable_update BEFORE UPDATE ON movements
    WHEN NOT(OLD.product_id IS NOT NULL AND NEW.product_id IS NULL
      AND OLD.id IS NEW.id AND OLD.product_name IS NEW.product_name
      AND OLD.internal_code_snapshot IS NEW.internal_code_snapshot
      AND OLD.barcode_snapshot IS NEW.barcode_snapshot AND OLD.type IS NEW.type
      AND OLD.direction IS NEW.direction AND OLD.quantity IS NEW.quantity
      AND OLD.note IS NEW.note AND OLD.occurred_at IS NEW.occurred_at
      AND OLD.created_at IS NEW.created_at)
    BEGIN SELECT RAISE(ABORT,'Movimentações são imutáveis.'); END;
    CREATE TRIGGER IF NOT EXISTS movements_immutable_delete BEFORE DELETE ON movements
    BEGIN SELECT RAISE(ABORT,'Movimentações históricas não podem ser apagadas.'); END;
    INSERT INTO schema_meta(key,value) VALUES('schema_version','2') ON CONFLICT(key) DO UPDATE SET value=excluded.value;
  `);
}
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const result=fn(); db.exec('COMMIT'); return result; }
  catch(e) { try{db.exec('ROLLBACK')}catch{} throw e; }
}
function text(value,label,required=false) {
  const v=String(value??'').trim();
  if(required&&!v) throw new Error(label+' é obrigatório.');
  return v||null;
}
function int(value,label,min=0) {
  const n=Number(value);
  if(!Number.isSafeInteger(n)||n<min) throw new Error(label+' deve ser um número inteiro maior ou igual a '+min+'.');
  return n;
}
function timestamp(value) {
  if(value==null||value==='') return new Date().toISOString();
  const d=new Date(value);
  if(!Number.isFinite(d.getTime())) throw new Error('Data/hora inválida.');
  return d.toISOString();
}
function snapshotMovement(db,p,o) {
  db.prepare(`INSERT INTO movements(id,product_id,product_name,internal_code_snapshot,barcode_snapshot,type,direction,quantity,note,occurred_at,created_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(randomUUID(),p.id,p.name,p.internal_code,p.barcode,o.type,o.direction,o.quantity,text(o.note),timestamp(o.occurredAt),new Date().toISOString());
}
function getProduct(db,id) { return db.prepare('SELECT * FROM products WHERE id=?').get(id); }
function createProduct(db,input={}) {
  const name=text(input.name,'Nome',true), code=text(input.internalCode,'Código interno'), barcode=text(input.barcode,'Código de barras');
  const stock=int(input.initialStock??0,'Quantidade inicial'), min=int(input.minStock??0,'Estoque mínimo');
  const price=input.salePriceCents==null||input.salePriceCents===''?null:int(input.salePriceCents,'Preço em centavos');
  return tx(db,()=>{
    const id=randomUUID(), now=new Date().toISOString();
    db.prepare('INSERT INTO products(id,name,internal_code,barcode,stock,min_stock,sale_price_cents,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id,name,code,barcode,stock,min,price,now,now);
    const p=getProduct(db,id);
    if(stock) snapshotMovement(db,p,{type:'entrada',direction:'entrada',quantity:stock,note:'Estoque inicial do cadastro',occurredAt:now});
    return p;
  });
}
function updateProduct(db,id,input={}) {
  return tx(db,()=>{
    const old=getProduct(db,id); if(!old) throw new Error('Produto não encontrado.');
    const name=text(input.name??old.name,'Nome',true), code=input.internalCode===undefined?old.internal_code:text(input.internalCode,'Código interno');
    const barcode=input.barcode===undefined?old.barcode:text(input.barcode,'Código de barras');
    const min=input.minStock===undefined?old.min_stock:int(input.minStock,'Estoque mínimo');
    const price=input.salePriceCents===undefined?old.sale_price_cents:(input.salePriceCents==null||input.salePriceCents===''?null:int(input.salePriceCents,'Preço em centavos'));
    db.prepare('UPDATE products SET name=?,internal_code=?,barcode=?,min_stock=?,sale_price_cents=?,updated_at=? WHERE id=?')
      .run(name,code,barcode,min,price,new Date().toISOString(),id);
    return getProduct(db,id);
  });
}
function changeStock(db,o={}) {
  const type=o.type, direction=o.direction;
  if(!['entrada','saida','ajuste'].includes(type)) throw new Error('Tipo de movimentação inválido.');
  if(!['entrada','saida'].includes(direction)) throw new Error('Direção inválida.');
  if(type==='entrada'&&direction!=='entrada'||type==='saida'&&direction!=='saida') throw new Error('Tipo e direção da movimentação não correspondem.');
  const quantity=int(o.quantity,'Quantidade',1);
  return tx(db,()=>{
    const p=getProduct(db,o.productId); if(!p) throw new Error('Produto não encontrado.');
    if(p.archived) throw new Error('Produto arquivado não pode receber movimentações.');
    const stock=p.stock+(direction==='entrada'?quantity:-quantity);
    if(!Number.isSafeInteger(stock)||stock<0) throw new Error('Estoque insuficiente para esta saída.');
    db.prepare('UPDATE products SET stock=?,updated_at=? WHERE id=?').run(stock,new Date().toISOString(),p.id);
    snapshotMovement(db,p,{type,direction,quantity,note:o.note,occurredAt:o.occurredAt});
    return getProduct(db,p.id);
  });
}
function physicalInventory(db,o={}) {
  const counted=int(o.countedQuantity,'Quantidade encontrada');
  const p=getProduct(db,o.productId); if(!p) throw new Error('Produto não encontrado.');
  const delta=counted-p.stock;
  if(delta===0) return {product:p,difference:0,movement:null};
  const product=changeStock(db,{productId:p.id,type:'ajuste',direction:delta>0?'entrada':'saida',quantity:Math.abs(delta),note:text(o.note)||'Ajuste por inventário físico'});
  return {product,difference:delta,movement:listMovements(db,{productId:p.id,limit:1})[0]};
}
function archiveProduct(db,id,archived=true) {
  const result=db.prepare('UPDATE products SET archived=?,updated_at=? WHERE id=?').run(archived?1:0,new Date().toISOString(),id);
  if(!result.changes) throw new Error('Produto não encontrado.');
  return getProduct(db,id);
}
function permanentlyDeleteProduct(db,id) {
  return tx(db,()=>{
    const p=getProduct(db,id); if(!p) throw new Error('Produto não encontrado.');
    if(!p.archived) throw new Error('Arquive o produto antes da exclusão definitiva.');
    db.prepare('DELETE FROM products WHERE id=?').run(id);
    return true;
  });
}
function listProducts(db,o={}) {
  const clauses=[],args=[];
  if(o.archivedOnly) clauses.push('archived=1');
  else if(!o.includeArchived) clauses.push('archived=0');
  if(o.search){clauses.push("(name LIKE ? COLLATE NOCASE OR COALESCE(internal_code,'') LIKE ? COLLATE NOCASE OR COALESCE(barcode,'') LIKE ? COLLATE NOCASE)");const q='%'+String(o.search).trim()+'%';args.push(q,q,q);}
  if(o.lowOnly) clauses.push('stock<=min_stock');
  if(o.zeroOnly) clauses.push('stock=0');
  return db.prepare('SELECT * FROM products '+(clauses.length?'WHERE '+clauses.join(' AND '):'')+' ORDER BY name COLLATE NOCASE').all(...args);
}
function listMovements(db,o={}) {
  const clauses=[],args=[];
  if(o.productId){clauses.push('product_id=?');args.push(o.productId);}
  if(o.type){clauses.push('type=?');args.push(o.type);}
  if(o.from){clauses.push('date(occurred_at)>=date(?)');args.push(o.from);}
  if(o.to){clauses.push('date(occurred_at)<=date(?)');args.push(o.to);}
  const limit=int(o.limit??500,'Limite',1);
  return db.prepare('SELECT * FROM movements '+(clauses.length?'WHERE '+clauses.join(' AND '):'')+' ORDER BY occurred_at DESC,created_at DESC LIMIT ?').all(...args,Math.min(limit,5000));
}
function dashboard(db) {
  const p=listProducts(db), low=p.filter(x=>x.stock<=x.min_stock), zero=p.filter(x=>x.stock===0);
  const d=new Date(); const day=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const todayMoves=db.prepare("SELECT type,direction,COUNT(*) AS count,COALESCE(SUM(quantity),0) AS quantity FROM movements WHERE date(occurred_at)=date(?) GROUP BY type,direction").all(day);
  return {products:p.length,totalUnits:p.reduce((s,x)=>s+x.stock,0),lowStock:low.length,outOfStock:zero.length,today:todayMoves,recent:listMovements(db,{limit:10})};
}
module.exports={DB_PATH,openDatabase,initializeSchema,createProduct,updateProduct,changeStock,physicalInventory,archiveProduct,permanentlyDeleteProduct,listProducts,listMovements,dashboard};
