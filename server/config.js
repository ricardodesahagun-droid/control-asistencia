import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Carga simple de .env (sin dependencias). Las variables del entorno tienen prioridad.
const envPath = path.join(raiz, '.env');
if (fs.existsSync(envPath)) {
  for (const linea of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const num = (v, d) => (v === undefined || v === '' ? d : Number(v));

export const config = {
  raiz,
  puerto: num(process.env.PORT, 3000),
  host: process.env.HOST || '0.0.0.0',
  dataDir: path.resolve(raiz, process.env.DATA_DIR || 'data'),
  // true cuando el sistema se sirve por HTTPS (detrás de Caddy u otro proxy). Activa la cookie "Secure".
  cookieSegura: process.env.COOKIE_SECURE === 'true',
  // Número de proxies de confianza (1 con Caddy/Nginx delante)
  trustProxy: num(process.env.TRUST_PROXY, 0),
  sesionInactividadStaffMin: num(process.env.SESION_STAFF_MIN, 30),
  sesionInactividadEmpleadoMin: num(process.env.SESION_EMPLEADO_MIN, 720),
  intentosMaximos: num(process.env.INTENTOS_MAXIMOS, 5),
  bloqueoMin: num(process.env.BLOQUEO_MIN, 15),
  respaldosConservar: num(process.env.RESPALDOS_CONSERVAR, 30),
  respaldoHora: process.env.RESPALDO_HORA || '03:00',
  // Demostración pública: datos ficticios que se reinician cada día y candados contra el mal uso (server/demo.js)
  modoDemo: process.env.MODO_DEMO === 'true',
  demoReinicio: process.env.DEMO_REINICIO || '04:00',
  demoProyectoUrl: process.env.DEMO_PROYECTO_URL || 'https://github.com/ricardodesahagun-droid/control-asistencia',
};

fs.mkdirSync(config.dataDir, { recursive: true });
