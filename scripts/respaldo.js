// Crea un respaldo inmediato de la base de datos en data/respaldos/
import { bd } from '../server/db.js';
import { crearRespaldo } from '../server/respaldo.js';
import { registrarBitacora } from '../server/seguridad.js';

const archivo = crearRespaldo(bd());
registrarBitacora(bd(), { actor: null, accion: 'crea_respaldo', detalle: { archivo, origen: 'consola' } });
console.log(`Respaldo creado: ${archivo}`);
