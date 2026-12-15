import { config } from './config.js';
import { bd } from './db.js';
import { crearApp } from './app.js';
import { programarRespaldos } from './respaldo.js';
import { anunciarCodigo } from './codigo-instalacion.js';
import { borrarSelfiesVencidas } from './routes/identidad.js';
import { iniciarModoDemo } from './demo.js';

// En la demostración pública la base de datos se crea de nuevo al arrancar y cada día; no se respalda.
if (config.modoDemo) iniciarModoDemo();
else programarRespaldos(bd());

// Limpieza de sesiones abandonadas (bd() siempre da la base de datos en uso, también tras reiniciar la demostración)
setInterval(() => {
  const limite = new Date(Date.now() - Math.max(config.sesionInactividadEmpleadoMin, config.sesionInactividadStaffMin) * 60000).toISOString();
  bd().prepare('DELETE FROM sesiones WHERE ultimo_uso < ?').run(limite);
}, 30 * 60000).unref();

// Fotografías de los registros: se borran al cumplir el plazo de conservación que fija la empresa.
const limpiarSelfies = () => {
  try {
    const n = borrarSelfiesVencidas(bd());
    if (n) console.log(`Se borraron ${n} fotografías de registros por el plazo de conservación.`);
  } catch (e) { console.error('No se pudieron borrar las fotografías vencidas:', e.message); }
};
limpiarSelfies();
setInterval(limpiarSelfies, 6 * 3600000).unref();

const app = crearApp();
app.listen(config.puerto, config.host, () => {
  console.log(`Control de asistencia escuchando en http://localhost:${config.puerto}`);
  if (bd().prepare('SELECT COUNT(*) AS n FROM empleados').get().n === 0) anunciarCodigo();
  if (!config.cookieSegura) {
    console.log('AVISO: modo sin HTTPS. El GPS del celular solo funciona en https:// o en localhost. Para producción use docker compose (Caddy) y COOKIE_SECURE=true.');
  }
});
