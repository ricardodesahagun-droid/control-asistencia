import { Router } from 'express';
import { bd } from '../db.js';
import { requiere, filtroVisibles } from '../auth.js';
import { registrarBitacora } from '../seguridad.js';
import { falla, ipDe, numero } from '../http.js';
import { calcularJornadas } from '../services/jornada.js';
import { hoyLocal, sumarDias, esFecha, partesLocales, localAUtc, diaSemana } from '../services/tiempo.js';
import { empresa } from './auth.js';

const r = Router();
const STAFF = ['admin', 'rrhh', 'supervisor'];

// Privacidad: el domicilio de quien trabaja desde casa es dato personal. Solo Administración y RR. HH. ven las
// coordenadas de los registros hechos ahí; el supervisor ve si fue dentro o fuera del domicilio y a qué distancia.
const veDomicilio = (u) => ['admin', 'rrhh'].includes(u.rol);
const sinCoordenadas = (c) => (c && c.lugar === 'domicilio' ? { ...c, lat: null, lng: null } : c);
function protegerJornadas(u, filas) {
  if (veDomicilio(u)) return filas;
  return filas.map((f) => ({
    ...f, entrada: sinCoordenadas(f.entrada), salida: sinCoordenadas(f.salida),
    tramos: f.tramos?.map((t) => ({ ...t, entrada: sinCoordenadas(t.entrada), salida: sinCoordenadas(t.salida) })),
  }));
}

const NOMBRES_INC = {
  retardo: 'Retardo', falta: 'Falta', omision_entrada: 'Omisión de entrada', omision_salida: 'Omisión de salida',
  fuera_geocerca: 'Fuera de zona', horas_extra: 'Horas extra', jornada_excedida: 'Jornada excedida',
  no_programado: 'Día no programado', corregida: 'Registro corregido', contingencia: 'Registro sin conexión',
  sin_ubicacion: 'Registro sin ubicación', descanso_laborado: 'Descanso trabajado', domingo: 'Domingo con prima dominical',
  mas_12h: 'Más de 12 horas en el día (art. 68)', extra_mas_4h: 'Más de 4 horas extra en el día (art. 66)',
  extra_mas_4_dias: 'Horas extra en más de 4 días de la semana (art. 66)', extra_excede_semana: 'Pasa el máximo semanal de horas extra (art. 68)',
};
export const nombreIncidencia = (i) => (i.startsWith('justificada:') ? `Justificada (${i.split(':')[1].replace('_', ' ')})` : NOMBRES_INC[i] || i);

function rango(req, maxDias = 366) {
  const e = empresa();
  const hoy = hoyLocal(e.zona_horaria);
  const hasta = esFecha(req.query.hasta) ? req.query.hasta : hoy;
  const desde = esFecha(req.query.desde) ? req.query.desde : sumarDias(hasta, -6);
  if (desde > hasta) falla(400, 'La fecha inicial es posterior a la final.');
  if (sumarDias(desde, maxDias) < hasta) falla(400, `El periodo máximo es de ${maxDias} días.`);
  return { e, desde, hasta };
}

function empleadosFiltrados(req) {
  const f = filtroVisibles(req.usuario);
  const cond = [f.sql];
  const params = [...f.params];
  if (req.query.empleado_id) { cond.push('e.id = ?'); params.push(numero(req.query.empleado_id, { entero: true })); }
  if (req.query.centro_id) { cond.push('e.centro_id = ?'); params.push(numero(req.query.centro_id, { entero: true })); }
  if (req.query.incluir_bajas !== '1') cond.push('e.activo = 1');
  const filas = bd().prepare(`SELECT e.id, e.numero, e.nombre, e.puesto, e.curp, e.centro_id, e.turno_id, e.activo, e.creado_en, c.nombre AS centro_nombre
    FROM empleados e LEFT JOIN centros c ON c.id = e.centro_id WHERE ${cond.join(' AND ')} ORDER BY e.nombre`).all(...params);
  // La CURP es dato personal: solo la ven Administración y RR. HH.
  return veDomicilio(req.usuario) ? filas : filas.map((e) => ({ ...e, curp: null }));
}

// ---------- Datos del patrón que piden las disposiciones de la STPS (nombre y RFC o registro patronal) ----------
function patron(e) {
  return { nombre: e.nombre, rfc: e.rfc || null, registro_patronal: e.registro_patronal || null };
}
const idPatron = (e) => [e.rfc && `RFC ${e.rfc}`, e.registro_patronal && `Registro patronal ${e.registro_patronal}`].filter(Boolean).join(' / ');

/** Horas con dos decimales, como número que Excel puede sumar (8.5 = 8 h 30 min) */
const horasDecimal = (min) => (min == null ? '' : Math.round((min / 60) * 100) / 100);

function enviarJson(res, nombre, datos) {
  res.set('Content-Disposition', `attachment; filename="${nombre}.json"`);
  res.type('application/json').send(JSON.stringify(datos, null, 2));
}

// ---------- CSV seguro (con BOM para Excel y protección contra inyección de fórmulas) ----------
function celda(v) {
  if (v == null) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function enviarCsv(res, nombre, encabezados, filas) {
  if (filas.length > 200000) falla(413, 'El reporte es demasiado grande. Elija un periodo más corto o filtre por centro.');
  const cuerpo = [encabezados, ...filas].map((f) => f.map(celda).join(',')).join('\r\n');
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${nombre}.csv"`);
  res.send('﻿' + cuerpo);
}
function auditarExportacion(req, tipo, extra) {
  registrarBitacora(bd(), { actor: req.usuario, accion: 'exporta_reporte', entidad: 'reporte', detalle: { tipo, ...extra, query: req.query }, ip: ipDe(req) });
}

// ---------- Jornadas (detalle diario) ----------
r.get('/reportes/jornadas', requiere(...STAFF), (req, res) => {
  const { e, desde, hasta } = rango(req);
  const empleados = empleadosFiltrados(req);
  const curpDe = new Map(empleados.map((x) => [x.id, x.curp]));
  let filas = protegerJornadas(req.usuario, calcularJornadas(bd(), { empresa: e, empleados, desde, hasta }))
    .map((f) => ({ ...f, curp: curpDe.get(f.empleado_id) ?? null }));
  if (req.query.incidencia) filas = filas.filter((f) => f.incidencias.some((i) => i === req.query.incidencia || i.startsWith(req.query.incidencia)));
  const local = (c) => c && `${c.fecha} ${c.hora}`;
  if (req.query.formato === 'json') {
    auditarExportacion(req, 'jornadas', { filas: filas.length, formato: 'json' });
    return enviarJson(res, `jornadas_${desde}_${hasta}`, {
      patron: patron(e), periodo: { desde, hasta }, zona_horaria: e.zona_horaria,
      generado_en: new Date().toISOString(), generado_por: `${req.usuario.numero} - ${req.usuario.nombre}`,
      jornadas: filas.map((f) => ({
        fecha: f.fecha,
        trabajador: { numero: f.empleado_numero, nombre: f.empleado_nombre, curp: f.curp, puesto: f.puesto },
        turno: f.turno, horario_asignado: f.horario,
        hora_inicio: local(f.entrada), hora_fin: local(f.salida),
        tramos: f.tramos.map((t) => ({ entrada: local(t.entrada), salida: local(t.salida),
          sin_conexion: Boolean(t.entrada?.contingencia || t.salida?.contingencia) })),
        minutos_trabajados: f.minutos, minutos_ordinarios: f.ordinarias_min, minutos_extra: f.extra_min,
        minutos_extra_dobles: f.extra_dobles_min, minutos_extra_triples: f.extra_triples_min,
        minutos_extra_por_jornada_semanal: f.extra_semanal_min, minutos_extra_sobre_maximo_legal: f.extra_fuera_ley_min,
        minutos_descanso_trabajado: f.descanso_laborado_min, domingo_trabajado: diaSemana(f.fecha) === 6 && f.tramos.length > 0, prima_dominical: f.prima_dominical,
        minutos_descanso: f.descanso_min, descanso_segun_horario: f.descanso_programado, minutos_retardo: f.retardo_min,
        incidencias: f.incidencias.map(nombreIncidencia),
        entrada_original: f.entrada?.original ?? null, salida_original: f.salida?.original ?? null,
      })),
    });
  }
  if (req.query.formato === 'csv') {
    auditarExportacion(req, 'jornadas', { filas: filas.length });
    const pat = idPatron(e);
    return enviarCsv(res, `jornadas_${desde}_${hasta}`,
      ['Patrón', 'RFC o registro patronal', 'Fecha', 'No. empleado', 'Nombre', 'CURP', 'Puesto', 'Turno', 'Horario asignado',
        'Hora de inicio', 'Lugar de inicio', 'Hora de fin', 'Lugar de fin', 'Tramos registrados', 'Horas trabajadas', 'Horas ordinarias', 'Horas extra',
        'Horas extra dobles', 'Horas extra triples', 'Horas extra sobre el máximo legal', 'Descanso trabajado (horas)', 'Prima dominical', 'Descanso (min)', 'Retardo (min)', 'Incidencias', 'Inicio original (si se corrigió)', 'Fin original (si se corrigió)'],
      filas.map((f) => [e.nombre, pat, f.fecha, f.empleado_numero, f.empleado_nombre, f.curp, f.puesto, f.turno, f.horario,
        local(f.entrada), f.entrada?.centro, local(f.salida), f.salida?.centro,
        f.tramos.length > 1 ? f.tramos.map((t) => `${t.entrada?.hora ?? '¿?'}-${t.salida?.hora ?? '¿?'}`).join(' / ') : '',
        horasDecimal(f.minutos), horasDecimal(f.ordinarias_min), horasDecimal(f.extra_min),
        horasDecimal(f.extra_dobles_min), horasDecimal(f.extra_triples_min), horasDecimal(f.extra_fuera_ley_min), horasDecimal(f.descanso_laborado_min), f.prima_dominical ? 'Sí' : '',
        f.descanso_min || '', f.retardo_min || '',
        f.incidencias.map(nombreIncidencia).join('; '), f.entrada?.original, f.salida?.original]));
  }
  res.json({ desde, hasta, zona_horaria: e.zona_horaria, patron: patron(e), filas });
});

// ---------- Resumen por trabajador (semanal / mensual / horas extra) ----------
r.get('/reportes/resumen', requiere(...STAFF), (req, res) => {
  const { e, desde, hasta } = rango(req);
  const empleados = empleadosFiltrados(req);
  const filas = calcularJornadas(bd(), { empresa: e, empleados, desde, hasta });
  const resumen = empleados.map((emp) => {
    const mias = filas.filter((f) => f.empleado_id === emp.id);
    const cuenta = (i) => mias.filter((f) => f.incidencias.includes(i)).length;
    return {
      empleado_id: emp.id, numero: emp.numero, nombre: emp.nombre, curp: emp.curp, puesto: emp.puesto, centro: emp.centro_nombre,
      dias_programados: mias.filter((f) => f.programado).length,
      // Días distintos con registros (una fecha puede tener una jornada programada y otra extra)
      dias_trabajados: new Set(mias.filter((f) => f.tramos.length).map((f) => f.fecha)).size,
      minutos: mias.reduce((s, f) => s + (f.minutos || 0), 0),
      minutos_ordinarios: mias.reduce((s, f) => s + (f.ordinarias_min || 0), 0),
      minutos_extra: mias.reduce((s, f) => s + (f.extra_min || 0), 0),
      minutos_extra_dobles: mias.reduce((s, f) => s + (f.extra_dobles_min || 0), 0),
      minutos_extra_triples: mias.reduce((s, f) => s + (f.extra_triples_min || 0), 0),
      dias_descanso_trabajados: new Set(mias.filter((f) => f.descanso_laborado_min > 0).map((f) => f.fecha)).size,
      minutos_descanso_trabajado: mias.reduce((s, f) => s + (f.descanso_laborado_min || 0), 0),
      domingos_prima: new Set(mias.filter((f) => f.prima_dominical).map((f) => f.fecha)).size,
      minutos_extra_sobre_maximo: mias.reduce((s, f) => s + (f.extra_fuera_ley_min || 0), 0),
      dias_mas_12h: new Set(mias.filter((f) => f.incidencias.includes('mas_12h')).map((f) => f.fecha)).size,
      minutos_descanso: mias.reduce((s, f) => s + (f.descanso_min || 0), 0),
      retardos: cuenta('retardo'), minutos_retardo: mias.reduce((s, f) => s + (f.retardo_min || 0), 0),
      faltas: cuenta('falta'),
      justificadas: mias.filter((f) => f.incidencias.some((i) => i.startsWith('justificada:'))).length,
      omisiones: cuenta('omision_entrada') + cuenta('omision_salida'),
      fuera_zona: cuenta('fuera_geocerca'),
      excedidas: cuenta('jornada_excedida'),
      corregidas: cuenta('corregida'),
      sin_conexion: cuenta('contingencia'),
    };
  });
  if (req.query.formato === 'csv') {
    auditarExportacion(req, 'resumen', { empleados: resumen.length });
    return enviarCsv(res, `resumen_${desde}_${hasta}`,
      ['Patrón', 'RFC o registro patronal', 'No. empleado', 'Nombre', 'CURP', 'Puesto', 'Centro', 'Días programados', 'Días trabajados',
        'Horas trabajadas', 'Horas ordinarias', 'Horas extra', 'Horas extra dobles', 'Horas extra triples',
        'Horas extra sobre el máximo legal', 'Días de más de 12 horas', 'Días de descanso trabajados', 'Horas en días de descanso', 'Domingos con prima dominical', 'Descanso (horas)', 'Retardos', 'Minutos de retardo', 'Faltas', 'Justificadas',
        'Omisiones de checado', 'Registros fuera de zona', 'Jornadas excedidas', 'Registros corregidos', 'Jornadas con registros sin conexión'],
      resumen.map((x) => [e.nombre, idPatron(e), x.numero, x.nombre, x.curp, x.puesto, x.centro, x.dias_programados, x.dias_trabajados,
        horasDecimal(x.minutos), horasDecimal(x.minutos_ordinarios), horasDecimal(x.minutos_extra),
        horasDecimal(x.minutos_extra_dobles), horasDecimal(x.minutos_extra_triples),
        horasDecimal(x.minutos_extra_sobre_maximo), x.dias_mas_12h, x.dias_descanso_trabajados, horasDecimal(x.minutos_descanso_trabajado), x.domingos_prima, horasDecimal(x.minutos_descanso),
        x.retardos, x.minutos_retardo, x.faltas, x.justificadas, x.omisiones, x.fuera_zona, x.excedidas, x.corregidas, x.sin_conexion]));
  }
  res.json({ desde, hasta, resumen });
});

// ---------- Registros originales (evidencia) ----------
r.get('/reportes/checadas', requiere(...STAFF), (req, res) => {
  const { e, desde, hasta } = rango(req);
  const empleados = empleadosFiltrados(req);
  if (!empleados.length) return res.json({ desde, hasta, filas: [] });
  const ini = localAUtc(desde, '00:00', e.zona_horaria).toISOString();
  const fin = localAUtc(sumarDias(hasta, 1), '00:00', e.zona_horaria).toISOString();
  const filas = bd().prepare(`SELECT c.*, e.numero, e.nombre, e.curp, e.puesto, COALESCE(ce.nombre, CASE c.lugar WHEN 'ruta' THEN 'En ruta' WHEN 'domicilio' THEN 'Home office' END) AS centro, rp.nombre AS registrado_por_nombre,
      (SELECT estatus || ':' || tipo FROM correcciones r WHERE r.checada_id = c.id AND r.estatus = 'aprobada' ORDER BY r.resuelto_en DESC LIMIT 1) AS correccion,
      EXISTS (SELECT 1 FROM selfies s WHERE s.checada_id = c.id) AS tiene_selfie
    FROM checadas c JOIN empleados e ON e.id = c.empleado_id LEFT JOIN centros ce ON ce.id = c.centro_id
    LEFT JOIN empleados rp ON rp.id = c.registrado_por
    WHERE c.empleado_id IN (${empleados.map(() => '?').join(',')}) AND c.fecha_hora >= ? AND c.fecha_hora < ?
    ORDER BY c.fecha_hora`).all(...empleados.map((x) => x.id), ini, fin)
    .map((c) => {
      const loc = (v) => (v ? (({ fecha, hora, segundos }) => `${fecha} ${hora}:${segundos}`)(partesLocales(v, e.zona_horaria)) : null);
      const { id_cliente, ...fila } = c;
      return { ...(veDomicilio(req.usuario) ? fila : { ...sinCoordenadas(fila), curp: null }),
        local: loc(c.fecha_hora), dispositivo_local: loc(c.hora_dispositivo), recibido_local: loc(c.recibido_en) };
    });
  if (req.query.formato === 'json') {
    auditarExportacion(req, 'checadas', { filas: filas.length, formato: 'json' });
    return enviarJson(res, `registros_originales_${desde}_${hasta}`, {
      patron: patron(e), periodo: { desde, hasta }, zona_horaria: e.zona_horaria, generado_en: new Date().toISOString(),
      registros: filas.map((c) => ({ folio: c.id, fecha_hora_local: c.local, fecha_hora_utc: c.fecha_hora,
        trabajador: { numero: c.numero, nombre: c.nombre, curp: c.curp, puesto: c.puesto }, tipo: c.tipo, origen: c.origen,
        lugar: c.centro, lat: c.lat, lng: c.lng, precision_m: c.precision_m, dentro_de_zona: c.dentro_geocerca == null ? null : Boolean(c.dentro_geocerca),
        sin_conexion: Boolean(c.contingencia), hora_celular_utc: c.hora_dispositivo, recibido_utc: c.recibido_en,
        verificacion: c.verificacion, selfie_sha256: c.selfie_sha256, correccion: c.correccion, hash_anterior: c.hash_prev, hash: c.hash })),
    });
  }
  if (req.query.formato === 'csv') {
    auditarExportacion(req, 'checadas', { filas: filas.length });
    return enviarCsv(res, `registros_originales_${desde}_${hasta}`,
      ['Patrón', 'RFC o registro patronal', 'Folio', 'Fecha y hora local', 'Fecha y hora UTC', 'No. empleado', 'Nombre', 'CURP', 'Puesto', 'Tipo', 'Origen',
        'Sin conexión', 'Hora del celular (sin conexión)', 'Recibido en (sin conexión)', 'Lugar', 'Latitud', 'Longitud',
        'Precisión GPS (m)', 'Distancia a la zona (m)', 'Dentro de zona', 'Verificación de identidad', 'SHA-256 de la fotografía', 'IP', 'Registrado por', 'Corrección aplicada', 'Hash'],
      filas.map((c) => [e.nombre, idPatron(e), c.id, c.local, c.fecha_hora, c.numero, c.nombre, c.curp, c.puesto, c.tipo, c.origen,
        c.contingencia ? 'Sí' : '', c.dispositivo_local, c.recibido_local, c.centro, c.lat, c.lng, c.precision_m,
        c.distancia_m, c.dentro_geocerca == null ? '' : c.dentro_geocerca ? 'Sí' : 'No',
        { llave: 'Llave del celular', selfie: 'Fotografía', 'llave+selfie': 'Llave del celular y fotografía' }[c.verificacion] || '', c.selfie_sha256 || '', c.ip, c.registrado_por_nombre, c.correccion || '', c.hash]));
  }
  res.json({ desde, hasta, filas });
});

// ---------- Modificaciones realizadas ----------
r.get('/reportes/modificaciones', requiere(...STAFF), (req, res) => {
  const { e, desde, hasta } = rango(req);
  const f = filtroVisibles(req.usuario);
  const ini = localAUtc(desde, '00:00', e.zona_horaria).toISOString();
  const fin = localAUtc(sumarDias(hasta, 1), '00:00', e.zona_horaria).toISOString();
  const fmt = (v) => (v ? (({ fecha, hora }) => `${fecha} ${hora}`)(partesLocales(v, e.zona_horaria)) : '');
  const filas = bd().prepare(`SELECT r.*, e.numero, e.nombre, s.nombre AS solicitante, a.nombre AS autorizo
    FROM correcciones r JOIN empleados e ON e.id = r.empleado_id LEFT JOIN empleados s ON s.id = r.solicitado_por
    LEFT JOIN empleados a ON a.id = r.resuelto_por
    WHERE ${f.sql} AND r.solicitado_en >= ? AND r.solicitado_en < ? ORDER BY r.solicitado_en`).all(...f.params, ini, fin)
    .map((r) => ({ ...r, original_local: fmt(r.valor_original), nuevo_local: fmt(r.valor_nuevo), solicitado_local: fmt(r.solicitado_en), resuelto_local: fmt(r.resuelto_en) }));
  if (req.query.formato === 'csv') {
    auditarExportacion(req, 'modificaciones', { filas: filas.length });
    return enviarCsv(res, `modificaciones_${desde}_${hasta}`,
      ['Folio', 'No. empleado', 'Nombre', 'Tipo', 'Registro', 'Folio registro', 'Valor original', 'Valor nuevo', 'Motivo', 'Solicitó', 'Fecha solicitud',
        'Estatus', 'Resolvió', 'Fecha resolución', 'Comentario'],
      filas.map((r) => [r.id, r.numero, r.nombre, r.tipo, r.tipo_checada, r.checada_id, r.original_local, r.nuevo_local, r.motivo, r.solicitante,
        r.solicitado_local, r.estatus, r.autorizo, r.resuelto_local, r.comentario]));
  }
  res.json({ desde, hasta, filas });
});

// ---------- Tablero del día ----------
r.get('/dashboard', requiere(...STAFF), (req, res) => {
  const db = bd();
  const e = empresa();
  const hoy = hoyLocal(e.zona_horaria);
  const ayer = sumarDias(hoy, -1);
  const empleados = empleadosFiltrados({ ...req, query: {} });
  const todas = protegerJornadas(req.usuario, calcularJornadas(db, { empresa: e, empleados, desde: ayer, hasta: hoy }));
  const filasHoy = todas.filter((f) => f.fecha === hoy);
  // "En servicio" incluye turnos nocturnos que empezaron ayer
  const enServicio = todas.filter((f) => f.estado === 'en_curso');
  const f = filtroVisibles(req.usuario);
  const ultimas = db.prepare(`SELECT c.id, c.tipo, c.fecha_hora, c.dentro_geocerca, c.distancia_m, c.origen, e.nombre, e.numero, COALESCE(ce.nombre, CASE c.lugar WHEN 'ruta' THEN 'En ruta' WHEN 'domicilio' THEN 'Home office' END) AS centro
    FROM checadas c JOIN empleados e ON e.id = c.empleado_id LEFT JOIN centros ce ON ce.id = c.centro_id
    WHERE ${f.sql} ORDER BY c.fecha_hora DESC LIMIT 12`).all(...f.params)
    .map((c) => ({ ...c, ...partesLocales(c.fecha_hora, e.zona_horaria) }));
  const pendientes = db.prepare(`SELECT COUNT(*) AS n FROM correcciones r JOIN empleados e ON e.id = r.empleado_id
    WHERE r.estatus = 'pendiente' AND ${f.sql}`).get(...f.params).n;
  const sinDocs = empleados.length ? db.prepare(`SELECT COUNT(*) AS n FROM empleados e WHERE e.activo = 1 AND e.id IN (${empleados.map(() => '?').join(',')})
    AND (SELECT COUNT(DISTINCT documento) FROM consentimientos k WHERE k.empleado_id = e.id AND k.version = ?) < 2`)
    .get(...empleados.map((x) => x.id), e.version_documentos).n : 0;
  const centros = db.prepare('SELECT id, nombre, cliente, lat, lng, radio_m FROM centros WHERE activo = 1').all().map((c) => ({
    ...c,
    en_servicio: enServicio.filter((x) => x.entrada?.centro === c.nombre).length,
    asignados: empleados.filter((x) => x.centro_id === c.id).length,
  }));
  const cuenta = (i) => filasHoy.filter((x) => x.incidencias.includes(i)).length;
  // Datos que piden las disposiciones de la STPS y que faltan (solo para quien puede capturarlos)
  const datosFaltantes = veDomicilio(req.usuario) ? {
    patron: !e.rfc && !e.registro_patronal,
    sin_curp: db.prepare(`SELECT COUNT(*) AS n FROM empleados WHERE activo = 1 AND (curp IS NULL OR curp = '')`).get().n,
    sin_puesto: db.prepare(`SELECT COUNT(*) AS n FROM empleados WHERE activo = 1 AND (puesto IS NULL OR puesto = '')`).get().n,
  } : null;
  res.json({
    datos_faltantes: datosFaltantes,
    hoy,
    indicadores: {
      empleados: empleados.length,
      programados: filasHoy.filter((x) => x.programado).length,
      en_servicio: enServicio.length,
      retardos: cuenta('retardo'),
      faltas: cuenta('falta'),
      fuera_zona: todas.filter((x) => x.incidencias.includes('fuera_geocerca') && (x.fecha === hoy || x.estado === 'en_curso')).length,
      omisiones: cuenta('omision_entrada') + cuenta('omision_salida'),
      correcciones_pendientes: pendientes,
      sin_documentos: sinDocs,
    },
    en_servicio: enServicio,
    incidencias: todas.filter((x) => x.incidencias.some((i) => ['retardo', 'falta', 'fuera_geocerca', 'sin_ubicacion', 'omision_entrada', 'omision_salida', 'jornada_excedida'].includes(i))
      && (x.fecha === hoy || x.estado === 'en_curso' || x.incidencias.includes('omision_salida'))),
    pendientes_hoy: filasHoy.filter((x) => x.estado === 'pendiente'),
    ultimas,
    centros,
  });
});

export default r;
