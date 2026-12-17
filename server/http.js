// Utilidades HTTP: errores y validación de entradas.

export class ErrorHttp extends Error {
  constructor(status, mensaje, codigo) {
    super(mensaje);
    this.status = status;
    this.codigo = codigo;
  }
}

export const falla = (status, mensaje, codigo) => { throw new ErrorHttp(status, mensaje, codigo); };

/** Texto limpio. opciones: { requerido, max, min, nombre } */
export function texto(v, { requerido = false, max = 200, min = 0, nombre = 'campo' } = {}) {
  if (v === undefined || v === null || v === '') {
    if (requerido) falla(400, `El ${nombre} es obligatorio.`);
    return null;
  }
  if (typeof v !== 'string' && typeof v !== 'number') falla(400, `El ${nombre} no es válido.`);
  // Quita caracteres de control (excepto saltos de línea y tabulador)
  const s = String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (requerido && !s) falla(400, `El ${nombre} es obligatorio.`);
  if (s.length > max) falla(400, `El ${nombre} excede ${max} caracteres.`);
  if (s.length < min) falla(400, `El ${nombre} debe tener al menos ${min} caracteres.`);
  return s || null;
}

export function numero(v, { requerido = false, min = -Infinity, max = Infinity, entero = false, nombre = 'valor' } = {}) {
  // Solo números o texto con un número: evita que false, [] o "   " se conviertan en 0
  if (typeof v !== 'number' && typeof v !== 'string' && v !== undefined && v !== null) falla(400, `El ${nombre} no es válido.`);
  if (typeof v === 'string') v = v.trim();
  if (v === undefined || v === null || v === '') {
    if (requerido) falla(400, `El ${nombre} es obligatorio.`);
    return null;
  }
  const n = Number(v);
  if (!Number.isFinite(n) || (entero && !Number.isInteger(n))) falla(400, `El ${nombre} no es válido.`);
  if (n < min || n > max) falla(400, `El ${nombre} está fuera de rango.`);
  return n;
}

export function opcion(v, opciones, { requerido = true, nombre = 'valor' } = {}) {
  if ((v === undefined || v === null || v === '') && !requerido) return null;
  if (!opciones.includes(v)) falla(400, `El ${nombre} no es válido.`);
  return v;
}

export const booleano = (v) => v === true || v === 1 || v === '1' || v === 'true';

export function ipDe(req) {
  return req.ip || req.socket?.remoteAddress || null;
}

export function leerCookies(req) {
  const out = {};
  for (const parte of (req.headers.cookie || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0) {
      try { out[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim()); } catch { /* ignorar */ }
    }
  }
  return out;
}
