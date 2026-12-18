import { Router } from 'express';
import { bd, transaccion } from '../db.js';
import { requiere } from '../auth.js';
import { insertarChecada, registrarBitacora } from '../seguridad.js';
import { numero, opcion, falla, ipDe } from '../http.js';
import { evaluarRegistro, zonaDomicilio } from '../services/geocerca.js';
import { calcularJornadas, cargarProgramacion } from '../services/jornada.js';
import { partesLocales, sumarDias, hoyLocal, esFecha } from '../services/tiempo.js';
import { empresa, documentosPendientes } from './auth.js';
import { exigencias, llaveDe, verificarIdentidad, guardarIdentidad } from './identidad.js';

const r = Router();

function ultimaChecada(db, empleadoId) {
  return db.prepare(`SELECT c.*, COALESCE(ce.nombre, CASE c.lugar WHEN 'ruta' THEN 'En ruta' WHEN 'domicilio' THEN 'Home office' END) AS centro_nombre FROM checadas c LEFT JOIN centros ce ON ce.id = c.centro_id
    WHERE c.empleado_id = ? AND NOT EXISTS (SELECT 1 FROM correcciones r WHERE r.checada_id = c.id AND r.tipo = 'anular' AND r.estatus = 'aprobada')
    ORDER BY c.fecha_hora DESC, c.id DESC LIMIT 1`).get(empleadoId);
}

/** Estado para la pantalla de checado */
r.get('/checar/estado', requiere(), (req, res) => {
  const db = bd();
  const e = empresa();
  const u = req.usuario;
  const ultima = ultimaChecada(db, u.id);
  const centro = u.centro_id ? db.prepare('SELECT id, nombre, cliente, direccion, lat, lng, radio_m FROM centros WHERE id = ?').get(u.centro_id) : null;
  const emp = db.prepare('SELECT id, numero, modalidad, domicilio_lat, domicilio_lng, domicilio_radio_m FROM empleados WHERE id = ?').get(u.id);
  const modalidad = emp.modalidad;
  // Zona que el celular usa para mostrar si está dentro: su centro, su domicilio (home office) o ninguna (en ruta).
  const zona = modalidad === 'presencial' ? centro : modalidad === 'remoto' ? zonaDomicilio(emp) : null;
  const hoy = hoyLocal(e.zona_horaria);
  // El turno de hoy, con su horario vigente; en un rol rotativo, el turno que toca esta semana
  const t = cargarProgramacion(db, [u.id]).turnoDe({ id: u.id, turno_id: u.turno_id }, hoy);
  const turno = t ? { nombre: t.nombre, flexible: t.flexible, hora_inicio: t.hora_inicio, horas: t.horas } : null;
  const recientes = db.prepare(`SELECT c.id, c.tipo, c.fecha_hora, c.dentro_geocerca, c.origen, c.lugar, c.contingencia, COALESCE(ce.nombre, CASE c.lugar WHEN 'ruta' THEN 'En ruta' WHEN 'domicilio' THEN 'Home office' END) AS centro
     FROM checadas c LEFT JOIN centros ce ON ce.id = c.centro_id WHERE c.empleado_id = ? ORDER BY c.fecha_hora DESC LIMIT 6`).all(u.id);
  res.json({
    hora_servidor: new Date().toISOString(),
    empleado_id: u.id,
    hoy,
    siguiente: ultima?.tipo === 'entrada' ? 'salida' : 'entrada',
    ultima: ultima && { tipo: ultima.tipo, fecha_hora: ultima.fecha_hora, centro: ultima.centro_nombre, ...partesLocales(ultima.fecha_hora, e.zona_horaria) },
    centro,
    modalidad,
    zona,
    // Lugares donde un trabajador en ruta o remoto también puede checar "en sitio"
    centros_activos: modalidad === 'presencial' ? [] : db.prepare('SELECT id, nombre, lat, lng, radio_m FROM centros WHERE activo = 1').all(),
    turno,
    exigir_geocerca: Boolean(e.exigir_geocerca),
    // ¿Este trabajador debe enviar su ubicación? Si no, puede registrar aunque el GPS no responda (por ejemplo, en una computadora).
    ubicacion_obligatoria: zonaObligatoria(e, emp),
    permitir_contingencia: Boolean(e.permitir_contingencia),
    dias_contingencia: DIAS_CONTINGENCIA,
    precision_max_m: e.precision_max_m,
    // Verificación de identidad que pide la empresa para esta modalidad
    exige: exigencias(e, modalidad),
    tiene_llave: Boolean(llaveDe(u.id)),
    documentosPendientes: documentosPendientes(u.id),
    recientes: recientes.map((c) => ({ ...c, ...partesLocales(c.fecha_hora, e.zona_horaria) })),
  });
});

/** ¿La empresa exige que este trabajador esté dentro de una zona (y por lo tanto, que envíe su ubicación)? */
function zonaObligatoria(e, emp) {
  const modalidad = emp.modalidad || 'presencial';
  return Boolean(e.exigir_geocerca) && modalidad !== 'ruta' && (modalidad === 'presencial' || Boolean(zonaDomicilio(emp)));
}

/** Lee la ubicación del registro. Solo es obligatoria si la empresa exige la zona permitida. */
function leerUbicacion(b, obligatoria) {
  const hay = b.lat != null && b.lat !== '' && b.lng != null && b.lng !== '';
  if (!hay && !obligatoria) return null;
  return {
    lat: numero(b.lat, { requerido: true, min: -90, max: 90, nombre: 'latitud' }),
    lng: numero(b.lng, { requerido: true, min: -180, max: 180, nombre: 'longitud' }),
    precision: numero(b.precision, { min: 0, max: 100000, nombre: 'precisión' }),
  };
}

const SIN_UBICACION = { lugar: null, centro: null, zona: null, distancia: null, dentro: null };

/** Registrar entrada o salida */
r.post('/checar', requiere(), (req, res) => {
  const db = bd();
  const e = empresa();
  const u = req.usuario;
  const b = req.body || {};
  const tipo = opcion(b.tipo, ['entrada', 'salida'], { nombre: 'tipo de registro' });
  // Identificador que pone el celular: si la respuesta se pierde y el registro se guarda sin conexión con el mismo
  // identificador, el envío posterior lo reconoce y no lo duplica.
  const idCliente = typeof b.id_cliente === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(b.id_cliente) ? b.id_cliente : null;

  if (documentosPendientes(u.id).length) falla(403, 'Debe aceptar el aviso de privacidad y el acuerdo de registro antes de checar.');
  if (idCliente && bd().prepare('SELECT 1 FROM checadas WHERE empleado_id = ? AND id_cliente = ?').get(u.id, idCliente)) {
    falla(409, 'Este registro ya se había guardado.');
  }

  const centros = db.prepare('SELECT * FROM centros WHERE activo = 1').all();
  const emp = db.prepare('SELECT * FROM empleados WHERE id = ?').get(u.id);
  const obligatoria = zonaObligatoria(e, emp);
  const pos = leerUbicacion(b, obligatoria);
  const ub = pos ? evaluarRegistro(emp, centros, pos.lat, pos.lng) : SIN_UBICACION;
  const precision = pos?.precision ?? null;
  const precisionMala = precision != null && precision > e.precision_max_m;

  // La geocerca obligatoria solo aplica a quien tiene una zona definida (centro o domicilio); a choferes en ruta, nunca.
  // Home office sin domicilio marcado: solo se guarda la ubicación.
  if (obligatoria) {
    if (precisionMala) falla(422, `La precisión del GPS es baja (±${Math.round(precision)} m). Salga a un lugar abierto y vuelva a intentar.`);
    if (ub.dentro === false) {
      falla(422, `Está a ${Math.round(ub.distancia)} m de ${ub.zona.nombre}. Debe estar dentro de la zona permitida (${ub.zona.radio_m} m).`);
    }
    if (emp.modalidad === 'presencial' && !ub.centro) falla(422, 'No hay centros de trabajo configurados.');
  }

  // Al final de las validaciones: la llave consume su reto, así que solo se verifica si todo lo demás está bien.
  const identidad = verificarIdentidad(req, e, emp.modalidad || 'presencial');

  const resultado = transaccion(db, () => {
    const ultima = ultimaChecada(db, u.id);
    if (ultima && Date.now() - Date.parse(ultima.fecha_hora) < 60000) {
      falla(409, 'Ya registró hace menos de un minuto. Espere antes de volver a intentar.');
    }
    const fechaHora = new Date().toISOString();
    const id = guardar(db, req, { u, tipo, fechaHora, pos, ub, identidad, idCliente });
    return { id, fechaHora };
  });

  const avisos = [];
  if (ub.dentro === false) avisos.push(`Registro fuera de zona: a ${Math.round(ub.distancia)} m de ${ub.zona.nombre}. Su supervisor lo verá en el reporte.`);
  if (pos && emp.modalidad === 'presencial' && !ub.centro) avisos.push('No hay centros de trabajo configurados.');
  if (!pos) avisos.push('Registro sin ubicación.');
  if (precisionMala) avisos.push(`Precisión GPS baja (±${Math.round(precision)} m).`);
  res.status(201).json({
    ok: true,
    id: resultado.id,
    tipo,
    fecha_hora: resultado.fechaHora,
    ...partesLocales(resultado.fechaHora, e.zona_horaria),
    centro: ub.centro?.nombre ?? null,
    lugar: ub.lugar,
    dentro_geocerca: ub.dentro,
    distancia_m: ub.distancia == null ? null : Math.round(ub.distancia),
    verificacion: identidad.verificacion,
    avisos,
  });
});

/** Inserta la checada sellada y su entrada en la bitácora (dentro de una transacción) */
function guardar(db, req, { u, tipo, fechaHora, pos, ub, identidad, contingencia = null, idCliente = null }) {
  const id = insertarChecada(db, {
    empleado_id: u.id, tipo, fecha_hora: fechaHora, origen: 'movil',
    centro_id: ub.centro?.id ?? null, lat: pos?.lat ?? null, lng: pos?.lng ?? null, precision_m: pos?.precision ?? null,
    distancia_m: ub.distancia == null ? null : Math.round(ub.distancia * 10) / 10,
    dentro_geocerca: ub.dentro == null ? null : (ub.dentro ? 1 : 0),
    lugar: ub.lugar,
    verificacion: identidad.verificacion, selfie_sha256: identidad.selfieSha,
    id_cliente: contingencia?.idCliente ?? idCliente,
    ...(contingencia ? { contingencia: 1, hora_dispositivo: contingencia.horaDispositivo, recibido_en: contingencia.recibidoEn } : {}),
    ip: ipDe(req), user_agent: String(req.headers['user-agent'] || '').slice(0, 300), registrado_por: u.id,
  });
  registrarBitacora(db, {
    actor: u, accion: contingencia ? `checada_${tipo}_sin_conexion` : `checada_${tipo}`, entidad: 'checada', entidadId: id,
    detalle: { lugar: ub.lugar, centro: ub.centro?.nombre ?? null, dentro: ub.dentro, distancia_m: ub.distancia && Math.round(ub.distancia),
      ...(pos ? {} : { sin_ubicacion: true }),
      ...(identidad.verificacion ? { verificacion: identidad.verificacion } : {}),
      ...(contingencia ? { hora_registro: fechaHora, hora_dispositivo: contingencia.horaDispositivo, recibido_en: contingencia.recibidoEn } : {}) },
    ip: ipDe(req),
  });
  guardarIdentidad(db, id, u.id, identidad);
  return id;
}

export const DIAS_CONTINGENCIA = 7;

/**
 * Registro alternativo (disposición Séptima de la STPS): el celular guardó el registro sin conexión y lo envía al
 * recuperarla. Se conserva la hora del registro (la del celular, ajustada con su diferencia contra el servidor),
 * la hora sin ajustar del celular y la hora en que llegó. Queda marcado como "sin conexión" en todos los reportes.
 * La llave del celular no puede confirmarse sin conexión; la fotografía sí (si la empresa la pide).
 */
r.post('/checar/contingencia', requiere(), (req, res) => {
  const db = bd();
  const e = empresa();
  const u = req.usuario;
  const b = req.body || {};
  if (!e.permitir_contingencia) falla(403, 'Su empresa no permite registros sin conexión. Pida la corrección de este registro a su supervisor.');
  if (documentosPendientes(u.id).length) falla(403, 'Debe aceptar el aviso de privacidad y el acuerdo de registro antes de checar.', 'DOCUMENTOS');
  const tipo = opcion(b.tipo, ['entrada', 'salida'], { nombre: 'tipo de registro' });
  const idCliente = typeof b.id_cliente === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(b.id_cliente) ? b.id_cliente : falla(400, 'Identificador del registro no válido.');
  const instante = (v, nombre) => {
    const t = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(v) ? Date.parse(v) : NaN;
    if (!Number.isFinite(t)) falla(400, `La ${nombre} no es válida.`);
    return t;
  };
  const estimada = instante(b.hora_registro, 'hora del registro');
  const dispositivo = instante(b.hora_dispositivo, 'hora del celular');
  const ahora = Date.now();

  // Reenvío del mismo registro (por ejemplo, se perdió la respuesta): se contesta con el que ya existe.
  const previo = db.prepare('SELECT id FROM checadas WHERE empleado_id = ? AND id_cliente = ?').get(u.id, idCliente);
  if (previo) return res.json({ ok: true, id: previo.id, duplicado: true });

  if (estimada > ahora + 120000) falla(422, 'La hora del registro está en el futuro. Revise la fecha y hora de su celular y pida una corrección a su supervisor.');
  if (ahora - estimada > DIAS_CONTINGENCIA * 86400000) {
    falla(422, `El registro se guardó sin conexión hace más de ${DIAS_CONTINGENCIA} días. Pida la corrección a su supervisor.`);
  }
  const centros = db.prepare('SELECT * FROM centros WHERE activo = 1').all();
  const emp = db.prepare('SELECT * FROM empleados WHERE id = ?').get(u.id);
  const pos = leerUbicacion(b, false);
  const ub = pos ? evaluarRegistro(emp, centros, pos.lat, pos.lng) : SIN_UBICACION;
  const identidad = verificarIdentidad(req, e, emp.modalidad || 'presencial', { sinLlave: true });
  const fechaHora = new Date(estimada).toISOString();

  const r = transaccion(db, () => {
    // Si ya hay un registro del mismo tipo en ese minuto (por ejemplo, el envío normal sí llegó pero el celular no recibió
    // la respuesta y lo guardó sin conexión), no se duplica.
    const cerca = db.prepare(`SELECT id FROM checadas WHERE empleado_id = ? AND tipo = ? AND fecha_hora BETWEEN ? AND ?`)
      .get(u.id, tipo, new Date(estimada - 60000).toISOString(), new Date(estimada + 60000).toISOString());
    if (cerca) return { id: cerca.id, duplicado: true };
    return { id: guardar(db, req, { u, tipo, fechaHora, pos, ub, identidad,
      contingencia: { horaDispositivo: new Date(dispositivo).toISOString(), recibidoEn: new Date(ahora).toISOString(), idCliente } }) };
  });
  if (r.duplicado) return res.json({ ok: true, id: r.id, duplicado: true });
  const id = r.id;
  res.status(201).json({ ok: true, id, tipo, fecha_hora: fechaHora, ...partesLocales(fechaHora, e.zona_horaria), centro: ub.centro?.nombre ?? null, lugar: ub.lugar });
});

/** Historial del propio trabajador */
r.get('/mis-jornadas', requiere(), (req, res) => {
  const db = bd();
  const e = empresa();
  const hoy = hoyLocal(e.zona_horaria);
  const hasta = esFecha(req.query.hasta) ? req.query.hasta : hoy;
  const desde = esFecha(req.query.desde) ? req.query.desde : sumarDias(hasta, -30);
  if (desde > hasta || sumarDias(desde, 93) < hasta) falla(400, 'Rango de fechas no válido (máximo 93 días).');
  const emp = db.prepare(`SELECT e.*, c.nombre AS centro_nombre FROM empleados e LEFT JOIN centros c ON c.id = e.centro_id WHERE e.id = ?`).get(req.usuario.id);
  const filas = calcularJornadas(db, { empresa: e, empleados: [emp], desde, hasta }).reverse();
  const correcciones = db.prepare(`SELECT id, tipo, checada_id, tipo_checada, valor_original, valor_nuevo, motivo, estatus, solicitado_en, comentario
     FROM correcciones WHERE empleado_id = ? ORDER BY solicitado_en DESC LIMIT 50`).all(req.usuario.id);
  res.json({ desde, hasta, filas, correcciones: correcciones.map((c) => conLocal(c, e.zona_horaria)) });
});

export function conLocal(c, tz) {
  const fmt = (v) => (v ? (({ fecha, hora }) => `${fecha} ${hora}`)(partesLocales(v, tz)) : null);
  return { ...c, valor_original_local: fmt(c.valor_original), valor_nuevo_local: fmt(c.valor_nuevo) };
}

export default r;
