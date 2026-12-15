import { Router } from 'express';
import { bd, transaccion } from '../db.js';
import { config } from '../config.js';
import {
  hashPassword, verificarPassword, validarPassword, HASH_FICTICIO, registrarBitacora, sha256,
} from '../seguridad.js';
import { crearSesion, cerrarSesion, cerrarSesionesDe, requiere, limitarIntentos } from '../auth.js';
import { texto, falla, ipDe } from '../http.js';
import { AVISO_PRIVACIDAD, ACUERDO_REGISTRO, rellenar } from '../plantillas.js';
import { codigoValido } from '../codigo-instalacion.js';
import { infoDemo, candado, modoDemo } from '../demo.js';

const r = Router();

export function empresa() {
  return bd().prepare('SELECT * FROM empresa WHERE id = 1').get();
}

export function documentosPendientes(empleadoId) {
  const emp = empresa();
  const aceptados = bd().prepare(`SELECT documento FROM consentimientos WHERE empleado_id = ? AND version = ?`)
    .all(empleadoId, emp.version_documentos).map((x) => x.documento);
  return ['aviso_privacidad', 'acuerdo_registro'].filter((d) => !aceptados.includes(d));
}

const empresaPublica = (e) => e && ({
  nombre: e.nombre, industria: e.industria, zona_horaria: e.zona_horaria, etiqueta_centro: e.etiqueta_centro,
  color_primario: e.color_primario, logo: e.logo, tolerancia_min: e.tolerancia_min,
});

// ---------- Configuración inicial (solo cuando no hay usuarios) ----------
r.get('/setup/estado', (req, res) => {
  const n = bd().prepare('SELECT COUNT(*) AS n FROM empleados').get().n;
  res.json({ necesitaSetup: n === 0, empresa: empresaPublica(empresa()), demo: infoDemo() });
});

r.post('/setup', limitarIntentos({ max: 10 }), (req, res) => {
  const db = bd();
  const b = req.body || {};
  if (!codigoValido(b.codigo)) {
    falla(403, 'El código de instalación no es correcto. Aparece en el registro del servidor: en Hostinger, en Administrador de Docker → Proyectos → tres puntos (⋮) del proyecto → Ver registros; o con el comando docker compose logs app.');
  }
  const nombreEmpresa = texto(b.empresa, { requerido: true, max: 150, nombre: 'nombre de la empresa' });
  const industria = texto(b.industria, { max: 40 }) || 'general';
  const numero = texto(b.numero, { requerido: true, max: 30, nombre: 'número de empleado' });
  const nombre = texto(b.nombre, { requerido: true, max: 120, nombre: 'nombre' });
  const err = validarPassword(b.password);
  if (err) falla(400, err);
  const zona = texto(b.zona_horaria, { max: 60 }) || 'America/Mexico_City';
  try { new Intl.DateTimeFormat('es', { timeZone: zona }); } catch { falla(400, 'Zona horaria no válida.'); }

  const admin = transaccion(db, () => {
    if (db.prepare('SELECT COUNT(*) AS n FROM empleados').get().n > 0) falla(409, 'El sistema ya fue configurado.');
    const etiqueta = industria === 'seguridad' ? 'Servicio' : 'Centro de trabajo';
    db.prepare(`INSERT OR REPLACE INTO empresa (id, nombre, industria, zona_horaria, etiqueta_centro, aviso_privacidad, acuerdo_registro)
                VALUES (1, ?, ?, ?, ?, ?, ?)`).run(nombreEmpresa, industria, zona, etiqueta, AVISO_PRIVACIDAD, ACUERDO_REGISTRO);
    const id = Number(db.prepare(`INSERT INTO empleados (numero, nombre, puesto, rol, password_hash, debe_cambiar_pw)
                VALUES (?, ?, 'Administrador', 'admin', ?, 0)`).run(numero, nombre, hashPassword(b.password)).lastInsertRowid);
    const a = { id, numero, nombre };
    registrarBitacora(db, { actor: a, accion: 'configuracion_inicial', entidad: 'empresa', entidadId: 1, detalle: { empresa: nombreEmpresa }, ip: ipDe(req) });
    return a;
  });
  crearSesion(res, req, admin);
  res.status(201).json({ ok: true });
});

// ---------- Sesión ----------
r.post('/auth/login', limitarIntentos({ max: 20 }), (req, res) => {
  const db = bd();
  const numero = texto(req.body?.numero, { requerido: true, max: 30, nombre: 'número de empleado' });
  const password = typeof req.body?.password === 'string' ? req.body.password.slice(0, 128) : '';
  const emp = db.prepare('SELECT * FROM empleados WHERE numero = ?').get(numero);
  // Un solo mensaje para usuario inexistente, contraseña incorrecta o cuenta bloqueada: no revela qué cuentas existen.
  const generico = `Número de empleado o contraseña incorrectos. Tras ${config.intentosMaximos} intentos fallidos la cuenta se bloquea ${config.bloqueoMin} minutos.`;

  if (!emp) {
    verificarPassword(password, HASH_FICTICIO); // mismo tiempo de respuesta
    return res.status(401).json({ error: generico });
  }
  if (emp.bloqueado_hasta && Date.parse(emp.bloqueado_hasta) > Date.now()) {
    // Durante el bloqueo no se evalúa la contraseña (no sirve para adivinarla) y la respuesta es la misma que con una incorrecta
    verificarPassword(password, HASH_FICTICIO);
    return res.status(401).json({ error: generico });
  }
  const ok = verificarPassword(password, emp.password_hash);
  if (!ok || !emp.activo) {
    // En la demostración pública no se bloquean cuentas: cualquiera podría dejar fuera a los demás visitantes.
    // El límite de intentos por IP sigue activo.
    if (!ok && !modoDemo()) {
      const n = emp.intentos_fallidos + 1;
      const bloquear = n >= config.intentosMaximos;
      db.prepare('UPDATE empleados SET intentos_fallidos = ?, bloqueado_hasta = ? WHERE id = ?').run(
        bloquear ? 0 : n, bloquear ? new Date(Date.now() + config.bloqueoMin * 60000).toISOString() : null, emp.id);
      registrarBitacora(db, { actor: emp, accion: bloquear ? 'cuenta_bloqueada' : 'login_fallido', entidad: 'empleado', entidadId: emp.id, ip: ipDe(req) });
    }
    // Solo con la contraseña correcta se informa que la cuenta está dada de baja
    return res.status(401).json({ error: ok ? 'La cuenta está dada de baja.' : generico });
  }
  db.prepare('UPDATE empleados SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = ?').run(emp.id);
  registrarBitacora(db, { actor: emp, accion: 'login', entidad: 'empleado', entidadId: emp.id, ip: ipDe(req) });
  crearSesion(res, req, emp);
  res.json({ ok: true });
});

r.post('/auth/logout', (req, res) => {
  if (req.usuario) registrarBitacora(bd(), { actor: req.usuario, accion: 'logout', entidad: 'empleado', entidadId: req.usuario.id, ip: ipDe(req) });
  cerrarSesion(req, res);
  res.json({ ok: true });
});

r.get('/auth/yo', (req, res) => {
  if (!req.usuario) return res.status(401).json({ error: 'Sin sesión.' });
  const u = req.usuario;
  const centro = u.centro_id ? bd().prepare('SELECT id, nombre FROM centros WHERE id = ?').get(u.centro_id) : null;
  res.json({
    usuario: { ...u, centro },
    csrf: req.sesion.csrf,
    empresa: empresaPublica(empresa()),
    documentosPendientes: documentosPendientes(u.id),
    demo: infoDemo(),
  });
});

r.post('/auth/cambiar-password', requiere(), limitarIntentos({ max: 20 }), (req, res) => {
  const db = bd();
  const emp = db.prepare('SELECT * FROM empleados WHERE id = ?').get(req.usuario.id);
  if (!emp.debe_cambiar_pw) candado('En la demostración pública no se cambian contraseñas: todos los visitantes usan las mismas cuentas.');
  // Si el sistema exige el cambio (primer ingreso o contraseña restablecida), la persona acaba de entrar con la
  // contraseña temporal: no se le pide de nuevo. En un cambio voluntario sí, por si alguien toma un celular desbloqueado.
  if (!emp.debe_cambiar_pw && !verificarPassword(String(req.body?.actual || ''), emp.password_hash)) falla(400, 'La contraseña actual es incorrecta.');
  const nueva = req.body?.nueva;
  const err = validarPassword(nueva);
  if (err) falla(400, err);
  if (verificarPassword(nueva, emp.password_hash)) falla(400, 'La nueva contraseña debe ser distinta a la actual.');
  db.prepare('UPDATE empleados SET password_hash = ?, debe_cambiar_pw = 0 WHERE id = ?').run(hashPassword(nueva), emp.id);
  cerrarSesionesDe(emp.id, req.sesion.tokenHash);
  registrarBitacora(db, { actor: req.usuario, accion: 'cambio_password', entidad: 'empleado', entidadId: emp.id, ip: ipDe(req) });
  res.json({ ok: true });
});

// ---------- Documentos legales y consentimientos ----------
r.get('/documentos', requiere(), (req, res) => {
  const e = empresa();
  res.json({
    version: e.version_documentos,
    aviso_privacidad: rellenar(e.aviso_privacidad, e),
    acuerdo_registro: rellenar(e.acuerdo_registro, e),
    pendientes: documentosPendientes(req.usuario.id),
    aceptados: bd().prepare('SELECT documento, version, fecha FROM consentimientos WHERE empleado_id = ? ORDER BY fecha DESC')
      .all(req.usuario.id),
  });
});

r.post('/consentimientos', requiere(), (req, res) => {
  const db = bd();
  const e = empresa();
  const docs = Array.isArray(req.body?.documentos) ? req.body.documentos : [];
  const validos = docs.filter((d) => ['aviso_privacidad', 'acuerdo_registro'].includes(d));
  if (!validos.length) falla(400, 'Indique los documentos aceptados.');
  transaccion(db, () => {
    for (const d of validos) {
      const ya = db.prepare('SELECT 1 FROM consentimientos WHERE empleado_id = ? AND documento = ? AND version = ?')
        .get(req.usuario.id, d, e.version_documentos);
      if (ya) continue;
      const textoDoc = rellenar(d === 'aviso_privacidad' ? e.aviso_privacidad : e.acuerdo_registro, e);
      db.prepare(`INSERT INTO consentimientos (empleado_id, documento, version, texto_hash, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(req.usuario.id, d, e.version_documentos, sha256(textoDoc), ipDe(req), String(req.headers['user-agent'] || '').slice(0, 300));
      registrarBitacora(db, { actor: req.usuario, accion: 'acepta_documento', entidad: 'consentimiento', detalle: { documento: d, version: e.version_documentos }, ip: ipDe(req) });
    }
  });
  res.json({ ok: true, pendientes: documentosPendientes(req.usuario.id) });
});

export default r;
