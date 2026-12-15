// Verifica que ningún registro de asistencia ni de la bitácora haya sido alterado o borrado.
// Uso: npm run verificar  [ruta/a/respaldo.db]
import { abrirBD } from '../server/db.js';
import { verificarIntegridad } from '../server/seguridad.js';

const db = process.argv[2] ? abrirBD(process.argv[2]) : abrirBD();
const r = verificarIntegridad(db);
for (const [nombre, x] of [['Registros de asistencia', r.checadas], ['Bitácora', r.bitacora]]) {
  console.log(`${x.ok ? 'OK ' : 'ERROR'} ${nombre}: ${x.total} registros. Último sello: ${x.ultimoHash.slice(0, 16)}…`);
  for (const e of x.errores) console.log(`   folio ${e.id}: ${e.motivo}`);
}
process.exit(r.checadas.ok && r.bitacora.ok ? 0 : 2);
