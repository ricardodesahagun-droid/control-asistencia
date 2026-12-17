// Descifra un respaldo enviado fuera del servidor (archivo .db.gz.cifrado) y deja la base de datos lista para usarse.
//   RESPALDO_CLAVE="la clave" node scripts/descifrar-respaldo.js asistencia_2027-01-15T09-00-00-000.db.gz.cifrado
// Sin RESPALDO_CLAVE en el entorno, la pide en la terminal.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { descifrarArchivo, EXTENSION } from '../server/respaldo-remoto.js';

const [origen, destinoArg] = process.argv.slice(2);
if (!origen || !fs.existsSync(origen)) {
  console.error('Uso: node scripts/descifrar-respaldo.js <archivo.db.gz.cifrado> [destino.db]');
  process.exit(1);
}
const destino = destinoArg || path.join(path.dirname(origen), path.basename(origen).replace(EXTENSION, '') + '.db');
if (fs.existsSync(destino)) {
  console.error(`Ya existe ${destino}. Indique otro destino para no sobrescribirlo.`);
  process.exit(1);
}
let clave = process.env.RESPALDO_CLAVE;
if (!clave) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  clave = await rl.question('Clave de los respaldos (RESPALDO_CLAVE): ');
  rl.close();
}
try {
  await descifrarArchivo(origen, destino, clave);
  console.log(`Listo: ${destino}`);
  console.log('Para comprobar que los registros están íntegros: node scripts/verificar-integridad.js ' + destino);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
