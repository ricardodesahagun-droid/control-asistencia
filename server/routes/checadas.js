import { Router } from 'express';
import { bd, transaccion } from '../db.js';
import { requiere } from '../auth.js';
import { insertarChecada, registrarBitacora } from '../seguridad.js';
import { numero, opcion, falla, ipDe } from '../http.js';
import { evaluarRegistro, zonaDomicilio } from '../services/geocerca.js';
import { calcularJornadas } from '../services/jornada.js';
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
  const emp = db.prepare('SELECT modalidad, domicilio_lat, domicilio_lng, domicilio_radio_m FROM empleados WHERE id = ?').get(u.id);
  const modalidad = emp.modalidad;
  // Zona que el celular usa para mostrar si está dentro: su centro, su domicilio (home office) o ninguna (en ruta).
  const zona = modalidad === 'presencial' ? centro : modalidad === 'remoto' ? zonaDomicilio(emp) : null;
  const turno = u.turno_id ? db.prepare('SELECT nombre, hora_inicio, horas FROM turnos WHERE id = ?').get(u.turno_id) : null;
  const hoy = hoyLocal(e.zona_horaria);
  const recientes = db.prepare(`SELECT c.id, c.tipo, c.fecha_hora, c.dentro_geocerca, c.origen, c.lugar, COALESCE(ce.nombre, CASE c.lugar WHEN 'ruta' THEN 'En ruta' WHEN 'domicilio' THEN 'Home office' END) AS centro
     FROM checadas c LEFT JOIN centros ce ON ce.id = c.centro_id WHERE c.empleado_id = ? ORDER BY c.fecha_hora DESC LIMIT 6`).all(u.id);
  res.json({
    hora_servidor: new Date().toISOString(),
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
    precision_max_m: e.precision_max_m,
    // Verificación de identidad que pide la empresa para esta modalidad
    exige: exigencias(e, modalidad),
    tiene_llave: Boolean(llaveDe(u.id)),
    documentosPendientes: documentosPendientes(u.id),
    recientes: recientes.map((c) => ({ ...c, ...partesLocales(c.fecha_hora, e.zona_horaria) })),
  });
});

/** Registrar entrada o salida */
r.post('/checar', requiere(), (req, res) => {
  const db = bd();
  const e = empresa();
  const u = req.usuario;
  const b = req.body || {};
  const tipo = opcion(b.tipo, ['entrada', 'salida'], { nombre: 'tipo de registro' });
  const lat = numero(b.lat, { requerido: true, min: -90, max: 90, nombre: 'latitud' });
  const lng = numero(b.lng, { requerido: true, min: -180, max: 180, nombre: 'longitud' });
  const precision = numero(b.precision, { min: 0, max: 100000, nombre: 'precisión' });

  if (documentosPendientes(u.id).length) falla(403, 'Debe aceptar el aviso de privacidad y el acuerdo de registro antes de checar.');

  const centros = db.prepare('SELECT * FROM centros WHERE activo = 1').all();
  const emp = db.prepare('SELECT * FROM empleados WHERE id = ?').get(u.id);
  const ub = evaluarRegistro(emp, centros, lat, lng);
  const precisionMala = precision != null && precision > e.precision_max_m;

  // La geocerca obligatoria solo aplica a quien tiene una zona definida (centro o domicilio); a choferes en ruta, nunca.
  // Home office sin domicilio marcado: solo se guarda la ubicación.
  const modalidad = emp.modalidad || 'presencial';
  if (e.exigir_geocerca && modalidad !== 'ruta' && (ub.zona || modalidad === 'presencial')) {
    if (precisionMala) falla(422, `La precisión del GPS es baja (±${Math.round(precision)} m). Salga a un lugar abierto y vuelva a intentar.`);
    if (ub.dentro === false) {
      falla(422, `Está a ${Math.round(ub.distancia)} m de ${ub.zona.nombre}. Debe estar dentro de la zona permitida (${ub.zona.radio_m} m).`);
    }
    if (emp.modalidad === 'presencial' && !ub.centro) falla(422, 'No hay centros de trabajo configurados.');
  }

  // Al final de las validaciones: la llave consume su reto, así que solo se verifica si todo lo demás está bien.
  const identidad = verificarIdentidad(req, e, modalidad);

  const resultado = transaccion(db, () => {
    const ultima = ultimaChecada(db, u.id);
    if (ultima && Date.now() - Date.parse(ultima.fecha_hora) < 60000) {
      falla(409, 'Ya registró hace menos de un minuto. Espere antes de volver a intentar.');
    }
    const fechaHora = new Date().toISOString();
    const id = insertarChecada(db, {
      empleado_id: u.id, tipo, fecha_hora: fechaHora, origen: 'movil',
      centro_id: ub.centro?.id ?? null, lat, lng, precision_m: precision,
      distancia_m: ub.distancia == null ? null : Math.round(ub.distancia * 10) / 10,
      dentro_geocerca: ub.dentro == null ? null : (ub.dentro ? 1 : 0),
      lugar: ub.lugar,
      verificacion: identidad.verificacion, selfie_sha256: identidad.selfieSha,
      ip: ipDe(req), user_agent: String(req.headers['user-agent'] || '').slice(0, 300), registrado_por: u.id,
    });
    registrarBitacora(db, {
      actor: u, accion: `checada_${tipo}`, entidad: 'checada', entidadId: id,
      detalle: { lugar: ub.lugar, centro: ub.centro?.nombre ?? null, dentro: ub.dentro, distancia_m: ub.distancia && Math.round(ub.distancia),
        ...(identidad.verificacion ? { verificacion: identidad.verificacion } : {}) },
      ip: ipDe(req),
    });
    guardarIdentidad(db, id, u.id, identidad);
    return { id, fechaHora };
  });

  const avisos = [];
  if (ub.dentro === false) avisos.push(`Registro fuera de zona: a ${Math.round(ub.distancia)} m de ${ub.zona.nombre}. Su supervisor lo verá en el reporte.`);
  if (emp.modalidad === 'presencial' && !ub.centro) avisos.push('No hay centros de trabajo configurados.');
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
