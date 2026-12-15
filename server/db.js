import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export function abrirBD(archivo = path.join(config.dataDir, 'asistencia.db')) {
  const db = new DatabaseSync(archivo);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
  `);
  migrar(db);
  return db;
}

function migrar(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS migraciones (nombre TEXT PRIMARY KEY, aplicada_en TEXT NOT NULL)`);
  const dir = path.join(config.raiz, 'server', 'migrations');
  const aplicadas = new Set(db.prepare('SELECT nombre FROM migraciones').all().map((r) => r.nombre));
  for (const archivo of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (aplicadas.has(archivo)) continue;
    const sql = fs.readFileSync(path.join(dir, archivo), 'utf8');
    transaccion(db, () => {
      db.exec(sql);
      db.prepare('INSERT INTO migraciones (nombre, aplicada_en) VALUES (?, ?)').run(archivo, new Date().toISOString());
    });
  }
}

/** Ejecuta fn dentro de una transacción (IMMEDIATE para evitar carreras en las cadenas de hash). */
export function transaccion(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

let instancia;
export function bd() {
  if (!instancia) instancia = abrirBD();
  return instancia;
}
export function usarBD(db) {
  instancia = db;
}
