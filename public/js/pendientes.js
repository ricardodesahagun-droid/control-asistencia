// Registro alternativo (disposición Séptima de la STPS): si no hay conexión, el registro se guarda en este celular
// con su hora y se envía al servidor en cuanto vuelve la señal. Cada registro lleva un identificador propio, así que
// reenviarlo nunca lo duplica. Solo se envían los registros de la persona que tiene la sesión abierta.
import { api, fijarCsrf, hayCsrf } from './api.js';
import { aviso } from './ui.js';

const CLAVE = 'asistencia-pendientes-v1';
const CLAVE_RECHAZOS = 'asistencia-rechazados-v1';
const CLAVE_RELOJ = 'asistencia-reloj-v1';
const MAXIMO = 30;

const leerLista = (clave) => { try { return JSON.parse(localStorage.getItem(clave)) || []; } catch { return []; } };
const guardarLista = (clave, l) => localStorage.setItem(clave, JSON.stringify(l));

export const pendientesDe = (empleadoId) => leerLista(CLAVE).filter((p) => p.empleado_id === empleadoId)
  .sort((a, b) => (a.hora_registro < b.hora_registro ? -1 : 1));
export const rechazadosDe = (empleadoId) => leerLista(CLAVE_RECHAZOS).filter((p) => p.empleado_id === empleadoId);

export function olvidarRechazo(idCliente) {
  guardarLista(CLAVE_RECHAZOS, leerLista(CLAVE_RECHAZOS).filter((p) => p.id_cliente !== idCliente));
}

// ---------- Hora estimada del servidor sin conexión ----------
// Se usa la hora del celular corregida con la última diferencia conocida contra el servidor. Mientras la página siga
// abierta hay además un reloj que no cambia aunque alguien mueva la hora del celular (performance.now); ese reloj
// puede detenerse mientras el celular está bloqueado, y entonces se queda atrás. Por eso se toma la mayor de las dos:
// si atrasaron la hora del celular, manda el reloj de la página; si la página estuvo dormida, manda la del celular.
// El servidor guarda además la hora sin ajustar del celular y la hora en que llegó el registro.
let sincronia = null;
export function sincronizarReloj(horaServidorIso) {
  const servidor = Date.parse(horaServidorIso);
  sincronia = { servidor, perf: performance.now() };
  try { localStorage.setItem(CLAVE_RELOJ, JSON.stringify({ desfase: servidor - Date.now() })); } catch { /* */ }
}
export function horaEstimada() {
  let desfase = 0;
  try { desfase = JSON.parse(localStorage.getItem(CLAVE_RELOJ))?.desfase || 0; } catch { /* */ }
  const porCelular = Date.now() + desfase;
  return sincronia ? Math.max(porCelular, sincronia.servidor + (performance.now() - sincronia.perf)) : porCelular;
}

export const nuevoId = () => (crypto.randomUUID ? crypto.randomUUID()
  : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''));

/**
 * Guarda un registro hecho sin conexión. Devuelve el registro guardado. Si se intentó enviar y falló, se usan el
 * identificador y la hora de ese intento: así, si el envío sí llegó, el servidor lo reconoce y no lo duplica.
 */
export function guardarSinConexion({ empleadoId, tipo, pos, selfie, idCliente, hora }) {
  const lista = leerLista(CLAVE);
  if (lista.filter((p) => p.empleado_id === empleadoId).length >= MAXIMO) {
    throw new Error(`Hay ${MAXIMO} registros guardados sin enviar. Conéctese a internet para enviarlos antes de registrar más.`);
  }
  const reg = {
    id_cliente: idCliente || nuevoId(),
    empleado_id: empleadoId,
    tipo,
    hora_registro: new Date(Math.round(hora ?? horaEstimada())).toISOString(),
    hora_dispositivo: new Date().toISOString(),
    lat: pos?.lat ?? null, lng: pos?.lng ?? null, precision: pos?.precision ?? null,
    selfie: selfie || undefined,
  };
  lista.push(reg);
  try {
    guardarLista(CLAVE, lista);
  } catch {
    throw new Error('El celular no tiene espacio para guardar el registro. Libere espacio o conéctese a internet.');
  }
  return reg;
}

let enCurso = null;
/**
 * Envía los registros guardados de la persona. Se detiene si sigue sin conexión o si la sesión expiró
 * (se reintenta después); un registro que el servidor rechaza pasa a la lista de rechazados con el motivo.
 * Devuelve { enviados, rechazados, pendientes }.
 */
export function enviarPendientes(empleadoId) {
  if (!enCurso) {
    // El aviso se muestra aquí, una sola vez por envío, aunque lo pidan la aplicación y la pantalla de checar a la vez
    enCurso = enviar(empleadoId).then((r) => {
      if (r.enviados) aviso(r.enviados === 1 ? 'Se envió el registro guardado sin conexión.' : `Se enviaron ${r.enviados} registros guardados sin conexión.`);
      if (r.rechazados) aviso('Un registro guardado sin conexión no se pudo guardar. Revise el aviso en la pantalla de registro.', 'error', 7000);
      return r;
    }).finally(() => { enCurso = null; });
  }
  return enCurso;
}

// Respuestas que no dependen del registro sino de la sesión: se reintenta después, sin descartar nada
const REINTENTAR = ['CSRF', 'CAMBIAR_PASSWORD', 'DOCUMENTOS'];

async function enviar(empleadoId) {
  let enviados = 0;
  let rechazados = 0;
  const pendientes = pendientesDe(empleadoId);
  // Si la aplicación se abrió sin conexión todavía no tiene el token de seguridad de la sesión
  if (pendientes.length && !hayCsrf()) {
    try { fijarCsrf((await api('/auth/yo')).csrf); } catch { return { enviados, rechazados, pendientes: pendientes.length }; }
  }
  for (const p of pendientes) {
    try {
      const { empleado_id, ...datos } = p;
      await api('/checar/contingencia', { metodo: 'POST', datos });
      enviados++;
    } catch (e) {
      // Sin conexión, sesión vencida o falla del servidor: se queda guardado para el siguiente intento
      if (e.status === 0 || e.status === 401 || e.status === 429 || e.status >= 500 || REINTENTAR.includes(e.codigo)) break;
      rechazados++;
      guardarLista(CLAVE_RECHAZOS, [...leerLista(CLAVE_RECHAZOS), { ...p, selfie: undefined, motivo: e.message }]);
    }
    guardarLista(CLAVE, leerLista(CLAVE).filter((x) => x.id_cliente !== p.id_cliente));
  }
  return { enviados, rechazados, pendientes: pendientesDe(empleadoId).length };
}

// ---------- Copia local de la sesión, para poder abrir la pantalla de checar sin conexión ----------
const CLAVE_SESION = 'asistencia-sesion-v1';
export function guardarCopiaSesion(estado, infoChecar) {
  try {
    const previo = JSON.parse(localStorage.getItem(CLAVE_SESION) || 'null');
    const u = estado.usuario;
    localStorage.setItem(CLAVE_SESION, JSON.stringify({
      usuario: { id: u.id, numero: u.numero, nombre: u.nombre, rol: u.rol, debe_cambiar_pw: u.debe_cambiar_pw },
      empresa: estado.empresa,
      documentosPendientes: estado.documentosPendientes,
      checar: infoChecar || (previo?.usuario?.id === u.id ? previo.checar : null),
    }));
  } catch { /* sin espacio: no es crítico */ }
}
export function leerCopiaSesion() {
  try { return JSON.parse(localStorage.getItem(CLAVE_SESION) || 'null'); } catch { return null; }
}
export const borrarCopiaSesion = () => localStorage.removeItem(CLAVE_SESION);
