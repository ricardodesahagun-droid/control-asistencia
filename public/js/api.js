// Cliente de la API: envía el token CSRF y normaliza errores.
let csrf = null;
export const fijarCsrf = (t) => { csrf = t; };
export const hayCsrf = () => Boolean(csrf);

export class ErrorApi extends Error {
  constructor(status, mensaje, codigo) { super(mensaje); this.status = status; this.codigo = codigo; }
}

let alExpirar = () => {};
export const alSesionExpirada = (fn) => { alExpirar = fn; };

export async function api(ruta, { metodo = 'GET', datos, consulta } = {}) {
  let url = `/api${ruta}`;
  if (consulta) {
    const q = new URLSearchParams(Object.entries(consulta).filter(([, v]) => v !== '' && v != null));
    if ([...q].length) url += `?${q}`;
  }
  const opciones = { method: metodo, credentials: 'same-origin', headers: {} };
  if (datos !== undefined) {
    opciones.headers['Content-Type'] = 'application/json';
    opciones.body = JSON.stringify(datos);
  }
  if (metodo !== 'GET' && csrf) opciones.headers['X-CSRF-Token'] = csrf;
  let r;
  try {
    r = await fetch(url, opciones);
  } catch {
    throw new ErrorApi(0, 'Sin conexión con el servidor. Revise su conexión a internet.');
  }
  let cuerpo = null;
  try { cuerpo = await r.json(); } catch { /* sin cuerpo */ }
  if (!r.ok) {
    const err = new ErrorApi(r.status, cuerpo?.error || `Error ${r.status}`, cuerpo?.codigo);
    if (r.status === 401 && !ruta.startsWith('/auth/')) alExpirar();
    throw err;
  }
  return cuerpo;
}

export const urlApi = (ruta, consulta = {}) => {
  const q = new URLSearchParams(Object.entries(consulta).filter(([, v]) => v !== '' && v != null));
  return `/api${ruta}${[...q].length ? `?${q}` : ''}`;
};
