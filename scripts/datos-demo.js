// Carga una empresa de demostración (oficina, almacén, choferes en ruta y home office) con 14 días de registros.
// Uso: npm run demo            (solo si la base está vacía)
//      npm run demo -- --reiniciar   (BORRA la base de datos actual y crea la demo)
// Para una demostración pública que se reinicia sola cada día, use MODO_DEMO=true (vea docs/INSTALACION.md).
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.js';
import { abrirBD } from '../server/db.js';
import { cargarDemo, PASSWORD_DEMO } from '../server/demo.js';

const archivo = path.join(config.dataDir, 'asistencia.db');
if (process.argv.includes('--reiniciar')) {
  for (const sufijo of ['', '-wal', '-shm']) if (fs.existsSync(archivo + sufijo)) fs.unlinkSync(archivo + sufijo);
  console.log('Base de datos anterior eliminada.');
}
const db = abrirBD(archivo);
if (db.prepare('SELECT COUNT(*) AS n FROM empleados').get().n > 0) {
  console.error('La base de datos ya tiene información. Use "npm run demo -- --reiniciar" para borrarla y cargar la demostración.');
  process.exit(1);
}
const { desde, hasta } = cargarDemo(db);

console.log(`
Demostración cargada (${desde} a ${hasta}).
Usuarios (contraseña para todos: ${PASSWORD_DEMO}):
  admin   Administrador
  rrhh01  Recursos Humanos
  SUP01   Supervisora del CEDIS (almacén y choferes)
  O001    Oficina (presencial)
  C001    Chofer (en ruta)
  R001    Home office
  C003    Repartidor que aún no acepta el aviso de privacidad
Inicie con: npm start`);
