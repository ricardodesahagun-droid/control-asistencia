import { Router } from 'express';
import { bd, transaccion } from '../db.js';
import { requiere, filtroVisibles, cerrarSesionesDe } from '../auth.js';
import { hashPassword, validarPassword, registrarBitacora } from '../seguridad.js';
import { texto, numero, opcion, booleano, falla, ipDe } from '../http.js';
import { esFecha, esHora } from '../services/tiempo.js';
import { MODALIDADES } from '../services/geocerca.js';
import { candadoCuenta } from '../demo.js';

const r = Router();
const ROLES = ['admin', 'rrhh', 'supervisor', 'empleado'];
const sinHash = ({ password_hash, intentos_fallidos, ...resto }) => resto;
// El domicilio de teletrabajo y la CURP son datos personales: solo Administrador y RR. HH. los ven.
const sinDomicilio = ({ domicilio_direccion, domicilio_lat, domicilio_lng, domicilio_radio_m, curp, ...resto }) => ({
  ...resto, tiene_domicilio: domicilio_lat != null });

// ======================= EMPLEADOS =======================
r.get('/empleados', requiere('admin', 'rrhh', 'supervisor'), (req, res) => {
  const f = filtroVisibles(req.usuario);
  const filas = bd().prepare(`
    SELECT e.*, c.nombre AS centro_nombre, t.nombre AS turno_nombre,
      (SELECT group_concat(centro_id) FROM supervisor_centros WHERE supervisor_id = e.id) AS centros_supervisa,
      (SELECT COUNT(DISTINCT documento) FROM consentimientos k WHERE k.empleado_id = e.id
         AND k.version = (SELECT version_documentos FROM empresa WHERE id = 1)) AS documentos_aceptados,
      l.creada_en AS llave_creada_en, l.dispositivo AS llave_dispositivo, l.ultimo_uso AS llave_ultimo_uso
    FROM empleados e LEFT JOIN llaves l ON l.empleado_id = e.id LEFT JOIN centros c ON c.id = e.centro_id LEFT JOIN turnos t ON t.id = e.turno_id
    WHERE ${f.sql} ORDER BY e.activo DESC, e.nombre`).all(...f.params);
  const veDomicilio = ['admin', 'rrhh'].includes(req.usuario.rol);
  res.json(filas.map((e) => ({
    ...(veDomicilio ? { ...sinHash(e), tiene_domicilio: e.domicilio_lat != null } : sinDomicilio(sinHash(e))),
    bloqueado: Boolean(e.bloqueado_hasta && Date.parse(e.bloqueado_hasta) > Date.now()),
    centros_supervisa: e.centros_supervisa ? e.centros_supervisa.split(',').map(Number) : [],
  })));
});

function leerEmpleado(b, usuario, esNuevo) {
  const datos = {
    numero: texto(b.numero, { requerido: true, max: 30, nombre: 'número de empleado' }),
    nombre: texto(b.nombre, { requerido: true, max: 120, nombre: 'nombre' }),
    puesto: texto(b.puesto, { max: 80, nombre: 'puesto' }),
    curp: texto(b.curp, { max: 18, nombre: 'CURP' })?.toUpperCase() ?? null,
    rol: opcion(b.rol || 'empleado', ROLES, { nombre: 'rol' }),
    centro_id: numero(b.centro_id, { entero: true, min: 1, nombre: 'centro' }),
    turno_id: numero(b.turno_id, { entero: true, min: 1, nombre: 'turno' }),
    modalidad: opcion(b.modalidad || 'presencial', MODALIDADES, { nombre: 'modalidad' }),
    domicilio_direccion: texto(b.domicilio_direccion, { max: 250, nombre: 'domicilio' }),
    domicilio_lat: numero(b.domicilio_lat, { min: -90, max: 90, nombre: 'latitud del domicilio' }),
    domicilio_lng: numero(b.domicilio_lng, { min: -180, max: 180, nombre: 'longitud del domicilio' }),
    domicilio_radio_m: numero(b.domicilio_radio_m, { entero: true, min: 20, max: 5000, nombre: 'radio del domicilio' }),
  };
  if ((datos.domicilio_lat == null) !== (datos.domicilio_lng == null)) falla(400, 'Marque el domicilio en el mapa.');
  if (datos.modalidad !== 'remoto') {
    // Solo se guarda el domicilio de quien hace teletrabajo
    Object.assign(datos, { domicilio_direccion: null, domicilio_lat: null, domicilio_lng: null, domicilio_radio_m: null });
  } else if (datos.domicilio_lat != null && datos.domicilio_radio_m == null) datos.domicilio_radio_m = 150;
  if (!/^[A-Za-z0-9._-]+$/.test(datos.numero)) falla(400, 'El número de empleado solo admite letras, números, punto, guion y guion bajo.');
  if (datos.curp && !/^[A-Z]{4}\d{6}[HMX][A-Z]{5}[A-Z0-9]\d$/.test(datos.curp)) falla(400, 'La CURP no tiene un formato válido.');
  if (['admin', 'rrhh'].includes(datos.rol) && usuario.rol !== 'admin') falla(403, 'Solo un administrador puede asignar ese rol.');
  if (esNuevo) {
    const err = validarPassword(b.password);
    if (err) falla(400, `Contraseña inicial: ${err}`);
  }
  const db = bd();
  if (datos.centro_id && !db.prepare('SELECT 1 FROM centros WHERE id = ?').get(datos.centro_id)) falla(400, 'El centro no existe.');
  if (datos.turno_id && !db.prepare('SELECT 1 FROM turnos WHERE id = ?').get(datos.turno_id)) falla(400, 'El turno no existe.');
  const centros = Array.isArray(b.centros_supervisa) ? b.centros_supervisa.map(Number).filter(Number.isInteger) : [];
  return { datos, centros };
}

function guardarSupervision(db, id, rol, centros) {
  db.prepare('DELETE FROM supervisor_centros WHERE supervisor_id = ?').run(id);
  if (rol !== 'supervisor') return;
  const ins = db.prepare('INSERT OR IGNORE INTO supervisor_centros (supervisor_id, centro_id) SELECT ?, id FROM centros WHERE id = ?');
  for (const c of centros) ins.run(id, c);
}

r.post('/empleados', requiere('admin', 'rrhh'), (req, res) => {
  const db = bd();
  const { datos, centros } = leerEmpleado(req.body || {}, req.usuario, true);
  const id = transaccion(db, () => {
    if (db.prepare('SELECT 1 FROM empleados WHERE numero = ?').get(datos.numero)) falla(409, 'Ya existe un empleado con ese número.');
    const nuevo = Number(db.prepare(`INSERT INTO empleados (numero, nombre, puesto, curp, rol, centro_id, turno_id, modalidad,
        domicilio_direccion, domicilio_lat, domicilio_lng, domicilio_radio_m, password_hash, debe_cambiar_pw)
      VALUES (:numero, :nombre, :puesto, :curp, :rol, :centro_id, :turno_id, :modalidad,
        :domicilio_direccion, :domicilio_lat, :domicilio_lng, :domicilio_radio_m, :password_hash, 1)`)
      .run({ ...datos, password_hash: hashPassword(req.body.password) }).lastInsertRowid);
    guardarSupervision(db, nuevo, datos.rol, centros);
    registrarBitacora(db, { actor: req.usuario, accion: 'alta_empleado', entidad: 'empleado', entidadId: nuevo, detalle: { ...datos, centros_supervisa: centros }, ip: ipDe(req) });
    return nuevo;
  });
  res.status(201).json({ id });
});

r.put('/empleados/:id', requiere('admin', 'rrhh'), (req, res) => {
  const db = bd();
  const id = numero(req.params.id, { entero: true, requerido: true });
  const antes = db.prepare('SELECT * FROM empleados WHERE id = ?').get(id);
  if (!antes) falla(404, 'Empleado no encontrado.');
  candadoCuenta(id);
  if (['admin', 'rrhh'].includes(antes.rol) && req.usuario.rol !== 'admin') falla(403, 'Solo un administrador puede editar a este usuario.');
  const { datos, centros } = leerEmpleado(req.body || {}, req.usuario, false);
  if (id === req.usuario.id && datos.rol !== antes.rol) falla(400, 'No puede cambiar su propio rol.');
  transaccion(db, () => {
    if (db.prepare('SELECT 1 FROM empleados WHERE numero = ? AND id <> ?').get(datos.numero, id)) falla(409, 'Ya existe un empleado con ese número.');
    db.prepare(`UPDATE empleados SET numero = :numero, nombre = :nombre, puesto = :puesto, curp = :curp, rol = :rol,
      centro_id = :centro_id, turno_id = :turno_id, modalidad = :modalidad, domicilio_direccion = :domicilio_direccion,
      domicilio_lat = :domicilio_lat, domicilio_lng = :domicilio_lng, domicilio_radio_m = :domicilio_radio_m WHERE id = :id`).run({ ...datos, id });
    guardarSupervision(db, id, datos.rol, centros);
    const cambios = {};
    for (const k of Object.keys(datos)) if (antes[k] !== datos[k]) cambios[k] = { antes: antes[k], despues: datos[k] };
    registrarBitacora(db, { actor: req.usuario, accion: 'edicion_empleado', entidad: 'empleado', entidadId: id, detalle: { cambios, centros_supervisa: centros }, ip: ipDe(req) });
    if (cambios.rol) cerrarSesionesDe(id);
  });
  res.json({ ok: true });
});

r.post('/empleados/:id/estatus', requiere('admin', 'rrhh'), (req, res) => {
  const db = bd();
  const id = numero(req.params.id, { entero: true, requerido: true });
  const activo = booleano(req.body?.activo) ? 1 : 0;
  const motivo = texto(req.body?.motivo, { requerido: !activo, max: 300, nombre: 'motivo' });
  if (id === req.usuario.id) falla(400, 'No puede cambiar su propio estatus.');
  const emp = db.prepare('SELECT * FROM empleados WHERE id = ?').get(id);
  if (!emp) falla(404, 'Empleado no encontrado.');
  candadoCuenta(id);
  if (['admin', 'rrhh'].includes(emp.rol) && req.usuario.rol !== 'admin') falla(403, 'Solo un administrador puede hacerlo.');
  transaccion(db, () => {
    db.prepare('UPDATE empleados SET activo = ? WHERE id = ?').run(activo, id);
    if (!activo) cerrarSesionesDe(id);
    registrarBitacora(db, { actor: req.usuario, accion: activo ? 'reactivacion_empleado' : 'baja_empleado', entidad: 'empleado', entidadId: id, detalle: { motivo }, ip: ipDe(req) });
  });
  res.json({ ok: true });
});

r.post('/empleados/:id/restablecer-password', requiere('admin', 'rrhh'), (req, res) => {
  const db = bd();
  const id = numero(req.params.id, { entero: true, requerido: true });
  const emp = db.prepare('SELECT * FROM empleados WHERE id = ?').get(id);
  if (!emp) falla(404, 'Empleado no encontrado.');
  candadoCuenta(id);
  if (['admin', 'rrhh'].includes(emp.rol) && req.usuario.rol !== 'admin') falla(403, 'Solo un administrador puede hacerlo.');
  const err = validarPassword(req.body?.password);
  if (err) falla(400, err);
  transaccion(db, () => {
    db.prepare('UPDATE empleados SET password_hash = ?, debe_cambiar_pw = 1, intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = ?')
      .run(hashPassword(req.body.password), id);
    cerrarSesionesDe(id);
    registrarBitacora(db, { actor: req.usuario, accion: 'restablece_password', entidad: 'empleado', entidadId: id, ip: ipDe(req) });
  });
  res.json({ ok: true });
});

// ======================= CENTROS DE TRABAJO =======================
r.get('/centros', requiere(), (req, res) => {
  const filas = bd().prepare(`SELECT c.*, (SELECT COUNT(*) FROM empleados e WHERE e.centro_id = c.id AND e.activo = 1) AS empleados
    FROM centros c ORDER BY c.activo DESC, c.nombre`).all();
  // Un trabajador solo necesita los datos básicos de los centros
  if (req.usuario.rol === 'empleado') return res.json(filas.filter((c) => c.activo).map(({ id, nombre }) => ({ id, nombre })));
  res.json(filas);
});

function leerCentro(b) {
  return {
    nombre: texto(b.nombre, { requerido: true, max: 120, nombre: 'nombre' }),
    cliente: texto(b.cliente, { max: 120, nombre: 'cliente' }),
    direccion: texto(b.direccion, { max: 250, nombre: 'dirección' }),
    lat: numero(b.lat, { requerido: true, min: -90, max: 90, nombre: 'latitud' }),
    lng: numero(b.lng, { requerido: true, min: -180, max: 180, nombre: 'longitud' }),
    radio_m: numero(b.radio_m ?? 150, { entero: true, min: 20, max: 5000, nombre: 'radio' }),
    activo: b.activo === undefined ? 1 : booleano(b.activo) ? 1 : 0,
  };
}

r.post('/centros', requiere('admin', 'rrhh'), (req, res) => {
  const db = bd();
  const d = leerCentro(req.body || {});
  const id = transaccion(db, () => {
    const nuevo = Number(db.prepare(`INSERT INTO centros (nombre, cliente, direccion, lat, lng, radio_m, activo)
      VALUES (:nombre, :cliente, :direccion, :lat, :lng, :radio_m, :activo)`).run(d).lastInsertRowid);
    registrarBitacora(db, { actor: req.usuario, accion: 'alta_centro', entidad: 'centro', entidadId: nuevo, detalle: d, ip: ipDe(req) });
    return nuevo;
  });
  res.status(201).json({ id });
});

r.put('/centros/:id', requiere('admin', 'rrhh'), (req, res) => {
  const db = bd();
  const id = numero(req.params.id, { entero: true, requerido: true });
  const antes = db.prepare('SELECT * FROM centros WHERE id = ?').get(id);
  if (!antes) falla(404, 'Centro no encontrado.');
  const d = leerCentro(req.body || {});
  transaccion(db, () => {
    db.prepare(`UPDATE centros SET nombre = :nombre, cliente = :cliente, direccion = :direccion, lat = :lat, lng = :lng,
      radio_m = :radio_m, activo = :activo WHERE id = :id`).run({ ...d, id });
    const cambios = {};
    for (const k of Object.keys(d)) if (antes[k] !== d[k]) cambios[k] = { antes: antes[k], despues: d[k] };
    registrarBitacora(db, { actor: req.usuario, accion: 'edicion_centro', entidad: 'centro', entidadId: id, detalle: cambios, ip: ipDe(req) });
  });
  res.json({ ok: true });
});

// ======================= TURNOS =======================
r.get('/turnos', requiere('admin', 'rrhh', 'supervisor'), (req, res) => {
  res.json(bd().prepare(`SELECT t.*, (SELECT COUNT(*) FROM empleados e WHERE e.turno_id = t.id AND e.activo = 1) AS empleados
    FROM turnos t ORDER BY t.activo DESC, t.nombre`).all());
});

function leerTurno(b) {
  const d = {
    nombre: texto(b.nombre, { requerido: true, max: 80, nombre: 'nombre' }),
    hora_inicio: b.hora_inicio,
    horas: numero(b.horas, { requerido: true, min: 1, max: 24, nombre: 'duración' }),
    tipo: opcion(b.tipo || 'semanal', ['semanal', 'ciclico'], { nombre: 'tipo' }),
    dias: typeof b.dias === 'string' && /^[01]{7}$/.test(b.dias) ? b.dias : '1111100',
    dias_trabajo: numero(b.dias_trabajo ?? 1, { entero: true, min: 1, max: 30, nombre: 'días de trabajo' }),
    dias_descanso: numero(b.dias_descanso ?? 1, { entero: true, min: 0, max: 30, nombre: 'días de descanso' }),
    fecha_ciclo: b.fecha_ciclo || null,
    activo: b.activo === undefined ? 1 : booleano(b.activo) ? 1 : 0,
  };
  if (!esHora(d.hora_inicio)) falla(400, 'La hora de inicio no es válida (HH:MM).');
  if (d.tipo === 'ciclico' && !esFecha(d.fecha_ciclo)) falla(400, 'Indique la fecha de inicio del ciclo.');
  if (d.tipo === 'semanal' && d.dias === '0000000') falla(400, 'Seleccione al menos un día laboral.');
  return d;
}

r.post('/turnos', requiere('admin', 'rrhh'), (req, res) => {
  const db = bd();
  const d = leerTurno(req.body || {});
  const id = transaccion(db, () => {
    const nuevo = Number(db.prepare(`INSERT INTO turnos (nombre, hora_inicio, horas, tipo, dias, dias_trabajo, dias_descanso, fecha_ciclo, activo)
      VALUES (:nombre, :hora_inicio, :horas, :tipo, :dias, :dias_trabajo, :dias_descanso, :fecha_ciclo, :activo)`).run(d).lastInsertRowid);
    registrarBitacora(db, { actor: req.usuario, accion: 'alta_turno', entidad: 'turno', entidadId: nuevo, detalle: d, ip: ipDe(req) });
    return nuevo;
  });
  res.status(201).json({ id });
});

r.put('/turnos/:id', requiere('admin', 'rrhh'), (req, res) => {
  const db = bd();
  const id = numero(req.params.id, { entero: true, requerido: true });
  const antes = db.prepare('SELECT * FROM turnos WHERE id = ?').get(id);
  if (!antes) falla(404, 'Turno no encontrado.');
  const d = leerTurno(req.body || {});
  transaccion(db, () => {
    db.prepare(`UPDATE turnos SET nombre = :nombre, hora_inicio = :hora_inicio, horas = :horas, tipo = :tipo, dias = :dias,
      dias_trabajo = :dias_trabajo, dias_descanso = :dias_descanso, fecha_ciclo = :fecha_ciclo, activo = :activo WHERE id = :id`).run({ ...d, id });
    const cambios = {};
    for (const k of Object.keys(d)) if (antes[k] !== d[k]) cambios[k] = { antes: antes[k], despues: d[k] };
    registrarBitacora(db, { actor: req.usuario, accion: 'edicion_turno', entidad: 'turno', entidadId: id, detalle: cambios, ip: ipDe(req) });
  });
  res.json({ ok: true });
});

export default r;
