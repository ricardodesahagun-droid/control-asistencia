// Crea un respaldo inmediato de la base de datos en data/respaldos/ y, si está configurado,
// envía la copia cifrada fuera del servidor (vea "Respaldo fuera del servidor" en docs/INSTALACION.md).
import path from 'node:path';
import { bd } from '../server/db.js';
import { crearRespaldo, enviarFuera } from '../server/respaldo.js';
import { configRemota } from '../server/respaldo-remoto.js';
import { registrarBitacora } from '../server/seguridad.js';

const archivo = crearRespaldo(bd());
registrarBitacora(bd(), { actor: null, accion: 'crea_respaldo', detalle: { archivo: path.basename(archivo), origen: 'consola' } });
console.log(`Respaldo creado: ${archivo}`);

const remoto = configRemota();
if (remoto.error) { console.error(remoto.error); process.exitCode = 1; }
else if (remoto.activo) {
  try { await enviarFuera(bd(), archivo, null, { info: () => {}, error: () => {} }); console.log(`Copia cifrada enviada a ${remoto.host}/${remoto.bucket}/${remoto.prefijo}`); }
  catch (e) { console.error(`No se pudo enviar la copia fuera del servidor: ${e.message}`); process.exitCode = 1; }
}
