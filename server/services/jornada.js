// Cálculo de jornadas laborales a partir de los registros inmutables y las correcciones aprobadas.
import { partesLocales, localAUtc, sumarDias, diasEntre, diaSemana, rangoFechas } from './tiempo.js';

const H = 3600000;
const VENTANA_ANTES = 4 * H; // una entrada hasta 4 h antes del turno cuenta para ese turno
const GRACIA_SALIDA = 2 * H; // tras el fin del turno se espera la salida máximo 2 h para marcar omisión
const PAUSA_MAX = 5 * H; // sin turno programado, una salida y un regreso con menos de 5 h entre sí son la misma jornada (comida)

// Reforma a la LFT, DOF 1 de mayo de 2026 (transitorios Segundo y Cuarto): la jornada ordinaria semanal máxima (art. 59)
// y las horas extra semanales que se pagan al doble (art. 66) cambian cada 1 de enero hasta 2030.
const JORNADA_SEMANAL_H = { 2026: 48, 2027: 46, 2028: 44, 2029: 42, 2030: 40 };
const EXTRA_DOBLE_H = { 2026: 9, 2027: 9, 2028: 10, 2029: 11, 2030: 12 };
const EXTRA_TRIPLE_H = 4; // art. 68: lo que pasa del tope del art. 66, máximo 4 h a la semana, se paga al triple
const MAX_DIA_MIN = 12 * 60; // art. 68: jornada ordinaria más extraordinaria, nunca más de 12 h diarias
const MAX_EXTRA_DIA_MIN = 4 * 60; // art. 66: hasta 4 h extra al día...
const MAX_DIAS_EXTRA = 4; // ...en un máximo de 4 días a la semana
const MIN_EXTRA = 30; // a partir de 30 minutos se señala la jornada con horas extra

/** Límites legales del año (antes de 2026 rigen los mismos que en 2026: 48 h y 9 h dobles) */
export function limitesDelAnio(anio) {
  const a = Math.min(2030, Math.max(2026, anio));
  return { jornada_semanal_h: JORNADA_SEMANAL_H[a], extra_doble_h: EXTRA_DOBLE_H[a], extra_triple_h: EXTRA_TRIPLE_H };
}

/** Id del turno que toca en una fecha dentro de un rol rotativo (null antes de que inicie la rotación) */
export function turnoDelRol(rol, fecha) {
  const ids = JSON.parse(rol.rotacion || '[]');
  if (!ids.length || !rol.fecha_ciclo) return null;
  const lunesInicio = sumarDias(rol.fecha_ciclo, -diaSemana(rol.fecha_ciclo));
  const semanas = diasEntre(lunesInicio, sumarDias(fecha, -diaSemana(fecha))) / 7;
  if (semanas < 0) return null;
  return ids[Math.floor(semanas / (rol.rotacion_semanas || 1)) % ids.length];
}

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

/** Último elemento de una lista ordenada por `desde` que ya aplica en la fecha */
function vigente(lista, fecha) {
  let r = null;
  for (const x of lista) if (x.desde <= fecha) r = x; else break;
  return r;
}

/**
 * Programación histórica de los trabajadores: qué turno tenían asignado cada día, con qué horario, y si estaban de baja.
 * Si un trabajador o un turno no tiene historial (datos anteriores a la v1.3), se usa su valor actual.
 */
export function cargarProgramacion(db, ids) {
  const turnos = new Map(db.prepare('SELECT * FROM turnos').all().map((t) => [t.id, t]));
  const agrupar = (filas, clave) => {
    const m = new Map();
    for (const f of filas) { if (!m.has(f[clave])) m.set(f[clave], []); m.get(f[clave]).push(f); }
    return m;
  };
  const versiones = agrupar(db.prepare('SELECT * FROM turno_versiones ORDER BY turno_id, desde').all(), 'turno_id');
  const marcas = ids.map(() => '?').join(',');
  const asignaciones = ids.length
    ? agrupar(db.prepare(`SELECT * FROM asignaciones_turno WHERE empleado_id IN (${marcas}) ORDER BY empleado_id, desde`).all(...ids), 'empleado_id')
    : new Map();
  const bajas = ids.length ? agrupar(db.prepare(`SELECT * FROM bajas WHERE empleado_id IN (${marcas})`).all(...ids), 'empleado_id') : new Map();

  /** Horario de un turno en una fecha, con su historial de cambios */
  function horarioDe(turnoId, fecha) {
    const t = turnos.get(turnoId);
    if (!t) return null;
    const v = versiones.get(t.id) && vigente(versiones.get(t.id), fecha);
    if (!v) return t;
    const { id, turno_id, desde, creado_en, ...horario } = v;
    return { ...t, ...horario };
  }
  function turnoDe(emp, fecha) {
    const asig = asignaciones.get(emp.id);
    const turnoId = asig?.length ? vigente(asig, fecha)?.turno_id ?? null : emp.turno_id;
    const t = horarioDe(turnoId, fecha);
    if (!t?.rotacion) return t;
    // Rol rotativo: el turno que toca esa semana (lunes a domingo), contando desde la semana en que inicia la rotación
    const que = turnoDelRol(t, fecha);
    const sub = que && horarioDe(que, fecha);
    return sub ? { ...sub, nombre: `${t.nombre}: ${sub.nombre}`, rol: t.nombre } : null;
  }
  const deBajaEn = (emp, fecha) => (bajas.get(emp.id) || []).some((b) => b.ultimo_dia < fecha && (!b.reingreso || fecha < b.reingreso));
  return { turnoDe, deBajaEn };
}

/**
 * Calcula el detalle diario por empleado. Una jornada puede tener varios tramos (salida a comer y regreso,
 * turno partido): se agrupan en una sola fila con el tiempo trabajado, el descanso y las horas ordinarias y extra.
 * @returns filas { empleado_id, fecha, programado, horario, entrada, salida, tramos[], minutos, descanso_min,
 *   ordinarias_min, extra_min, extra_dobles_min, extra_triples_min, extra_semanal_min, extra_fuera_ley_min, descanso_laborado_min, prima_dominical, retardo_min, incidencias[], estado, ... }
 */
export function calcularJornadas(db, { empresa, empleados, desde: desdePedido, hasta, ahora = new Date() }) {
  // Las horas extra se separan en dobles y triples por semana (lunes a domingo): se calcula desde el lunes
  // para saber cuántas llevaba la semana, y al final se devuelven solo las fechas pedidas.
  const desde = sumarDias(desdePedido, -diaSemana(desdePedido));
  const tz = empresa.zona_horaria;
  const tolerancia = empresa.tolerancia_min;
  const limiteMin = empresa.limite_jornada_h * 60;
  const inicioRango = localAUtc(desde, '00:00', tz);
  const finRango = new Date(localAUtc(sumarDias(hasta, 1), '00:00', tz).getTime() + 36 * H);
  const ids = empleados.map((e) => e.id);
  // Se cargan 30 h previas para emparejar la salida de turnos (hasta 24 h) que iniciaron antes del periodo;
  // esas jornadas se descartan después porque su fecha queda fuera del rango.
  const todas = checadasEfectivas(db, ids, new Date(inicioRango.getTime() - 30 * H), finRango);
  const prog = cargarProgramacion(db, ids);
  const justificaciones = ids.length
    ? db.prepare(`SELECT * FROM incidencias WHERE cancelada = 0 AND fecha_fin >= ? AND fecha_inicio <= ?
        AND empleado_id IN (${ids.map(() => '?').join(',')})`).all(desde, hasta, ...ids)
    : [];
  const fechas = rangoFechas(desde, hasta);
  const filas = [];

  for (const emp of empleados) {
    const pares = emparejar(todas.filter((c) => c.empleado_id === emp.id));
    const usadas = new Set();
    // No se esperan jornadas antes de la fecha de alta del trabajador ni mientras estuvo de baja
    const alta = emp.creado_en ? partesLocales(emp.creado_en, tz).fecha : '0000-01-01';
    const justDe = (f) => justificaciones.find((j) => j.empleado_id === emp.id && j.fecha_inicio <= f && j.fecha_fin >= f);
    // Fechas en las que ya trabajó su turno: otra jornada ese mismo día es tiempo extra completo
    const conTurnoTrabajado = new Set();
    // Días laborales de un turno con horario flexible: no hay ventana fija; se toman todas las jornadas del día
    const diasFlexibles = new Map();

    // 1) Días programados según el turno que tenía asignado ese día
    for (const fecha of fechas) {
      if (fecha < alta || prog.deBajaEn(emp, fecha)) continue;
      const turno = prog.turnoDe(emp, fecha);
      if (!turnoTrabajaEn(turno, fecha)) continue;
      if (turno.flexible) { diasFlexibles.set(fecha, { turno, tramos: [] }); continue; }
      const inicio = localAUtc(fecha, turno.hora_inicio, tz);
      const fin = new Date(inicio.getTime() + turno.horas * H);
      // Todos los tramos que empiezan dentro del horario son parte de esa jornada (comida, turno partido).
      // Si falta la entrada, el tramo se reconoce por su salida, que puede llegar hasta la gracia posterior al fin del turno.
      const limite = (j) => (j.entrada ? fin.getTime() : fin.getTime() + GRACIA_SALIDA);
      const suyos = [];
      pares.forEach((j, i) => {
        if (!usadas.has(i) && ref(j) >= inicio - VENTANA_ANTES && ref(j) < limite(j)) { usadas.add(i); suyos.push(j); }
      });
      if (suyos.length) conTurnoTrabajado.add(fecha);
      filas.push(construirFila({ emp, fecha, turno, inicio, fin, tramos: suyos, justificacion: justDe(fecha), tz, tolerancia, limiteMin, ahora }));
    }
    // 2) Jornadas fuera de su programación (descansos trabajados, personal sin turno, coberturas).
    //    Los tramos separados por una pausa corta se agrupan en la misma jornada.
    const grupos = [];
    pares.forEach((j, i) => {
      if (usadas.has(i)) return;
      const g = grupos[grupos.length - 1];
      const previo = g?.[g.length - 1];
      const mismaJornada = previo?.salida && j.entrada && !previo.sinSalida
        && new Date(j.entrada.efectiva) - new Date(previo.salida.efectiva) <= PAUSA_MAX
        && (!j.salida || new Date(j.salida.efectiva) - ref(g[0]) <= 26 * H);
      if (mismaJornada) g.push(j); else grupos.push([j]);
    });
    for (const g of grupos) {
      const fecha = partesLocales(ref(g[0]), tz).fecha;
      if (fecha < desde || fecha > hasta) continue;
      if (diasFlexibles.has(fecha)) { diasFlexibles.get(fecha).tramos.push(...g); continue; }
      filas.push(construirFila({ emp, fecha, turno: prog.turnoDe(emp, fecha), inicio: null, fin: null, tramos: g, justificacion: justDe(fecha),
        tz, tolerancia, limiteMin, ahora, otraJornada: conTurnoTrabajado.has(fecha) }));
    }
    // 3) Horario flexible: todo lo registrado en el día laboral es su jornada (sin retardos); si no hay nada, falta al terminar el día
    for (const [fecha, { turno, tramos }] of diasFlexibles) {
      filas.push(construirFila({ emp, fecha, turno, inicio: null, fin: null, tramos, justificacion: justDe(fecha), tz, tolerancia, limiteMin, ahora,
        flexible: true }));
    }
  }
  aplicarLimitesSemanales(filas);
  return filas
    .filter((f) => f.fecha >= desdePedido)
    .sort((a, b) => (a.fecha === b.fecha ? a.empleado_nombre.localeCompare(b.empleado_nombre) : a.fecha < b.fecha ? -1 : 1));
}

/**
 * Límites semanales de la LFT, por trabajador y semana (lunes a domingo), recorriendo sus jornadas en orden.
 * Una semana que cruza el año usa los límites del año en que termina (los nuevos, más favorables al trabajador).
 * 1) Art. 59: las horas ordinarias que pasan de la jornada semanal máxima del año se cuentan como extra.
 * 2) Arts. 66 y 68: de las horas extra de la semana, las primeras (9 en 2026 y 2027, hasta 12 en 2030) son dobles y las
 *    siguientes triples; lo que pasa de 4 h triples excede el máximo legal (se paga, pero no estaba permitido).
 * 3) Se señalan los días de más de 12 h, con más de 4 h extra y las horas extra en más de 4 días de la semana.
 */
function aplicarLimitesSemanales(filas) {
  const semanas = new Map();
  const orden = [...filas].sort((a, b) => (a.fecha === b.fecha
    ? String(a.entrada?.utc ?? '').localeCompare(String(b.entrada?.utc ?? '')) : a.fecha < b.fecha ? -1 : 1));
  const marcar = (f, i) => { if (!f.incidencias.includes(i)) f.incidencias.push(i); };
  for (const f of orden) {
    const lunes = sumarDias(f.fecha, -diaSemana(f.fecha));
    const clave = `${f.empleado_id}|${lunes}`;
    let s = semanas.get(clave);
    if (!s) {
      s = { lim: limitesDelAnio(Number(sumarDias(lunes, 6).slice(0, 4))), ord: 0, extra: 0, porDia: new Map(), diasExtra: new Set() };
      semanas.set(clave, s);
    }
    const topeOrd = s.lim.jornada_semanal_h * 60;
    const topeDobles = s.lim.extra_doble_h * 60;
    const topeLegal = topeDobles + s.lim.extra_triple_h * 60;

    const ord = f.ordinarias_min || 0;
    const exceso = Math.max(0, Math.min(ord, s.ord + ord - topeOrd));
    if (exceso) {
      f.ordinarias_min = ord - exceso;
      f.extra_min = (f.extra_min || 0) + exceso;
      f.extra_semanal_min = exceso;
      if (f.extra_min >= MIN_EXTRA) marcar(f, 'horas_extra');
    }
    s.ord += ord - exceso;

    const extra = f.extra_min || 0;
    f.extra_dobles_min = Math.min(extra, Math.max(0, topeDobles - s.extra));
    f.extra_triples_min = extra - f.extra_dobles_min;
    f.extra_fuera_ley_min = Math.min(extra, Math.max(0, s.extra + extra - topeLegal));
    s.extra += extra;
    if (f.extra_fuera_ley_min) marcar(f, 'extra_excede_semana');

    if (f.minutos != null) {
      const delDia = (s.porDia.get(f.fecha) || 0) + f.minutos;
      s.porDia.set(f.fecha, delDia);
      if (delDia > MAX_DIA_MIN) marcar(f, 'mas_12h');
    }
    if (extra > MAX_EXTRA_DIA_MIN) marcar(f, 'extra_mas_4h');
    if (extra >= MIN_EXTRA) {
      s.diasExtra.add(f.fecha);
      if (s.diasExtra.size > MAX_DIAS_EXTRA) marcar(f, 'extra_mas_4_dias');
    }
  }
}

function vistaChecada(c, tz) {
  if (!c) return null;
  const ef = partesLocales(c.efectiva, tz);
  const or = partesLocales(c.original, tz);
  const local = (v) => (v ? (({ fecha, hora }) => `${fecha} ${hora}`)(partesLocales(v, tz)) : null);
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
    // Registro hecho sin conexión: cuándo llegó al servidor
    contingencia: Boolean(c.contingencia),
    recibido: c.contingencia ? local(c.recibido_en) : null,
  };
}

function construirFila({ emp, fecha, turno, inicio, fin, tramos, justificacion, tz, tolerancia, limiteMin, ahora, otraJornada = false, flexible = false }) {
  const programado = Boolean(inicio) || flexible;
  // Sin hora de entrada fija, la falta se marca hasta que termina el día
  const finDia = flexible ? localAUtc(sumarDias(fecha, 1), '00:00', tz) : null;
  const vistas = tramos.map((j) => ({ entrada: vistaChecada(j.entrada, tz), salida: vistaChecada(j.salida, tz), sinSalida: Boolean(j.sinSalida) }));
  const primero = vistas[0];
  const ultimo = vistas[vistas.length - 1];
  const entrada = primero?.entrada ?? null;
  const salida = ultimo?.salida ?? null;
  const checadas = vistas.flatMap((t) => [t.entrada, t.salida]).filter(Boolean);
  const inc = [];
  let minutos = null;
  let descanso = 0;
  let descansoProgramado = false;
  let retardo = 0;
  let extra = 0;
  let estado = 'ok';

  // Los cálculos usan minutos completos, igual que las horas que se muestran (HH:MM, sin segundos)
  const completos = vistas.filter((t) => t.entrada && t.salida);
  if (completos.length) minutos = completos.reduce((s, t) => s + minutoDe(t.salida.utc) - minutoDe(t.entrada.utc), 0);
  // Descanso registrado: el tiempo entre la salida de un tramo y la entrada del siguiente
  for (let i = 1; i < vistas.length; i++) {
    if (vistas[i - 1].salida && vistas[i].entrada) descanso += minutoDe(vistas[i].entrada.utc) - minutoDe(vistas[i - 1].salida.utc);
  }
  // Si el turno tiene comida que no cuenta como jornada y no se registró la salida a comer, se descuenta la del horario,
  // siempre que el tiempo trabajado sea de al menos la mitad del horario (si se fue temprano, no se descuenta).
  if (turno?.descanso_min > 0 && vistas.length === 1 && minutos != null && minutos >= (turno.horas * 60) / 2) {
    descanso = turno.descanso_min;
    descansoProgramado = true;
    minutos = Math.max(0, minutos - turno.descanso_min);
  }
  if (inicio && entrada) {
    const tarde = minutoDe(entrada.utc) - minutoDe(inicio);
    if (tarde > tolerancia) { retardo = tarde; inc.push('retardo'); }
  }
  if (programado && !vistas.length) {
    if (justificacion) { inc.push(`justificada:${justificacion.tipo}`); estado = 'justificada'; }
    else if (ahora < (inicio ?? finDia)) estado = 'pendiente';
    else if (flexible || ahora - inicio > tolerancia * 60000) { inc.push('falta'); estado = 'falta'; }
    else estado = 'pendiente';
  }
  if (vistas.some((t) => !t.entrada)) inc.push('omision_entrada');
  // Un tramo intermedio sin salida es una omisión; el último puede seguir en curso
  if (vistas.slice(0, -1).some((t) => t.entrada && !t.salida)) inc.push('omision_salida');
  if (ultimo?.entrada && !ultimo.salida) {
    const limite = fin ? fin.getTime() + GRACIA_SALIDA : new Date(ultimo.entrada.utc).getTime() + limiteMin * 60000;
    if (ultimo.sinSalida || ahora.getTime() > limite) { if (!inc.includes('omision_salida')) inc.push('omision_salida'); }
    else estado = 'en_curso';
  }
  if (checadas.some((c) => c.dentro_geocerca === 0)) inc.push('fuera_geocerca');
  // Registro desde el celular sin ubicación (permitido cuando la empresa no exige la zona): se señala para revisarlo
  if (checadas.some((c) => c.origen === 'movil' && c.lat == null)) inc.push('sin_ubicacion');
  const ordinariasProgramadas = turno ? Math.max(0, Math.round(turno.horas * 60) - (turno.descanso_min || 0)) : null;
  // Día de descanso según su turno (art. 73 LFT): si lo trabaja, se paga aparte; no son horas ordinarias.
  const descansoSegunTurno = Boolean(turno) && !programado && !otraJornada && !turnoTrabajaEn(turno, fecha);
  let descansoLaborado = 0;
  if (minutos != null && turno) {
    if (programado) extra = Math.max(0, minutos - ordinariasProgramadas);
    // Segunda jornada en un día en que ya trabajó su turno: todo es tiempo extra
    else if (otraJornada) extra = minutos;
    // Descanso trabajado: hasta la duración de su jornada normal es descanso trabajado; lo que pase de ahí, extra
    else if (descansoSegunTurno) { descansoLaborado = Math.min(minutos, ordinariasProgramadas); extra = minutos - descansoLaborado; }
    else extra = Math.max(0, minutos - ordinariasProgramadas);
    if (extra >= MIN_EXTRA) inc.push('horas_extra');
  }
  if (minutos != null && minutos > limiteMin) inc.push('jornada_excedida');
  if (!programado && vistas.length) inc.push(descansoSegunTurno ? 'descanso_laborado' : 'no_programado');
  // Art. 71 LFT: prima dominical (25 % mínimo) para quien trabaja el domingo como día normal. Si el domingo era su descanso,
  // se paga según el art. 73 (doble, además del salario del descanso) y no genera la prima (tesis, registros 215695 y 198941).
  const primaDominical = diaSemana(fecha) === 6 && vistas.length > 0 && !descansoSegunTurno;
  if (primaDominical) inc.push('domingo');
  if (checadas.some((c) => c.corregida)) inc.push('corregida');
  if (checadas.some((c) => c.contingencia)) inc.push('contingencia');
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
    horario: inicio ? `${fmtHora(inicio)} a ${fmtHora(fin)}` : flexible ? `flexible, ${turno.horas} h` : null,
    flexible,
    entrada,
    salida,
    tramos: vistas.map(({ entrada: e, salida: s }) => ({ entrada: e, salida: s })),
    minutos,
    descanso_min: vistas.length ? descanso : 0,
    descanso_programado: descansoProgramado,
    ordinarias_min: minutos == null ? null : minutos - extra - descansoLaborado,
    descanso_laborado_min: descansoLaborado,
    prima_dominical: primaDominical,
    extra_dobles_min: 0,
    extra_triples_min: 0,
    extra_semanal_min: 0,
    extra_fuera_ley_min: 0,
    retardo_min: retardo,
    extra_min: extra,
    incidencias: inc,
    estado,
  };
}
