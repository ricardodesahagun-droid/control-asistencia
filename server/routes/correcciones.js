import { Router } from 'express';
import { bd, transaccion } from '../db.js';
import { requiere, filtroVisibles, puedeVerEmpleado } from '../auth.js';
import { insertarChecada, registrarBitacora } from '../seguridad.js';
import { texto, numero, opcion, booleano, falla, ipDe } from '../http.js';
import { localAUtc, esFecha, esHora, partesLocales } from '../services/tiempo.js';
import { empresa } from './auth.js';
import { conLocal } from './checadas.js';

const r = Router();
const STAFF = ['admin', 'rrhh', 'supervisor'];

function horaEfectiva(db, checadaId) {
  const c = db.prepare('SELECT * FROM checadas WHERE id = ?').get(checadaId);
  if (!c) return null;
  const corr = db.prepare(`SELECT valor_nuevo FROM correcciones WHERE checada_id = ? AND estatus = 'aprobada' AND tipo = 'modificar'
    ORDER BY resuelto_en DESC, id DESC LIMIT 1`).get(checadaId);
  return { checada: c, efectiva: corr?.valor_nuevo || c.fecha_hora };
}

// ---------- Solicitar corrección ----------
r.post('/correcciones', requiere(), (req, res) => {
  const db = bd();
  const e = empresa();
  const u = req.usuario;
  const b = req.body || {};
  const tipo = opcion(b.tipo, ['modificar', 'agregar', 'anular'], { nombre: 'tipo de corrección' });
  const motivo = texto(b.motivo, { requerido: true, min: 10, max: 500, nombre: 'motivo' });
  let empleadoId = STAFF.includes(u.rol) && b.empleado_id ? numero(b.empleado_id, { entero: true }) : u.id;
  if (empleadoId !== u.id) puedeVerEmpleado(u, empleadoId);

  let checadaId = null;
  let tipoChecada = null;
  let valorOriginal = null;
  let valorNuevo = null;

  if (tipo !== 'agregar') {
    checadaId = numero(b.checada_id, { requerido: true, entero: true, nombre: 'registro' });
    const ef = horaEfectiva(db, checadaId);
    if (!ef || ef.checada.empleado_id !== empleadoId) falla(404, 'Registro no encontrado.');
    tipoChecada = ef.checada.tipo;
    valorOriginal = ef.efectiva;
    const anulada = db.prepare(`SELECT 1 FROM correcciones WHERE checada_id = ? AND tipo = 'anular' AND estatus = 'aprobada'`).get(checadaId);
    if (anulada) falla(409, 'El registro ya fue anulado.');
    const pendiente = db.prepare(`SELECT 1 FROM correcciones WHERE checada_id = ? AND estatus = 'pendiente'`).get(checadaId);
    if (pendiente) falla(409, 'Ya existe una solicitud pendiente para ese registro.');
  } else {
    tipoChecada = opcion(b.tipo_checada, ['entrada', 'salida'], { nombre: 'tipo de registro' });
  }
  if (tipo !== 'anular') {
    if (!esFecha(b.fecha) || !esHora(b.hora)) falla(400, 'Indique fecha y hora válidas.');
    const d = localAUtc(b.fecha, b.hora, e.zona_horaria);
    if (d.getTime() > Date.now()) falla(400, 'La fecha y hora no pueden estar en el futuro.');
    if (Date.now() - d.getTime() > 400 * 86400000) falla(400, 'La fecha es demasiado antigua.');
    valorNuevo = d.toISOString();
    if (valorNuevo === valorOriginal) falla(400, 'La nueva hora es igual a la registrada.');
  }

  const id = transaccion(db, () => {
    const nuevo = Number(db.prepare(`INSERT INTO correcciones (empleado_id, tipo, checada_id, tipo_checada, valor_original, valor_nuevo, motivo, solicitado_por)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(empleadoId, tipo, checadaId, tipoChecada, valorOriginal, valorNuevo, motivo, u.id).lastInsertRowid);
    registrarBitacora(db, { actor: u, accion: 'solicita_correccion', entidad: 'correccion', entidadId: nuevo,
      detalle: { empleado_id: empleadoId, tipo, checada_id: checadaId, tipo_checada: tipoChecada, valor_original: valorOriginal, valor_nuevo: valorNuevo, motivo }, ip: ipDe(req) });
    return nuevo;
  });
  res.status(201).json({ id });
});

// ---------- Listar ----------
r.get('/correcciones', requiere(...STAFF), (req, res) => {
  const e = empresa();
  const f = filtroVisibles(req.usuario);
  const estatus = ['pendiente', 'aprobada', 'rechazada'].includes(req.query.estatus) ? req.query.estatus : null;
  const filas = bd().prepare(`
    SELECT r.*, e.numero AS empleado_numero, e.nombre AS empleado_nombre, c.nombre AS centro_nombre,
      s.nombre AS solicitado_por_nombre, a.nombre AS resuelto_por_nombre
    FROM correcciones r JOIN empleados e ON e.id = r.empleado_id
    LEFT JOIN centros c ON c.id = e.centro_id
    LEFT JOIN empleados s ON s.id = r.solicitado_por LEFT JOIN empleados a ON a.id = r.resuelto_por
    WHERE ${f.sql} ${estatus ? 'AND r.estatus = ?' : ''}
    ORDER BY CASE r.estatus WHEN 'pendiente' THEN 0 ELSE 1 END, r.solicitado_en DESC LIMIT 500`)
    .all(...f.params, ...(estatus ? [estatus] : []));
  res.json(filas.map((c) => ({ ...conLocal(c, e.zona_horaria), solicitado_local: fmtLocal(c.solicitado_en, e), resuelto_local: fmtLocal(c.resuelto_en, e) })));
});

const fmtLocal = (v, e) => (v ? (({ fecha, hora }) => `${fecha} ${hora}`)(partesLocales(v, e.zona_horaria)) : null);

// ---------- Resolver ----------
r.post('/correcciones/:id/resolver', requiere(...STAFF), (req, res) => {
  const db = bd();
  const u = req.usuario;
  const id = numero(req.params.id, { entero: true, requerido: true });
  const aprobar = booleano(req.body?.aprobar);
  const comentario = texto(req.body?.comentario, { requerido: !aprobar, max: 500, nombre: 'comentario' });
  const c = db.prepare('SELECT * FROM correcciones WHERE id = ?').get(id);
  if (!c) falla(404, 'Solicitud no encontrada.');
  puedeVerEmpleado(u, c.empleado_id);
  if (c.empleado_id === u.id) falla(403, 'No puede resolver correcciones de sus propios registros.');
  // Control dual: quien solicita una corrección no puede ser quien la autoriza
  if (c.solicitado_por === u.id) falla(403, 'No puede resolver una corrección que usted solicitó. Debe autorizarla otra persona.');
  if (c.estatus !== 'pendiente') falla(409, 'La solicitud ya fue resuelta.');

  transaccion(db, () => {
    const ahora = new Date().toISOString();
    let checadaId = c.checada_id;
    if (aprobar && c.tipo === 'agregar') {
      const emp = db.prepare('SELECT centro_id FROM empleados WHERE id = ?').get(c.empleado_id);
      checadaId = insertarChecada(db, {
        empleado_id: c.empleado_id, tipo: c.tipo_checada, fecha_hora: c.valor_nuevo, origen: 'correccion',
        centro_id: emp?.centro_id ?? null, ip: ipDe(req), user_agent: String(req.headers['user-agent'] || '').slice(0, 300),
        registrado_por: u.id, correccion_id: c.id,
      });
    }
    db.prepare(`UPDATE correcciones SET estatus = ?, resuelto_por = ?, resuelto_en = ?, comentario = ?, checada_id = ? WHERE id = ?`)
      .run(aprobar ? 'aprobada' : 'rechazada', u.id, ahora, comentario, checadaId, id);
    registrarBitacora(db, { actor: u, accion: aprobar ? 'aprueba_correccion' : 'rechaza_correccion', entidad: 'correccion', entidadId: id,
      detalle: { empleado_id: c.empleado_id, tipo: c.tipo, checada_id: checadaId, valor_original: c.valor_original, valor_nuevo: c.valor_nuevo, comentario }, ip: ipDe(req) });
  });
  res.json({ ok: true });
});

// ======================= INCIDENCIAS JUSTIFICADAS =======================
// Comisión y falla técnica las mencionan las disposiciones de la STPS como incidencias que deben registrarse.
export const TIPOS_INC = ['permiso', 'vacaciones', 'incapacidad', 'falta_justificada', 'descanso', 'comision', 'falla_tecnica', 'otro'];

r.get('/incidencias', requiere(...STAFF), (req, res) => {
  const f = filtroVisibles(req.usuario);
  const desde = esFecha(req.query.desde) ? req.query.desde : '0000-01-01';
  const hasta = esFecha(req.query.hasta) ? req.query.hasta : '9999-12-31';
  res.json(bd().prepare(`SELECT i.*, e.numero AS empleado_numero, e.nombre AS empleado_nombre, k.nombre AS creado_por_nombre
    FROM incidencias i JOIN empleados e ON e.id = i.empleado_id LEFT JOIN empleados k ON k.id = i.creado_por
    WHERE ${f.sql} AND i.fecha_fin >= ? AND i.fecha_inicio <= ? ORDER BY i.fecha_inicio DESC LIMIT 500`).all(...f.params, desde, hasta));
});

r.post('/incidencias', requiere(...STAFF), (req, res) => {
  const db = bd();
  const b = req.body || {};
  const empleadoId = numero(b.empleado_id, { requerido: true, entero: true, nombre: 'empleado' });
  puedeVerEmpleado(req.usuario, empleadoId);
  const d = {
    empleado_id: empleadoId,
    tipo: opcion(b.tipo, TIPOS_INC, { nombre: 'tipo' }),
    fecha_inicio: b.fecha_inicio,
    fecha_fin: b.fecha_fin || b.fecha_inicio,
    motivo: texto(b.motivo, { requerido: true, max: 500, nombre: 'motivo' }),
    creado_por: req.usuario.id,
  };
  if (!esFecha(d.fecha_inicio) || !esFecha(d.fecha_fin) || d.fecha_fin < d.fecha_inicio) falla(400, 'Fechas no válidas.');
  const id = transaccion(db, () => {
    const nuevo = Number(db.prepare(`INSERT INTO incidencias (empleado_id, tipo, fecha_inicio, fecha_fin, motivo, creado_por)
      VALUES (:empleado_id, :tipo, :fecha_inicio, :fecha_fin, :motivo, :creado_por)`).run(d).lastInsertRowid);
    registrarBitacora(db, { actor: req.usuario, accion: 'alta_incidencia', entidad: 'incidencia', entidadId: nuevo, detalle: d, ip: ipDe(req) });
    return nuevo;
  });
  res.status(201).json({ id });
});

r.post('/incidencias/:id/cancelar', requiere('admin', 'rrhh'), (req, res) => {
  const db = bd();
  const id = numero(req.params.id, { entero: true, requerido: true });
  const motivo = texto(req.body?.motivo, { requerido: true, max: 300, nombre: 'motivo' });
  const i = db.prepare('SELECT * FROM incidencias WHERE id = ?').get(id);
  if (!i || i.cancelada) falla(404, 'Incidencia no encontrada.');
  transaccion(db, () => {
    db.prepare('UPDATE incidencias SET cancelada = 1 WHERE id = ?').run(id);
    registrarBitacora(db, { actor: req.usuario, accion: 'cancela_incidencia', entidad: 'incidencia', entidadId: id, detalle: { motivo }, ip: ipDe(req) });
  });
  res.json({ ok: true });
});

export default r;
