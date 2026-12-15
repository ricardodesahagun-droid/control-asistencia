import { Router } from 'express';
import { bd } from '../db.js';
import { requiere, filtroVisibles } from '../auth.js';
import { registrarBitacora } from '../seguridad.js';
import { falla, ipDe, numero } from '../http.js';
import { calcularJornadas } from '../services/jornada.js';
import { hoyLocal, sumarDias, esFecha, partesLocales, localAUtc, minutosAHoras } from '../services/tiempo.js';
import { empresa } from './auth.js';

const r = Router();
const STAFF = ['admin', 'rrhh', 'supervisor'];

// Privacidad: el domicilio de quien trabaja desde casa es dato personal. Solo Administración y RR. HH. ven las
// coordenadas de los registros hechos ahí; el supervisor ve si fue dentro o fuera del domicilio y a qué distancia.
const veDomicilio = (u) => ['admin', 'rrhh'].includes(u.rol);
const sinCoordenadas = (c) => (c && c.lugar === 'domicilio' ? { ...c, lat: null, lng: null } : c);
function protegerJornadas(u, filas) {
  if (veDomicilio(u)) return filas;
  return filas.map((f) => ({ ...f, entrada: sinCoordenadas(f.entrada), salida: sinCoordenadas(f.salida) }));
}

const NOMBRES_INC = {
  retardo: 'Retardo', falta: 'Falta', omision_entrada: 'Omisión de entrada', omision_salida: 'Omisión de salida',
  fuera_geocerca: 'Fuera de zona', horas_extra: 'Horas extra', jornada_excedida: 'Jornada excedida',
  no_programado: 'Día no programado', corregida: 'Registro corregido',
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
  return bd().prepare(`SELECT e.id, e.numero, e.nombre, e.puesto, e.centro_id, e.turno_id, e.activo, e.creado_en, c.nombre AS centro_nombre
    FROM empleados e LEFT JOIN centros c ON c.id = e.centro_id WHERE ${cond.join(' AND ')} ORDER BY e.nombre`).all(...params);
}

// ---------- CSV seguro (con BOM para Excel y protección contra inyección de fórmulas) ----------
function celda(v) {
  if (v == null) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function enviarCsv(res, nombre, encabezados, filas) {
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
  let filas = protegerJornadas(req.usuario, calcularJornadas(bd(), { empresa: e, empleados: empleadosFiltrados(req), desde, hasta }));
  if (req.query.incidencia) filas = filas.filter((f) => f.incidencias.some((i) => i === req.query.incidencia || i.startsWith(req.query.incidencia)));
  if (req.query.formato === 'csv') {
    auditarExportacion(req, 'jornadas', { filas: filas.length });
    return enviarCsv(res, `jornadas_${desde}_${hasta}`,
      ['Fecha', 'No. empleado', 'Nombre', 'Puesto', 'Turno', 'Horario asignado', 'Entrada', 'Lugar entrada', 'Salida', 'Lugar salida',
        'Horas registradas', 'Minutos', 'Retardo (min)', 'Tiempo extra (min)', 'Incidencias', 'Entrada original (si se corrigió)', 'Salida original (si se corrigió)'],
      filas.map((f) => [f.fecha, f.empleado_numero, f.empleado_nombre, f.puesto, f.turno, f.horario,
        f.entrada && `${f.entrada.fecha} ${f.entrada.hora}`, f.entrada?.centro, f.salida && `${f.salida.fecha} ${f.salida.hora}`, f.salida?.centro,
        minutosAHoras(f.minutos), f.minutos, f.retardo_min || '', f.extra_min || '',
        f.incidencias.map(nombreIncidencia).join('; '), f.entrada?.original, f.salida?.original]));
  }
  res.json({ desde, hasta, zona_horaria: e.zona_horaria, filas });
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
      empleado_id: emp.id, numero: emp.numero, nombre: emp.nombre, puesto: emp.puesto, centro: emp.centro_nombre,
      dias_programados: mias.filter((f) => f.programado).length,
      dias_trabajados: mias.filter((f) => f.entrada || f.salida).length,
      minutos: mias.reduce((s, f) => s + (f.minutos || 0), 0),
      minutos_extra: mias.reduce((s, f) => s + (f.extra_min || 0), 0),
      retardos: cuenta('retardo'), minutos_retardo: mias.reduce((s, f) => s + (f.retardo_min || 0), 0),
      faltas: cuenta('falta'),
      justificadas: mias.filter((f) => f.incidencias.some((i) => i.startsWith('justificada:'))).length,
      omisiones: cuenta('omision_entrada') + cuenta('omision_salida'),
      fuera_zona: cuenta('fuera_geocerca'),
      excedidas: cuenta('jornada_excedida'),
      corregidas: cuenta('corregida'),
    };
  });
  if (req.query.formato === 'csv') {
    auditarExportacion(req, 'resumen', { empleados: resumen.length });
    return enviarCsv(res, `resumen_${desde}_${hasta}`,
      ['No. empleado', 'Nombre', 'Puesto', 'Centro', 'Días programados', 'Días trabajados', 'Horas registradas', 'Horas extra',
        'Retardos', 'Minutos de retardo', 'Faltas', 'Justificadas', 'Omisiones de checado', 'Registros fuera de zona', 'Jornadas excedidas', 'Registros corregidos'],
      resumen.map((x) => [x.numero, x.nombre, x.puesto, x.centro, x.dias_programados, x.dias_trabajados, minutosAHoras(x.minutos),
        minutosAHoras(x.minutos_extra), x.retardos, x.minutos_retardo, x.faltas, x.justificadas, x.omisiones, x.fuera_zona, x.excedidas, x.corregidas]));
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
  const filas = bd().prepare(`SELECT c.*, e.numero, e.nombre, COALESCE(ce.nombre, CASE c.lugar WHEN 'ruta' THEN 'En ruta' WHEN 'domicilio' THEN 'Home office' END) AS centro, rp.nombre AS registrado_por_nombre,
      (SELECT estatus || ':' || tipo FROM correcciones r WHERE r.checada_id = c.id AND r.estatus = 'aprobada' ORDER BY r.resuelto_en DESC LIMIT 1) AS correccion,
      EXISTS (SELECT 1 FROM selfies s WHERE s.checada_id = c.id) AS tiene_selfie
    FROM checadas c JOIN empleados e ON e.id = c.empleado_id LEFT JOIN centros ce ON ce.id = c.centro_id
    LEFT JOIN empleados rp ON rp.id = c.registrado_por
    WHERE c.empleado_id IN (${empleados.map(() => '?').join(',')}) AND c.fecha_hora >= ? AND c.fecha_hora < ?
    ORDER BY c.fecha_hora`).all(...empleados.map((x) => x.id), ini, fin)
    .map((c) => ({ ...(veDomicilio(req.usuario) ? c : sinCoordenadas(c)),
      local: (({ fecha, hora, segundos }) => `${fecha} ${hora}:${segundos}`)(partesLocales(c.fecha_hora, e.zona_horaria)) }));
  if (req.query.formato === 'csv') {
    auditarExportacion(req, 'checadas', { filas: filas.length });
    return enviarCsv(res, `registros_originales_${desde}_${hasta}`,
      ['Folio', 'Fecha y hora local', 'Fecha y hora UTC', 'No. empleado', 'Nombre', 'Tipo', 'Origen', 'Lugar', 'Latitud', 'Longitud',
        'Precisión GPS (m)', 'Distancia a la zona (m)', 'Dentro de zona', 'Verificación de identidad', 'SHA-256 de la fotografía', 'IP', 'Registrado por', 'Corrección aplicada', 'Hash'],
      filas.map((c) => [c.id, c.local, c.fecha_hora, c.numero, c.nombre, c.tipo, c.origen, c.centro, c.lat, c.lng, c.precision_m,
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
  res.json({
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
    incidencias: todas.filter((x) => x.incidencias.some((i) => ['retardo', 'falta', 'fuera_geocerca', 'omision_entrada', 'omision_salida', 'jornada_excedida'].includes(i))
      && (x.fecha === hoy || x.estado === 'en_curso' || x.incidencias.includes('omision_salida'))),
    pendientes_hoy: filasHoy.filter((x) => x.estado === 'pendiente'),
    ultimas,
    centros,
  });
});

export default r;
