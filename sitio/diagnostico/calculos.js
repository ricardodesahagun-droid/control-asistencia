// Cálculos del diagnóstico de la reforma de jornada laboral. Sin pantalla ni dependencias, para poder revisarlos y probarlos
// (test/diagnostico.test.js). Usa las mismas reglas que el sistema (server/services/jornada.js) y que la página principal.

// Reforma a la LFT, DOF 1 de mayo de 2026 (transitorios Segundo y Cuarto): jornada ordinaria semanal máxima (art. 59)
// y horas extra semanales que se pagan al doble (art. 66). Aplica a todos los centros de trabajo, sin importar su tamaño.
export const JORNADA_SEMANAL_H = { 2026: 48, 2027: 46, 2028: 44, 2029: 42, 2030: 40 };
export const EXTRA_DOBLE_H = { 2026: 9, 2027: 9, 2028: 10, 2029: 11, 2030: 12 };
export const EXTRA_TRIPLE_H = 4; // art. 68: lo que pasa del tope del art. 66, máximo 4 h más a la semana, se paga al triple
export const MAX_DIA_MIN = 12 * 60; // art. 68: jornada ordinaria más extraordinaria, nunca más de 12 h diarias
export const MAX_EXTRA_DIA_MIN = 4 * 60; // art. 66: hasta 4 h extra al día...
export const MAX_DIAS_EXTRA = 4; // ...en un máximo de 4 días a la semana
export const PRIMA_DOMINICAL = 0.25; // art. 71: al menos 25 % del salario diario por domingo trabajado
export const ANIOS = [2027, 2028, 2029, 2030];

// Disposiciones de la STPS (DOF 16 de diciembre de 2026): obligación del registro electrónico por tamaño del centro de trabajo.
// Mismas fechas que la sección «¿Te toca?» de sitio/index.html (las pruebas revisan que coincidan).
export const OBLIGACION = [
  { desde: 251, rango: '251 o más', fecha: '2027-05-01' },
  { desde: 51, rango: '51 a 250', fecha: '2029-01-01' },
  { desde: 11, rango: '11 a 50', fecha: '2030-01-01' },
];
export const RANGO_EXENTO = '1 a 10';

export const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']; // la semana va de lunes a domingo
export const DOMINGO = 6;

const redondear = (x) => Math.round(x * 100) / 100;

/** Límites legales del año (antes de 2026 rigen los de 2026; desde 2030, los de 2030) */
export function limitesDelAnio(anio) {
  const a = Math.min(2030, Math.max(2026, anio));
  return { jornada_semanal_h: JORNADA_SEMANAL_H[a], extra_doble_h: EXTRA_DOBLE_H[a], extra_triple_h: EXTRA_TRIPLE_H };
}

/** Fecha de hoy (AAAA-MM-DD) en la Ciudad de México */
export function hoyMexico(ahora = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ahora);
}

/** Días naturales de la fecha a a la fecha b (AAAA-MM-DD); negativo si b ya pasó */
export function diasEntre(a, b) {
  const utc = (f) => { const [y, m, d] = f.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((utc(b) - utc(a)) / 86400000);
}

/**
 * Diagnóstico de un centro de trabajo según cuántas personas trabajan en él.
 * Devuelve { valido: false } si el número no es un entero de 1 o más.
 */
export function diagnosticarCentro(personas, hoy) {
  if (!Number.isInteger(personas) || personas < 1) return { valido: false };
  const regla = OBLIGACION.find((r) => personas >= r.desde);
  if (!regla) return { valido: true, obligado: false, rango: RANGO_EXENTO };
  const dias = diasEntre(hoy, regla.fecha);
  return { valido: true, obligado: true, rango: regla.rango, fecha: regla.fecha, dias: Math.max(0, dias), vigente: dias <= 0 };
}

/** 'HH:MM' → minutos desde la medianoche (NaN si no es una hora válida) */
export function minutosDeHora(hora) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hora ?? '').trim());
  if (!m) return NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h > 23 || min > 59 ? NaN : h * 60 + min;
}

/**
 * Minutos trabajados en un día: de la entrada a la salida, menos la comida (que no cuenta como jornada).
 * Si la salida es igual o anterior a la entrada, el turno termina al día siguiente. NaN si los datos no sirven.
 */
export function minutosDelDia({ entrada, salida, comida = 0 }) {
  const e = minutosDeHora(entrada);
  const s = minutosDeHora(salida);
  const c = Number(comida) || 0;
  if (Number.isNaN(e) || Number.isNaN(s) || c < 0) return NaN;
  const bruto = s > e ? s - e : s + 1440 - e;
  const neto = bruto - c;
  return neto > 0 ? neto : NaN;
}

/**
 * Calcula un puesto para un año.
 * puesto = { personas, salarioDiario, dias: [7 × { trabaja, entrada, salida, comida }] } con los días de lunes a domingo.
 * Como en el sistema: la semana va de lunes a domingo y las horas ordinarias que pasan de la jornada semanal máxima del año
 * son extra (se cargan a los últimos días de la semana); las primeras son dobles, las siguientes (hasta 4) triples y lo
 * que pasa de ahí excede el máximo legal (se paga triple, pero no está permitido).
 * Salario por hora (supuesto acordado): salario diario entre las horas de la jornada diaria ordinaria del puesto; si los
 * días tienen distinta duración, se usa el promedio de los días que trabaja.
 */
export function calcularPuesto(puesto, anio) {
  const lim = limitesDelAnio(anio);
  const topeOrd = lim.jornada_semanal_h * 60;
  const topeDobles = lim.extra_doble_h * 60;
  const topeLegal = topeDobles + lim.extra_triple_h * 60;

  const errores = [];
  const porDia = (puesto.dias || []).slice(0, 7).map((d, i) => {
    if (!d || !d.trabaja) return null;
    const min = minutosDelDia(d);
    if (Number.isNaN(min)) { errores.push(i); return null; }
    return min;
  });
  while (porDia.length < 7) porDia.push(null);

  const trabajados = porDia.filter((m) => m != null);
  const semanaMin = trabajados.reduce((a, b) => a + b, 0);
  const extraPorDia = Array(7).fill(0);
  let acumulado = 0;
  porDia.forEach((m, i) => {
    if (m == null) return;
    extraPorDia[i] = Math.max(0, Math.min(m, acumulado + m - topeOrd));
    acumulado += m;
  });

  const extraMin = extraPorDia.reduce((a, b) => a + b, 0);
  const doblesMin = Math.min(extraMin, topeDobles);
  const triplesMin = extraMin - doblesMin;
  const fueraDeLeyMin = Math.max(0, extraMin - topeLegal);
  const diasConExtra = extraPorDia.filter((m) => m > 0).length;

  const alertas = {
    excede_semana: extraMin > 0,
    fuera_de_ley: fueraDeLeyMin > 0,
    dias_mas_12h: porDia.map((m, i) => (m != null && m > MAX_DIA_MIN ? i : -1)).filter((i) => i >= 0),
    dias_extra_mas_4h: extraPorDia.map((m, i) => (m > MAX_EXTRA_DIA_MIN ? i : -1)).filter((i) => i >= 0),
    extra_mas_4_dias: diasConExtra > MAX_DIAS_EXTRA,
    sin_descanso: trabajados.length === 7, // art. 69: un día de descanso por cada seis de trabajo
  };

  const personas = Number.isInteger(puesto.personas) && puesto.personas > 0 ? puesto.personas : 1;
  const salario = Number(puesto.salarioDiario);
  const domingo = porDia[DOMINGO] != null;
  const horasDiarias = trabajados.length ? semanaMin / trabajados.length / 60 : 0;
  const mismaDuracion = trabajados.every((m) => m === trabajados[0]);

  let costo = null;
  if (salario > 0 && horasDiarias > 0) {
    const hora = salario / horasDiarias;
    const dobles = (doblesMin / 60) * hora * 2;
    const triples = (triplesMin / 60) * hora * 3;
    const prima = domingo ? salario * PRIMA_DOMINICAL : 0;
    const persona = { dobles: redondear(dobles), triples: redondear(triples), extra: redondear(dobles + triples), prima: redondear(prima) };
    persona.total = redondear(persona.extra + persona.prima);
    const multiplicar = (k) => Object.fromEntries(Object.entries(persona).map(([c, v]) => [c, redondear(v * k)]));
    costo = { salario_hora: redondear(hora), persona, puesto: multiplicar(personas), puesto_anual: multiplicar(personas * 52) };
  }

  return {
    anio, limites: lim, errores, personas,
    minutos_por_dia: porDia, extra_por_dia: extraPorDia,
    dias_trabajados: trabajados.length, semana_min: semanaMin,
    horas_diarias: redondear(horasDiarias), misma_duracion: mismaDuracion,
    extra_min: extraMin, dobles_min: doblesMin, triples_min: triplesMin, fuera_de_ley_min: fueraDeLeyMin,
    trabaja_domingo: domingo, alertas, costo,
  };
}

/** Horas extra por semana del puesto en cada año del calendario de la reforma */
export function extraPorAnio(puesto) {
  return ANIOS.map((anio) => ({ anio, extra_min: calcularPuesto(puesto, anio).extra_min }));
}

/** Suma de costos de varios puestos ya calculados (los que no tienen salario no suman) */
export function totales(resultados) {
  const t = { semana: { extra: 0, prima: 0, total: 0 }, anio: { extra: 0, prima: 0, total: 0 }, sin_salario: 0 };
  for (const r of resultados) {
    if (!r.costo) { t.sin_salario++; continue; }
    for (const c of ['extra', 'prima', 'total']) {
      t.semana[c] = redondear(t.semana[c] + r.costo.puesto[c]);
      t.anio[c] = redondear(t.anio[c] + r.costo.puesto_anual[c]);
    }
  }
  return t;
}

/** Mensaje de WhatsApp para «Avísame cuando salga el kit» (nombre y empresa son opcionales) */
export function mensajeKit({ nombre = '', empresa = '' } = {}) {
  const n = String(nombre).trim();
  const e = String(empresa).trim();
  let quien = '';
  if (n && e) quien = ` Soy ${n}, de ${e}.`;
  else if (n) quien = ` Soy ${n}.`;
  else if (e) quien = ` Escribo de ${e}.`;
  return `Hola.${quien} Hice el diagnóstico de la reforma de jornada laboral en jornadalibre.tech. Avísame cuando salga el kit.`;
}

export const WHATSAPP = '525653481370';
export function enlaceKit(datos) {
  return `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(mensajeKit(datos))}`;
}
