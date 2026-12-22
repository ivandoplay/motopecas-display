'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const DB=require('../database');

function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'motopeças-test-'));
  const file=path.join(dir,'test.sqlite');
  let db=DB.openDatabase(file);
  t.after(()=>{try{db.close()}catch{};fs.rmSync(dir,{recursive:true,force:true});});
  return {get db(){return db;},reopen(){db.close();db=DB.openDatabase(file);return db;},file};
}

test('cadastro com estoque inicial gera entrada histórica',t=>{
  const f=fixture(t),p=DB.createProduct(f.db,{name:'Pastilha de freio',initialStock:8,minStock:2});
  assert.equal(p.stock,8);
  const m=DB.listMovements(f.db,{productId:p.id});
  assert.equal(m.length,1);
  assert.equal(m[0].type,'entrada');
  assert.equal(m[0].quantity,8);
});

test('entrada e saída atualizam o saldo corretamente',t=>{
  const f=fixture(t),p=DB.createProduct(f.db,{name:'Filtro de óleo',initialStock:10});
  DB.changeStock(f.db,{productId:p.id,type:'entrada',direction:'entrada',quantity:4});
  const afterIn=DB.changeStock(f.db,{productId:p.id,type:'saida',direction:'saida',quantity:3});
  assert.equal(afterIn.stock,11);
});

test('bloqueia saída acima do saldo e mantém transação íntegra',t=>{
  const f=fixture(t),p=DB.createProduct(f.db,{name:'Cabo de embreagem',initialStock:2});
  assert.throws(()=>DB.changeStock(f.db,{productId:p.id,type:'saida',direction:'saida',quantity:3}),/insuficiente/i);
  assert.equal(DB.getProduct?DB.getProduct(f.db,p.id).stock:DB.listProducts(f.db)[0].stock,2);
  assert.equal(DB.listMovements(f.db,{productId:p.id}).length,1);
});

test('rejeita quantidades fracionárias, negativas e tipo/direção incoerentes',t=>{
  const f=fixture(t),p=DB.createProduct(f.db,{name:'Lâmpada',initialStock:3});
  assert.throws(()=>DB.createProduct(f.db,{name:'Óleo',initialStock:1.5}),/inteiro/i);
  assert.throws(()=>DB.changeStock(f.db,{productId:p.id,type:'entrada',direction:'saida',quantity:1}),/não correspondem/i);
  assert.throws(()=>DB.changeStock(f.db,{productId:p.id,type:'saida',direction:'saida',quantity:0}),/inteiro/i);
});

test('códigos internos e de barras não podem duplicar',t=>{
  const f=fixture(t);
  DB.createProduct(f.db,{name:'Produto A',internalCode:'ABC',barcode:'789123'});
  assert.throws(()=>DB.createProduct(f.db,{name:'Produto B',internalCode:'abc'}));
  assert.throws(()=>DB.createProduct(f.db,{name:'Produto C',barcode:'789123'}));
});

test('inventário físico registra somente a diferença',t=>{
  const f=fixture(t),p=DB.createProduct(f.db,{name:'Rolamento',initialStock:5});
  const result=DB.physicalInventory(f.db,{productId:p.id,countedQuantity:8,note:'Conferência'});
  assert.equal(result.difference,3);
  assert.equal(result.product.stock,8);
  assert.equal(result.movement.type,'ajuste');
  const same=DB.physicalInventory(f.db,{productId:p.id,countedQuantity:8});
  assert.equal(same.difference,0);
});

test('movimentações são imutáveis e sobrevivem à exclusão do produto arquivado',t=>{
  const f=fixture(t),p=DB.createProduct(f.db,{name:'Corrente',internalCode:'CR-1',initialStock:6});
  const movement=DB.listMovements(f.db,{productId:p.id})[0];
  assert.throws(()=>f.db.prepare('UPDATE movements SET quantity=99 WHERE id=?').run(movement.id),/imutáveis/i);
  assert.throws(()=>f.db.prepare('DELETE FROM movements WHERE id=?').run(movement.id),/não podem ser apagadas/i);
  DB.archiveProduct(f.db,p.id,true);
  assert.equal(DB.permanentlyDeleteProduct(f.db,p.id),true);
  const historical=DB.listMovements(f.db,{limit:10})[0];
  assert.equal(historical.product_id,null);
  assert.equal(historical.product_name,'Corrente');
  assert.equal(historical.internal_code_snapshot,'CR-1');
});

test('persistência sobrevive ao fechamento e reabertura do banco',t=>{
  const f=fixture(t);
  const p=DB.createProduct(f.db,{name:'Vela',initialStock:4});
  f.reopen();
  assert.equal(DB.listProducts(f.db)[0].stock,4);
  assert.equal(DB.listMovements(f.db,{productId:p.id}).length,1);
});
