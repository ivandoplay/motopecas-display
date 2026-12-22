'use strict';

// Banco de dados local do Motopeças Display.
// Requer Node.js 22.13+ (módulo node:sqlite integrado).
// O arquivo SQLite é criado automaticamente na pasta data/.

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'motopeças.sqlite');

function openDatabase(filePath = DB_PATH) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const db = new DatabaseSync(filePath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = DELETE;');
  db.exec('PRAGMA synchronous = FULL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  initializeSchema(db);
  return db;
}

function initializeSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      internal_code TEXT,
      barcode TEXT,
      stock INTEGER NOT NULL DEFAULT 0 CHECK (typeof(stock) = 'integer' AND stock >= 0),
      min_stock INTEGER NOT NULL DEFAULT 0 CHECK (typeof(min_stock) = 'integer' AND min_stock >= 0),
      sale_price_cents INTEGER CHECK (
        sale_price_cents IS NULL OR
        (typeof(sale_price_cents) = 'integer' AND sale_price_cents >= 0)
      ),
      archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_products_internal_code
      ON products(lower(trim(internal_code)))
      WHERE internal_code IS NOT NULL AND trim(internal_code) <> '';

    CREATE UNIQUE INDEX IF NOT EXISTS idx_products_barcode
      ON products(lower(trim(barcode)))
      WHERE barcode IS NOT NULL AND trim(barcode) <> '';

    CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
    CREATE INDEX IF NOT EXISTS idx_products_archived ON products(archived);

    CREATE TABLE IF NOT EXISTS movements (
      id TEXT PRIMARY KEY,
      product_id TEXT,
      product_name TEXT NOT NULL,
      internal_code_snapshot TEXT,
      barcode_snapshot TEXT,
      type TEXT NOT NULL CHECK (type IN ('entrada', 'saida', 'ajuste')),
      direction TEXT NOT NULL CHECK (direction IN ('entrada', 'saida')),
      quantity INTEGER NOT NULL CHECK (typeof(quantity) = 'integer' AND quantity > 0),
      note TEXT,
      occurred_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_movements_occurred_at ON movements(occurred_at);
    CREATE INDEX IF NOT EXISTS idx_movements_product_id ON movements(product_id);
    CREATE INDEX IF NOT EXISTS idx_movements_type ON movements(type);

    CREATE TRIGGER IF NOT EXISTS movements_no_update
    BEFORE UPDATE ON movements
    WHEN NOT (
      OLD.product_id IS NOT NULL AND NEW.product_id IS NULL
      AND OLD.id IS NEW.id
      AND OLD.product_name IS NEW.product_name
      AND OLD.internal_code_snapshot IS NEW.internal_code_snapshot
      AND OLD.barcode_snapshot IS NEW.barcode_snapshot
      AND OLD.type IS NEW.type
      AND OLD.direction IS NEW.direction
      AND OLD.quantity IS NEW.quantity
      AND OLD.note IS NEW.note
      AND OLD.occurred_at IS NEW.occurred_at
      AND OLD.created_at IS NEW.created_at
    )
    BEGIN
      SELECT RAISE(ABORT, 'Movimentações são imutáveis; registre um ajuste.');
    END;

    CREATE TRIGGER IF NOT EXISTS movements_no_delete
    BEFORE DELETE ON movements
    BEGIN
      SELECT RAISE(ABORT, 'Movimentações históricas não podem ser apagadas.');
    END;

    INSERT OR IGNORE INTO schema_meta(key, value) VALUES ('schema_version', '1');
  `);
}

function transaction(db, callback) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = callback();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

function requiredText(value, label) {
  const result = String(value ?? '').trim();
  if (!result) throw new Error(label + ' é obrigatório.');
  return result;
}

function optionalCode(value) {
  const result = String(value ?? '').trim();
  return result || null;
}

function integer(value, label, min = 0) {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < min) {
    throw new Error(label + ' deve ser um número inteiro maior ou igual a ' + min + '.');
  }
  return result;
}

function now() {
  return new Date().toISOString();
}

function insertMovement(db, product, options) {
  const qty = integer(options.quantity, 'Quantidade', 1);
  db.prepare(`
    INSERT INTO movements (
      id, product_id, product_name, internal_code_snapshot, barcode_snapshot,
      type, direction, quantity, note, occurred_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomUUID(), product.id, product.name, product.internal_code, product.barcode,
    options.type, options.direction, qty, String(options.note || '').trim() || null,
    options.occurredAt || now(), now()
  );
}

function createProduct(db, input) {
  const name = requiredText(input.name, 'Nome');
  const internalCode = optionalCode(input.internalCode);
  const barcode = optionalCode(input.barcode);
  const stock = integer(input.initialStock == null ? 0 : input.initialStock, 'Quantidade inicial');
  const minStock = integer(input.minStock == null ? 0 : input.minStock, 'Estoque mínimo');
  const price = input.salePriceCents == null || input.salePriceCents === ''
    ? null
    : integer(input.salePriceCents, 'Preço em centavos');
  const id = randomUUID();
  const timestamp = now();

  return transaction(db, () => {
    db.prepare(`
      INSERT INTO products (
        id, name, internal_code, barcode, stock, min_stock,
        sale_price_cents, archived, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(id, name, internalCode, barcode, stock, minStock, price, timestamp, timestamp);

    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (stock > 0) {
      insertMovement(db, product, {
        type: 'entrada',
        direction: 'entrada',
        quantity: stock,
        note: 'Estoque inicial do cadastro',
        occurredAt: timestamp
      });
    }
    return product;
  });
}

function changeStock(db, options) {
  const productId = options.productId;
  const type = options.type;
  const direction = options.direction;
  if (!['entrada', 'saida', 'ajuste'].includes(type)) throw new Error('Tipo de movimentação inválido.');
  if (!['entrada', 'saida'].includes(direction)) throw new Error('Direção da movimentação inválida.');
  const qty = integer(options.quantity, 'Quantidade', 1);

  return transaction(db, () => {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!product) throw new Error('Produto não encontrado.');
    if (product.archived) throw new Error('Produto arquivado não pode receber movimentações.');

    const nextStock = direction === 'entrada' ? product.stock + qty : product.stock - qty;
    if (!Number.isSafeInteger(nextStock) || nextStock < 0) {
      throw new Error('Estoque insuficiente para esta saída.');
    }

    db.prepare('UPDATE products SET stock = ?, updated_at = ? WHERE id = ?')
      .run(nextStock, now(), productId);

    insertMovement(db, product, {
      type,
      direction,
      quantity: qty,
      note: options.note,
      occurredAt: options.occurredAt
    });

    return db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  });
}

function archiveProduct(db, productId, archived = true) {
  const result = db.prepare('UPDATE products SET archived = ?, updated_at = ? WHERE id = ?')
    .run(archived ? 1 : 0, now(), productId);
  if (result.changes !== 1) throw new Error('Produto não encontrado.');
  return db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
}

function permanentlyDeleteProduct(db, productId) {
  return transaction(db, () => {
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!product) throw new Error('Produto não encontrado.');
    if (!product.archived) throw new Error('Arquive o produto antes da exclusão definitiva.');
    // ON DELETE SET NULL desvincula o cadastro, mas mantém o retrato histórico.
    db.prepare('DELETE FROM products WHERE id = ?').run(productId);
    return true;
  });
}

function listProducts(db, options = {}) {
  const includeArchived = Boolean(options.includeArchived);
  const term = '%' + String(options.search || '').trim() + '%';
  return db.prepare(`
    SELECT * FROM products
    WHERE (? = 1 OR archived = 0)
      AND (? = '%%' OR name LIKE ? COLLATE NOCASE
        OR COALESCE(internal_code, '') LIKE ? COLLATE NOCASE
        OR COALESCE(barcode, '') LIKE ? COLLATE NOCASE)
    ORDER BY name COLLATE NOCASE
  `).all(includeArchived ? 1 : 0, term, term, term, term);
}

function listMovements(db, options = {}) {
  const limit = integer(options.limit == null ? 500 : options.limit, 'Limite', 1);
  return db.prepare(`
    SELECT id, product_id, product_name, internal_code_snapshot, barcode_snapshot,
           type, direction, quantity, note, occurred_at, created_at
    FROM movements
    ORDER BY occurred_at DESC, created_at DESC
    LIMIT ?
  `).all(limit);
}

module.exports = {
  DB_PATH,
  openDatabase,
  createProduct,
  changeStock,
  archiveProduct,
  permanentlyDeleteProduct,
  listProducts,
  listMovements
};
