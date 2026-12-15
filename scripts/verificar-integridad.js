// Verifica que ningún registro de asistencia ni de la bitácora haya sido alterado o borrado.
// Uso: npm run verificar  [ruta/a/respaldo.db]
// El archivo se abre en solo lectura: verificar un respaldo no lo modifica.
import { abrirBDLectura } from '../server/db.js';
import { verificarIntegridad } from '../server/seguridad.js';

let db;
try {
  db = process.argv[2] ? abrirBDLectura(process.argv[2]) : abrirBDLectura();
} catch (e) {
  console.error(`No se pudo abrir la base de datos: ${e.message}`);
  process.exit(1);
}
const r = verificarIntegridad(db);
for (const [nombre, x] of [['Registros de asistencia', r.checadas], ['Bitácora', r.bitacora]]) {
  console.log(`${x.ok ? 'OK ' : 'ERROR'} ${nombre}: ${x.total} registros. Último sello: ${x.ultimoHash.slice(0, 16)}…`);
  for (const e of x.errores) console.log(`   folio ${e.id}: ${e.motivo}`);
}
console.log('\nGuarde el total de registros y el último sello de cada verificación: si una verificación posterior');
console.log('muestra menos registros, alguien borró los más recientes.');
process.exit(r.checadas.ok && r.bitacora.ok ? 0 : 2);
