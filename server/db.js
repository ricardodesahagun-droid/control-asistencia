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
  migrar(db, archivo);
  return db;
}

/**
 * Abre una base de datos en SOLO LECTURA y sin migraciones: para verificar respaldos sin modificarlos.
 * (abrirBD los actualizaría al esquema actual y cambiaría el archivo que sirve como evidencia).
 */
export function abrirBDLectura(archivo = path.join(config.dataDir, 'asistencia.db')) {
  if (!fs.existsSync(archivo)) throw new Error(`No existe el archivo ${archivo}`);
  const db = new DatabaseSync(archivo, { readOnly: true });
  db.exec('PRAGMA busy_timeout = 5000;');
  return db;
}

function migrar(db, archivo) {
  db.exec(`CREATE TABLE IF NOT EXISTS migraciones (nombre TEXT PRIMARY KEY, aplicada_en TEXT NOT NULL)`);
  const dir = path.join(config.raiz, 'server', 'migrations');
  const aplicadas = new Set(db.prepare('SELECT nombre FROM migraciones').all().map((r) => r.nombre));
  const pendientes = fs.readdirSync(dir).filter((f) => f.endsWith('.sql') && !aplicadas.has(f)).sort();
  // Al actualizar una instalación con datos, se guarda una copia antes de cambiar la estructura de la base de datos,
  // para poder volver a la versión anterior si algo sale mal. (Una instalación nueva no tiene nada que respaldar.)
  if (pendientes.length && aplicadas.size) respaldarAntesDeMigrar(db, archivo, pendientes);
  for (const nombre of pendientes) {
    const sql = fs.readFileSync(path.join(dir, nombre), 'utf8');
    transaccion(db, () => {
      db.exec(sql);
      db.prepare('INSERT INTO migraciones (nombre, aplicada_en) VALUES (?, ?)').run(nombre, new Date().toISOString());
    });
  }
}

function respaldarAntesDeMigrar(db, archivo, pendientes) {
  const dir = path.join(path.dirname(archivo), 'respaldos');
  fs.mkdirSync(dir, { recursive: true });
  const sello = new Date().toISOString().replace(/[:.]/g, '-').replace('Z', '');
  const destino = path.join(dir, `antes-de-actualizar_${sello}.db`);
  db.prepare('VACUUM INTO ?').run(destino);
  console.info(`Respaldo previo a la actualización (${pendientes.join(', ')}): ${destino}`);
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
