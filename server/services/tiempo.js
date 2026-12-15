// Utilidades de fecha/hora con zona horaria (sin dependencias).
// Todo se guarda en UTC; se convierte a la zona de la empresa para mostrar y calcular jornadas.

const cacheFmt = new Map();
function fmt(tz) {
  if (!cacheFmt.has(tz)) {
    cacheFmt.set(tz, new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }));
  }
  return cacheFmt.get(tz);
}

/** Partes locales de un instante UTC */
export function partesLocales(fecha, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(fecha)).map((x) => [x.type, x.value]));
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}`, segundos: p.second };
}

/** Desfase (min) de la zona respecto a UTC en un instante dado */
function desfaseMin(instante, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(instante).map((x) => [x.type, x.value]));
  const comoUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return (comoUtc - Math.floor(instante.getTime() / 1000) * 1000) / 60000;
}

/** Convierte fecha (YYYY-MM-DD) + hora (HH:MM) locales de la zona a un Date UTC */
export function localAUtc(fecha, hora, tz) {
  const [y, m, d] = fecha.split('-').map(Number);
  const [hh, mm] = hora.split(':').map(Number);
  const supuesto = Date.UTC(y, m - 1, d, hh, mm);
  let off = desfaseMin(new Date(supuesto), tz);
  let real = supuesto - off * 60000;
  const off2 = desfaseMin(new Date(real), tz);
  if (off2 !== off) real = supuesto - off2 * 60000;
  return new Date(real);
}

export function sumarDias(fecha, n) {
  const [y, m, d] = fecha.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

export function diasEntre(desde, hasta) {
  const a = Date.UTC(...desde.split('-').map((v, i) => (i === 1 ? v - 1 : +v)));
  const b = Date.UTC(...hasta.split('-').map((v, i) => (i === 1 ? v - 1 : +v)));
  return Math.round((b - a) / 86400000);
}

/** 0 = lunes ... 6 = domingo */
export function diaSemana(fecha) {
  const [y, m, d] = fecha.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function rangoFechas(desde, hasta) {
  const out = [];
  for (let f = desde; f <= hasta; f = sumarDias(f, 1)) out.push(f);
  return out;
}

export const hoyLocal = (tz) => partesLocales(new Date(), tz).fecha;

export function minutosAHoras(min) {
  if (min == null) return '';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${h} h ${String(m).padStart(2, '0')} min`;
}

/** Fecha YYYY-MM-DD que exista en el calendario (rechaza, por ejemplo, 2026-02-31) */
export function esFecha(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
export const esHora = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
