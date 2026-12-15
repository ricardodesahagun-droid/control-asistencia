import { config } from './config.js';
import { bd } from './db.js';
import { crearApp } from './app.js';
import { programarRespaldos } from './respaldo.js';
import { anunciarCodigo } from './codigo-instalacion.js';

const db = bd();
// Limpieza de sesiones abandonadas
setInterval(() => {
  const limite = new Date(Date.now() - Math.max(config.sesionInactividadEmpleadoMin, config.sesionInactividadStaffMin) * 60000).toISOString();
  db.prepare('DELETE FROM sesiones WHERE ultimo_uso < ?').run(limite);
}, 30 * 60000).unref();

programarRespaldos(db);

const app = crearApp();
app.listen(config.puerto, config.host, () => {
  console.log(`Control de asistencia escuchando en http://localhost:${config.puerto}`);
  if (db.prepare('SELECT COUNT(*) AS n FROM empleados').get().n === 0) anunciarCodigo();
  if (!config.cookieSegura) {
    console.log('AVISO: modo sin HTTPS. El GPS del celular solo funciona en https:// o en localhost. Para producción use docker compose (Caddy) y COOKIE_SECURE=true.');
  }
});
