import { Router } from 'express';
import { bd, transaccion } from '../db.js';
import { requiere, filtroVisibles, cerrarSesionesDe } from '../auth.js';
import { hashPassword, validarPassword, registrarBitacora } from '../seguridad.js';
import { texto, numero, opcion, booleano, falla, ipDe } from '../http.js';
import { esFecha, esHora, hoyLocal, sumarDias } from '../services/tiempo.js';
import { empresa } from './auth.js';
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
      l.creada_en AS llave_creada_en, l.dispositivo AS llave_dispositivo, l.ultimo_uso AS llave_ultimo_uso,
      (SELECT ultimo_dia FROM bajas b WHERE b.empleado_id = e.id AND b.reingreso IS NULL ORDER BY b.id DESC LIMIT 1) AS ultimo_dia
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
    // Nombre, CURP y puesto son los datos del trabajador que piden las disposiciones de la STPS (Cuarta)
    puesto: texto(b.puesto, { requerido: true, max: 80, nombre: 'puesto' }),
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

/**
 * Guarda desde qué fecha aplica el turno asignado. Así, reasignar un turno no cambia el cálculo de los días anteriores.
 * La primera vez que cambia, se guarda también el turno anterior como vigente desde siempre.
 */
function asignarTurno(db, empleadoId, turnoAnterior, turnoNuevo, desde, actorId) {
  const ultima = db.prepare('SELECT * FROM asignaciones_turno WHERE empleado_id = ? ORDER BY desde DESC LIMIT 1').get(empleadoId);
  if (!ultima) {
    if (desde === '0000-01-01') {
      db.prepare('INSERT INTO asignaciones_turno (empleado_id, turno_id, desde, creado_por) VALUES (?, ?, ?, ?)').run(empleadoId, turnoNuevo, desde, actorId);
      return;
    }
    db.prepare(`INSERT INTO asignaciones_turno (empleado_id, turno_id, desde, creado_por) VALUES (?, ?, '0000-01-01', ?)`).run(empleadoId, turnoAnterior, actorId);
  } else if (desde < ultima.desde) {
    falla(400, `El cambio de turno no puede aplicar antes del ${ultima.desde}, fecha del último cambio.`);
  }
  db.prepare(`INSERT INTO asignaciones_turno (empleado_id, turno_id, desde, creado_por) VALUES (?, ?, ?, ?)
    ON CONFLICT (empleado_id, desde) DO UPDATE SET turno_id = excluded.turno_id, creado_por = excluded.creado_por`).run(empleadoId, turnoNuevo, desde, actorId);
}

/** Fecha desde la que aplica un cambio (hoy si no se indica). Se permite hasta 31 días atrás, para registrar cambios tardíos. */
function fechaCambio(v, nombre) {
  const hoy = hoyLocal(empresa().zona_horaria);
  if (v === undefined || v === null || v === '') return hoy;
  if (!esFecha(v)) falla(400, `La fecha ${nombre} no es válida.`);
  if (v > hoy) falla(400, `La fecha ${nombre} no puede ser futura.`);
  if (v < sumarDias(hoy, -31)) falla(400, `La fecha ${nombre} no puede ser de hace más de 31 días.`);
  return v;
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
    asignarTurno(db, nuevo, null, datos.turno_id, '0000-01-01', req.usuario.id);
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
  const turnoCambia = datos.turno_id !== antes.turno_id;
  const turnoDesde = turnoCambia ? fechaCambio(req.body?.turno_desde, 'del cambio de turno') : null;
  transaccion(db, () => {
    if (db.prepare('SELECT 1 FROM empleados WHERE numero = ? AND id <> ?').get(datos.numero, id)) falla(409, 'Ya existe un empleado con ese número.');
    db.prepare(`UPDATE empleados SET numero = :numero, nombre = :nombre, puesto = :puesto, curp = :curp, rol = :rol,
      centro_id = :centro_id, turno_id = :turno_id, modalidad = :modalidad, domicilio_direccion = :domicilio_direccion,
      domicilio_lat = :domicilio_lat, domicilio_lng = :domicilio_lng, domicilio_radio_m = :domicilio_radio_m WHERE id = :id`).run({ ...datos, id });
    guardarSupervision(db, id, datos.rol, centros);
    if (turnoCambia) asignarTurno(db, id, antes.turno_id, datos.turno_id, turnoDesde, req.usuario.id);
    const cambios = {};
    for (const k of Object.keys(datos)) if (antes[k] !== datos[k]) cambios[k] = { antes: antes[k], despues: datos[k] };
    registrarBitacora(db, { actor: req.usuario, accion: 'edicion_empleado', entidad: 'empleado', entidadId: id,
      detalle: { cambios, centros_supervisa: centros, ...(turnoCambia ? { turno_desde: turnoDesde } : {}) }, ip: ipDe(req) });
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
  if (Boolean(activo) === Boolean(emp.activo)) falla(409, activo ? 'El trabajador ya está activo.' : 'El trabajador ya está dado de baja.');
  // Baja: último día laborado (hoy si no se indica). Reactivación: primer día de trabajo (hoy si no se indica).
  // Así los días en que la persona no trabajaba en la empresa no aparecen como faltas.
  const fecha = activo ? fechaCambio(req.body?.reingreso, 'de reingreso') : fechaCambio(req.body?.ultimo_dia, 'del último día de trabajo');
  transaccion(db, () => {
    db.prepare('UPDATE empleados SET activo = ? WHERE id = ?').run(activo, id);
    if (activo) {
      const b = db.prepare('SELECT * FROM bajas WHERE empleado_id = ? AND reingreso IS NULL ORDER BY id DESC LIMIT 1').get(id);
      // Puede ser el mismo día (por ejemplo, si la baja fue un error); antes, nunca.
      if (b && fecha < b.ultimo_dia) falla(400, `El reingreso no puede ser anterior al último día de trabajo (${b.ultimo_dia}).`);
      if (b) db.prepare('UPDATE bajas SET reingreso = ? WHERE id = ?').run(fecha, b.id);
    } else {
      db.prepare('INSERT INTO bajas (empleado_id, ultimo_dia, motivo, creado_por) VALUES (?, ?, ?, ?)').run(id, fecha, motivo, req.usuario.id);
      cerrarSesionesDe(id);
    }
    registrarBitacora(db, { actor: req.usuario, accion: activo ? 'reactivacion_empleado' : 'baja_empleado', entidad: 'empleado', entidadId: id,
      detalle: activo ? { reingreso: fecha } : { motivo, ultimo_dia: fecha }, ip: ipDe(req) });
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

/**
 * Turnos de un rol rotativo, en orden. Deben existir y no ser a su vez un rol; un turno que forma parte de otro rol
 * no puede convertirse en rol.
 */
function leerRotacion(v, idPropio) {
  const db = bd();
  const ids = Array.isArray(v) ? v.map((x) => numero(x, { entero: true, min: 1, nombre: 'turno del rol' })) : [];
  if (ids.length < 2 || ids.length > 8) falla(400, 'El rol rotativo necesita de 2 a 8 turnos en orden.');
  for (const id of ids) {
    const t = db.prepare('SELECT id, rotacion FROM turnos WHERE id = ?').get(id);
    if (!t) falla(400, 'Uno de los turnos del rol no existe.');
    if (t.rotacion || id === idPropio) falla(400, 'Un rol rotativo solo puede alternar turnos normales, no otros roles.');
  }
  if (idPropio) {
    const usado = db.prepare('SELECT nombre, rotacion FROM turnos WHERE rotacion IS NOT NULL AND id <> ?').all(idPropio)
      .find((t) => JSON.parse(t.rotacion).includes(idPropio));
    if (usado) falla(400, `Este turno forma parte del rol «${usado.nombre}»: no puede convertirse en rol.`);
  }
  return JSON.stringify(ids);
}

function leerTurno(b, idPropio = null) {
  // El rol rotativo se guarda como turno semanal con la lista de turnos que alterna; su horario es el del turno que toca.
  const esRol = b.tipo === 'rol';
  const d = {
    nombre: texto(b.nombre, { requerido: true, max: 80, nombre: 'nombre' }),
    flexible: !esRol && booleano(b.flexible) ? 1 : 0,
    hora_inicio: esRol || (booleano(b.flexible) && !b.hora_inicio) ? '00:00' : b.hora_inicio,
    horas: esRol ? 8 : numero(b.horas, { requerido: true, min: 1, max: 24, nombre: 'duración' }),
    descanso_min: esRol ? 0 : numero(b.descanso_min ?? 0, { entero: true, min: 0, max: 240, nombre: 'tiempo de comida o descanso' }),
    tipo: esRol ? 'semanal' : opcion(b.tipo || 'semanal', ['semanal', 'ciclico'], { nombre: 'tipo' }),
    rotacion: esRol ? leerRotacion(b.rotacion, idPropio) : null,
    rotacion_semanas: esRol ? numero(b.rotacion_semanas ?? 1, { entero: true, min: 1, max: 8, nombre: 'semanas en cada turno' }) : null,
    dias: typeof b.dias === 'string' && /^[01]{7}$/.test(b.dias) ? b.dias : '1111100',
    dias_trabajo: numero(b.dias_trabajo ?? 1, { entero: true, min: 1, max: 30, nombre: 'días de trabajo' }),
    dias_descanso: numero(b.dias_descanso ?? 1, { entero: true, min: 0, max: 30, nombre: 'días de descanso' }),
    fecha_ciclo: b.tipo === 'ciclico' || esRol ? b.fecha_ciclo || null : null,
    activo: b.activo === undefined ? 1 : booleano(b.activo) ? 1 : 0,
  };
  if (!esHora(d.hora_inicio)) falla(400, 'La hora de inicio no es válida (HH:MM).');
  if (d.tipo === 'ciclico' && !esFecha(d.fecha_ciclo)) falla(400, 'Indique la fecha de inicio del ciclo.');
  if (esRol && !esFecha(d.fecha_ciclo)) falla(400, 'Indique la fecha en que inicia la rotación.');
  if (d.tipo === 'semanal' && d.dias === '0000000') falla(400, 'Seleccione al menos un día laboral.');
  if (d.descanso_min >= d.horas * 60) falla(400, 'El tiempo de comida o descanso debe ser menor que la duración del turno.');
  return d;
}

const CAMPOS_HORARIO = ['flexible', 'hora_inicio', 'horas', 'descanso_min', 'tipo', 'dias', 'dias_trabajo', 'dias_descanso', 'fecha_ciclo',
  'rotacion', 'rotacion_semanas'];

/**
 * Guarda el horario nuevo de un turno con la fecha desde la que aplica. Los días anteriores se siguen calculando
 * con el horario que tenían. La primera vez, se guarda también el horario anterior como vigente desde siempre.
 */
function guardarVersionTurno(db, antes, d, desde) {
  const ins = db.prepare(`INSERT INTO turno_versiones (turno_id, desde, flexible, hora_inicio, horas, descanso_min, tipo, dias, dias_trabajo, dias_descanso, fecha_ciclo,
      rotacion, rotacion_semanas)
    VALUES (:turno_id, :desde, :flexible, :hora_inicio, :horas, :descanso_min, :tipo, :dias, :dias_trabajo, :dias_descanso, :fecha_ciclo,
      :rotacion, :rotacion_semanas)
    ON CONFLICT (turno_id, desde) DO UPDATE SET flexible = excluded.flexible, hora_inicio = excluded.hora_inicio, horas = excluded.horas, descanso_min = excluded.descanso_min,
      tipo = excluded.tipo, dias = excluded.dias, dias_trabajo = excluded.dias_trabajo, dias_descanso = excluded.dias_descanso, fecha_ciclo = excluded.fecha_ciclo,
      rotacion = excluded.rotacion, rotacion_semanas = excluded.rotacion_semanas`);
  const horario = (t) => Object.fromEntries(CAMPOS_HORARIO.map((k) => [k, t[k] ?? null]));
  const ultima = db.prepare('SELECT desde FROM turno_versiones WHERE turno_id = ? ORDER BY desde DESC LIMIT 1').get(antes.id);
  if (!ultima) ins.run({ turno_id: antes.id, desde: '0000-01-01', ...horario(antes) });
  else if (desde < ultima.desde) falla(400, `El cambio de horario no puede aplicar antes del ${ultima.desde}, fecha del último cambio.`);
  ins.run({ turno_id: antes.id, desde, ...horario(d) });
}

r.post('/turnos', requiere('admin', 'rrhh'), (req, res) => {
  const db = bd();
  const d = leerTurno(req.body || {});
  const id = transaccion(db, () => {
    const nuevo = Number(db.prepare(`INSERT INTO turnos (nombre, flexible, hora_inicio, horas, descanso_min, tipo, dias, dias_trabajo, dias_descanso, fecha_ciclo, rotacion, rotacion_semanas, activo)
      VALUES (:nombre, :flexible, :hora_inicio, :horas, :descanso_min, :tipo, :dias, :dias_trabajo, :dias_descanso, :fecha_ciclo, :rotacion, :rotacion_semanas, :activo)`).run(d).lastInsertRowid);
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
  const d = leerTurno(req.body || {}, id);
  // Solo cuentan los campos que usa el tipo de turno (un turno semanal ignora los del ciclo, y al revés)
  const ignorar = d.rotacion
    ? (antes.rotacion ? ['flexible', 'hora_inicio', 'horas', 'descanso_min', 'dias', 'dias_trabajo', 'dias_descanso'] : [])
    : [...(d.tipo === 'ciclico' ? ['dias'] : ['dias_trabajo', 'dias_descanso', 'fecha_ciclo']), ...(d.flexible && antes.flexible ? ['hora_inicio'] : []),
      ...(antes.rotacion ? [] : ['rotacion', 'rotacion_semanas'])];
  const horarioCambia = antes.tipo !== d.tipo || CAMPOS_HORARIO.some((k) => !ignorar.includes(k) && String(antes[k] ?? '') !== String(d[k] ?? ''));
  const desde = horarioCambia ? fechaCambio(req.body?.desde, 'del cambio de horario') : null;
  transaccion(db, () => {
    if (horarioCambia) guardarVersionTurno(db, antes, d, desde);
    db.prepare(`UPDATE turnos SET nombre = :nombre, flexible = :flexible, hora_inicio = :hora_inicio, horas = :horas, descanso_min = :descanso_min, tipo = :tipo, dias = :dias,
      dias_trabajo = :dias_trabajo, dias_descanso = :dias_descanso, fecha_ciclo = :fecha_ciclo, rotacion = :rotacion, rotacion_semanas = :rotacion_semanas,
      activo = :activo WHERE id = :id`).run({ ...d, id });
    const cambios = {};
    for (const k of Object.keys(d)) if (antes[k] !== d[k]) cambios[k] = { antes: antes[k], despues: d[k] };
    registrarBitacora(db, { actor: req.usuario, accion: 'edicion_turno', entidad: 'turno', entidadId: id,
      detalle: { ...cambios, ...(horarioCambia ? { horario_desde: desde } : {}) }, ip: ipDe(req) });
  });
  res.json({ ok: true });
});

export default r;
