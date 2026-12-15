// Cálculo de jornadas laborales a partir de los registros inmutables y las correcciones aprobadas.
import { partesLocales, localAUtc, sumarDias, diasEntre, diaSemana, rangoFechas } from './tiempo.js';

const H = 3600000;
const VENTANA_ANTES = 4 * H; // una entrada hasta 4 h antes del turno cuenta para ese turno
const GRACIA_SALIDA = 2 * H; // tras el fin del turno se espera la salida máximo 2 h para marcar omisión

/** ¿El turno trabaja en la fecha local indicada? */
export function turnoTrabajaEn(turno, fecha) {
  if (!turno) return false;
  if (turno.tipo === 'ciclico') {
    if (!turno.fecha_ciclo) return false;
    const ciclo = turno.dias_trabajo + turno.dias_descanso;
    const d = diasEntre(turno.fecha_ciclo, fecha);
    return ((d % ciclo) + ciclo) % ciclo < turno.dias_trabajo;
  }
  return (turno.dias || '').charAt(diaSemana(fecha)) === '1';
}

/**
 * Checadas efectivas de los empleados en un intervalo UTC, con correcciones aprobadas aplicadas.
 * Nunca se pierde el valor original: se devuelve junto con el efectivo.
 */
export function checadasEfectivas(db, empleadoIds, desdeUtc, hastaUtc) {
  if (!empleadoIds.length) return [];
  const marcas = empleadoIds.map(() => '?').join(',');
  // Margen de 48 h para incluir checadas cuya hora corregida cae dentro del rango
  const desde = new Date(desdeUtc.getTime() - 48 * H).toISOString();
  const hasta = new Date(hastaUtc.getTime() + 48 * H).toISOString();
  const filas = db.prepare(`
    SELECT c.*, COALESCE(ce.nombre, CASE c.lugar WHEN 'ruta' THEN 'En ruta' WHEN 'domicilio' THEN 'Home office' END) AS centro_nombre,
      (SELECT valor_nuevo FROM correcciones r WHERE r.checada_id = c.id AND r.estatus = 'aprobada' AND r.tipo = 'modificar'
        ORDER BY r.resuelto_en DESC, r.id DESC LIMIT 1) AS hora_corregida,
      (SELECT COUNT(*) FROM correcciones r WHERE r.checada_id = c.id AND r.estatus = 'aprobada' AND r.tipo = 'anular') AS anulada
    FROM checadas c LEFT JOIN centros ce ON ce.id = c.centro_id
    WHERE c.empleado_id IN (${marcas}) AND c.fecha_hora BETWEEN ? AND ?`).all(...empleadoIds, desde, hasta);
  return filas
    .filter((c) => !c.anulada)
    .map((c) => ({
      ...c,
      original: c.fecha_hora,
      efectiva: c.hora_corregida || c.fecha_hora,
      corregida: Boolean(c.hora_corregida) || c.origen === 'correccion',
    }))
    .filter((c) => c.efectiva >= desdeUtc.toISOString() && c.efectiva <= hastaUtc.toISOString())
    .sort((a, b) => (a.efectiva < b.efectiva ? -1 : a.efectiva > b.efectiva ? 1 : a.id - b.id));
}

/** Agrupa checadas ordenadas de un empleado en pares entrada/salida */
export function emparejar(checadas) {
  const jornadas = [];
  let abierta = null;
  for (const c of checadas) {
    if (c.tipo === 'entrada') {
      // Una entrada nueva cierra la anterior que quedó sin salida: esa jornada ya no está en curso.
      if (abierta) jornadas.push({ ...abierta, sinSalida: true });
      abierta = { entrada: c, salida: null };
    } else if (abierta && new Date(c.efectiva) - new Date(abierta.entrada.efectiva) <= 26 * H) {
      abierta.salida = c;
      jornadas.push(abierta);
      abierta = null;
    } else {
      if (abierta) { jornadas.push({ ...abierta, sinSalida: true }); abierta = null; }
      jornadas.push({ entrada: null, salida: c });
    }
  }
  if (abierta) jornadas.push(abierta);
  return jornadas;
}

/** Minuto completo (sin segundos) de un instante, para que los cálculos coincidan con la hora que se muestra */
const minutoDe = (v) => Math.floor(new Date(v).getTime() / 60000);

const ref = (j) => new Date((j.entrada || j.salida).efectiva).getTime();

/**
 * Calcula el detalle diario por empleado.
 * @returns filas { empleado_id, fecha, programado, horario, entrada, salida, minutos, retardo_min, extra_min, incidencias[], ... }
 */
export function calcularJornadas(db, { empresa, empleados, desde, hasta, ahora = new Date() }) {
  const tz = empresa.zona_horaria;
  const tolerancia = empresa.tolerancia_min;
  const limiteMin = empresa.limite_jornada_h * 60;
  const inicioRango = localAUtc(desde, '00:00', tz);
  const finRango = new Date(localAUtc(sumarDias(hasta, 1), '00:00', tz).getTime() + 36 * H);
  const ids = empleados.map((e) => e.id);
  // Se cargan 30 h previas para emparejar la salida de turnos (hasta 24 h) que iniciaron antes del periodo;
  // esas jornadas se descartan después porque su fecha queda fuera del rango.
  const todas = checadasEfectivas(db, ids, new Date(inicioRango.getTime() - 30 * H), finRango);
  const turnos = new Map(db.prepare('SELECT * FROM turnos').all().map((t) => [t.id, t]));
  const justificaciones = ids.length
    ? db.prepare(`SELECT * FROM incidencias WHERE cancelada = 0 AND fecha_fin >= ? AND fecha_inicio <= ?
        AND empleado_id IN (${ids.map(() => '?').join(',')})`).all(desde, hasta, ...ids)
    : [];
  const fechas = rangoFechas(desde, hasta);
  const filas = [];

  for (const emp of empleados) {
    const turno = turnos.get(emp.turno_id) || null;
    const jornadas = emparejar(todas.filter((c) => c.empleado_id === emp.id));
    const usadas = new Set();
    // No se esperan jornadas antes de la fecha de alta del trabajador
    const alta = emp.creado_en ? partesLocales(emp.creado_en, tz).fecha : '0000-01-01';
    const justDe = (f) => justificaciones.find((j) => j.empleado_id === emp.id && j.fecha_inicio <= f && j.fecha_fin >= f);

    // 1) Días programados según su turno
    for (const fecha of fechas) {
      if (fecha < alta || !turnoTrabajaEn(turno, fecha)) continue;
      const inicio = localAUtc(fecha, turno.hora_inicio, tz);
      const fin = new Date(inicio.getTime() + turno.horas * H);
      // Si falta la entrada, la jornada se reconoce por su salida, que puede llegar hasta la gracia posterior al fin del turno.
      const limite = (j) => (j.entrada ? fin.getTime() : fin.getTime() + GRACIA_SALIDA);
      const idx = jornadas.findIndex((j, i) => !usadas.has(i) && ref(j) >= inicio - VENTANA_ANTES && ref(j) < limite(j));
      let j = null;
      if (idx >= 0) { usadas.add(idx); j = jornadas[idx]; }
      filas.push(construirFila({ emp, fecha, turno, inicio, fin, j, justificacion: justDe(fecha), tz, tolerancia, limiteMin, ahora }));
    }
    // 2) Jornadas fuera de su programación (descansos trabajados, personal sin turno, coberturas)
    jornadas.forEach((j, i) => {
      if (usadas.has(i)) return;
      const fecha = partesLocales(ref(j), tz).fecha;
      if (fecha < desde || fecha > hasta) return;
      filas.push(construirFila({ emp, fecha, turno, inicio: null, fin: null, j, justificacion: justDe(fecha), tz, tolerancia, limiteMin, ahora }));
    });
  }
  filas.sort((a, b) => (a.fecha === b.fecha ? a.empleado_nombre.localeCompare(b.empleado_nombre) : a.fecha < b.fecha ? -1 : 1));
  return filas;
}

function vistaChecada(c, tz) {
  if (!c) return null;
  const ef = partesLocales(c.efectiva, tz);
  const or = partesLocales(c.original, tz);
  return {
    id: c.id,
    utc: c.efectiva,
    fecha: ef.fecha,
    hora: ef.hora,
    original: c.corregida && c.origen !== 'correccion' ? `${or.fecha} ${or.hora}` : null,
    corregida: c.corregida,
    origen: c.origen,
    centro: c.centro_nombre,
    dentro_geocerca: c.dentro_geocerca,
    distancia_m: c.distancia_m == null ? null : Math.round(c.distancia_m),
    precision_m: c.precision_m == null ? null : Math.round(c.precision_m),
    lugar: c.lugar ?? null,
    lat: c.lat,
    lng: c.lng,
  };
}

function construirFila({ emp, fecha, turno, inicio, fin, j, justificacion, tz, tolerancia, limiteMin, ahora }) {
  const programado = Boolean(inicio);
  const entrada = vistaChecada(j?.entrada, tz);
  const salida = vistaChecada(j?.salida, tz);
  const inc = [];
  let minutos = null;
  let retardo = 0;
  let extra = 0;
  let estado = 'ok';

  // Los cálculos usan minutos completos, igual que las horas que se muestran (HH:MM, sin segundos)
  if (entrada && salida) {
    minutos = minutoDe(salida.utc) - minutoDe(entrada.utc);
  }
  if (programado && entrada) {
    const tarde = minutoDe(entrada.utc) - minutoDe(inicio);
    if (tarde > tolerancia) { retardo = tarde; inc.push('retardo'); }
  }
  if (programado && !j) {
    if (justificacion) { inc.push(`justificada:${justificacion.tipo}`); estado = 'justificada'; }
    else if (ahora < inicio) estado = 'pendiente';
    else if (ahora - inicio > tolerancia * 60000) { inc.push('falta'); estado = 'falta'; }
    else estado = 'pendiente';
  }
  if (j && !j.entrada) inc.push('omision_entrada');
  if (j && j.entrada && !j.salida) {
    const limite = fin ? fin.getTime() + GRACIA_SALIDA : new Date(entrada.utc).getTime() + limiteMin * 60000;
    if (j.sinSalida || ahora.getTime() > limite) inc.push('omision_salida');
    else estado = 'en_curso';
  }
  if ((entrada && entrada.dentro_geocerca === 0) || (salida && salida.dentro_geocerca === 0)) inc.push('fuera_geocerca');
  if (minutos != null && turno) {
    extra = Math.max(0, minutos - Math.round(turno.horas * 60));
    if (extra >= 30) inc.push('horas_extra');
  }
  if (minutos != null && minutos > limiteMin) inc.push('jornada_excedida');
  if (!programado && j) inc.push('no_programado');
  if (entrada?.corregida || salida?.corregida) inc.push('corregida');
  if (estado === 'ok' && inc.some((i) => ['falta', 'omision_entrada', 'omision_salida'].includes(i))) estado = 'incompleta';
  if (estado === 'ok' && inc.includes('retardo')) estado = 'retardo';

  const fmtHora = (d) => partesLocales(d, tz).hora;
  return {
    empleado_id: emp.id,
    empleado_numero: emp.numero,
    empleado_nombre: emp.nombre,
    puesto: emp.puesto,
    centro_asignado: emp.centro_nombre ?? null,
    fecha,
    programado,
    turno: turno?.nombre ?? null,
    horario: programado ? `${fmtHora(inicio)} a ${fmtHora(fin)}` : null,
    entrada,
    salida,
    minutos,
    retardo_min: retardo,
    extra_min: extra,
    incidencias: inc,
    estado,
  };
}
