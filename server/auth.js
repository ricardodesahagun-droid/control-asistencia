import { config } from './config.js';
import { bd } from './db.js';
import { sha256, tokenAleatorio } from './seguridad.js';
import { falla, leerCookies, ipDe } from './http.js';

export const NOMBRE_COOKIE = config.cookieSegura ? '__Host-sid' : 'sid';
export const ROLES_STAFF = ['admin', 'rrhh', 'supervisor'];

const columnasUsuario = `e.id, e.numero, e.nombre, e.puesto, e.rol, e.centro_id, e.turno_id, e.activo, e.debe_cambiar_pw, e.modalidad`;

export function crearSesion(res, req, empleado) {
  const db = bd();
  const token = tokenAleatorio(32);
  const ahora = new Date().toISOString();
  db.prepare(`INSERT INTO sesiones (token_hash, empleado_id, csrf, ip, user_agent, creada_en, ultimo_uso)
              VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(sha256(token), empleado.id, tokenAleatorio(24), ipDe(req), String(req.headers['user-agent'] || '').slice(0, 300), ahora, ahora);
  res.cookie(NOMBRE_COOKIE, token, {
    httpOnly: true,
    secure: config.cookieSegura,
    sameSite: 'strict',
    path: '/',
  });
}

export function cerrarSesion(req, res) {
  const token = leerCookies(req)[NOMBRE_COOKIE];
  if (token) bd().prepare('DELETE FROM sesiones WHERE token_hash = ?').run(sha256(token));
  res.clearCookie(NOMBRE_COOKIE, { httpOnly: true, secure: config.cookieSegura, sameSite: 'strict', path: '/' });
}

export function cerrarSesionesDe(empleadoId, exceptoTokenHash = null) {
  bd().prepare('DELETE FROM sesiones WHERE empleado_id = ? AND token_hash IS NOT ?').run(empleadoId, exceptoTokenHash);
}

/** Middleware: carga la sesión (si existe y no ha expirado por inactividad) */
export function cargarSesion(req, res, next) {
  const token = leerCookies(req)[NOMBRE_COOKIE];
  if (!token) return next();
  const db = bd();
  const th = sha256(token);
  const s = db.prepare(`SELECT s.*, ${columnasUsuario} FROM sesiones s JOIN empleados e ON e.id = s.empleado_id
                        WHERE s.token_hash = ?`).get(th);
  if (!s) return next();
  const limiteMin = ROLES_STAFF.includes(s.rol) ? config.sesionInactividadStaffMin : config.sesionInactividadEmpleadoMin;
  const inactivo = (Date.now() - Date.parse(s.ultimo_uso)) / 60000;
  if (!s.activo || inactivo > limiteMin) {
    db.prepare('DELETE FROM sesiones WHERE token_hash = ?').run(th);
    return next();
  }
  if (inactivo > 1) db.prepare('UPDATE sesiones SET ultimo_uso = ? WHERE token_hash = ?').run(new Date().toISOString(), th);
  req.sesion = { tokenHash: th, csrf: s.csrf };
  req.usuario = {
    id: s.id, numero: s.numero, nombre: s.nombre, puesto: s.puesto, rol: s.rol,
    centro_id: s.centro_id, turno_id: s.turno_id, debe_cambiar_pw: s.debe_cambiar_pw,
  };
  next();
}

/** Protección CSRF: verifica el origen y el token de la sesión en cada petición que modifica datos. */
export function protegerCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origen = req.headers.origin || req.headers.referer;
  if (origen) {
    let host;
    try { host = new URL(origen).host; } catch { host = null; }
    if (host !== req.headers.host) return res.status(403).json({ error: 'Origen no permitido.' });
  }
  if (req.sesion && req.headers['x-csrf-token'] !== req.sesion.csrf) {
    return res.status(403).json({ error: 'Token de seguridad inválido. Recargue la página.', codigo: 'CSRF' });
  }
  next();
}

/** Exige sesión y (opcionalmente) uno de los roles indicados */
export const requiere = (...roles) => (req, res, next) => {
  if (!req.usuario) return res.status(401).json({ error: 'Sesión no válida o expirada.' });
  if (req.usuario.debe_cambiar_pw && !req.path.endsWith('/cambiar-password') && !req.originalUrl.startsWith('/api/auth/')) {
    return res.status(403).json({ error: 'Debe cambiar su contraseña.', codigo: 'CAMBIAR_PASSWORD' });
  }
  if (roles.length && !roles.includes(req.usuario.rol)) return res.status(403).json({ error: 'No tiene permiso para esta acción.' });
  next();
};

/**
 * Limitador simple en memoria (por IP) para el login y la configuración inicial.
 * Solo cuentan los intentos FALLIDOS: en una oficina todos los celulares salen a internet con la misma IP,
 * y los ingresos correctos de un turno completo no deben bloquear a nadie.
 */
const limitadores = [];
export function limitarIntentos({ max = 20, ventanaMin = 15 } = {}) {
  const intentos = new Map();
  limitadores.push(intentos);
  return (req, res, next) => {
    const ip = ipDe(req) || 'desconocida';
    const ahora = Date.now();
    let reg = intentos.get(ip);
    if (reg && ahora - reg.inicio > ventanaMin * 60000) { intentos.delete(ip); reg = null; }
    if (reg && reg.n >= max) {
      res.set('Retry-After', String(Math.ceil((reg.inicio + ventanaMin * 60000 - ahora) / 1000)));
      return res.status(429).json({ error: 'Demasiados intentos. Espere unos minutos e intente de nuevo.' });
    }
    res.on('finish', () => {
      if (res.statusCode < 400 || res.statusCode === 429) return;
      const r = intentos.get(ip);
      if (!r || Date.now() - r.inicio > ventanaMin * 60000) intentos.set(ip, { inicio: Date.now(), n: 1 });
      else r.n += 1;
    });
    next();
  };
}
setInterval(() => {
  const ahora = Date.now();
  for (const intentos of limitadores) for (const [ip, r] of intentos) if (ahora - r.inicio > 60 * 60000) intentos.delete(ip);
}, 10 * 60000).unref();

/**
 * Filtro SQL de empleados visibles para el usuario.
 * admin/rrhh: todos. supervisor: los asignados a sus centros (y él mismo). empleado: solo él.
 */
export function filtroVisibles(usuario, alias = 'e') {
  if (['admin', 'rrhh'].includes(usuario.rol)) return { sql: '1=1', params: [] };
  if (usuario.rol === 'supervisor') {
    return {
      sql: `(${alias}.id = ? OR ${alias}.centro_id IN (SELECT centro_id FROM supervisor_centros WHERE supervisor_id = ?))`,
      params: [usuario.id, usuario.id],
    };
  }
  return { sql: `${alias}.id = ?`, params: [usuario.id] };
}

export function puedeVerEmpleado(usuario, empleadoId) {
  const f = filtroVisibles(usuario);
  const r = bd().prepare(`SELECT 1 FROM empleados e WHERE e.id = ? AND ${f.sql}`).get(empleadoId, ...f.params);
  if (!r) falla(404, 'Empleado no encontrado.');
}
