// Llaves de acceso (WebAuthn / passkeys) sin dependencias externas.
//
// El celular guarda una llave privada que solo usa después de que su dueño lo desbloquea (huella, rostro o PIN).
// El servidor recibe únicamente la llave pública y, en cada registro, una firma. Nunca recibe la huella ni el rostro.
//
// Se acepta attestation "none": no se verifica el fabricante del celular, solo que la firma sea de la llave registrada.
import crypto from 'node:crypto';
import { falla } from './http.js';

export const b64url = (buf) => Buffer.from(buf).toString('base64url');
const deB64url = (v, nombre) => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]*={0,2}$/.test(v) || v.length > 20000) falla(400, `La ${nombre} no es válida.`);
  return Buffer.from(v, 'base64url');
};

// ---------- CBOR mínimo (RFC 8949): lo necesario para leer lo que envía el celular ----------
export function leerCbor(buf, inicio = 0) {
  let i = inicio;
  const necesita = (n) => { if (i + n > buf.length) throw new Error('CBOR incompleto'); };
  const leer = (profundidad = 0) => {
    if (profundidad > 16) throw new Error('CBOR demasiado anidado');
    necesita(1);
    const b = buf[i++];
    const mayor = b >> 5;
    const info = b & 31;
    let v;
    if (info < 24) v = info;
    else if (info === 24) { necesita(1); v = buf[i]; i += 1; }
    else if (info === 25) { necesita(2); v = buf.readUInt16BE(i); i += 2; }
    else if (info === 26) { necesita(4); v = buf.readUInt32BE(i); i += 4; }
    else if (info === 27) { necesita(8); v = Number(buf.readBigUInt64BE(i)); i += 8; }
    else throw new Error('CBOR no soportado');
    switch (mayor) {
      case 0: return v;
      case 1: return -1 - v;
      case 2: { necesita(v); const s = buf.subarray(i, i + v); i += v; return Buffer.from(s); }
      case 3: { necesita(v); const s = buf.toString('utf8', i, i + v); i += v; return s; }
      case 4: { if (v > 1000) throw new Error('CBOR demasiado grande'); const a = []; for (let k = 0; k < v; k++) a.push(leer(profundidad + 1)); return a; }
      case 5: {
        if (v > 1000) throw new Error('CBOR demasiado grande');
        const m = new Map();
        for (let k = 0; k < v; k++) { const clave = leer(profundidad + 1); m.set(clave, leer(profundidad + 1)); }
        return m;
      }
      case 7: if (info === 20) return false; if (info === 21) return true; if (info === 22) return null; throw new Error('CBOR no soportado');
      default: throw new Error('CBOR no soportado');
    }
  };
  const valor = leer();
  return { valor, fin: i };
}

// ---------- Datos del autenticador ----------
const BANDERA_PRESENCIA = 0x01; // la persona tocó o confirmó
const BANDERA_VERIFICADO = 0x04; // la persona desbloqueó con huella, rostro o PIN
const BANDERA_CREDENCIAL = 0x40;

function leerDatosAutenticador(datos) {
  if (datos.length < 37) throw new Error('datos del autenticador incompletos');
  const r = { rpIdHash: datos.subarray(0, 32), banderas: datos[32], contador: datos.readUInt32BE(33) };
  if (r.banderas & BANDERA_CREDENCIAL) {
    if (datos.length < 55) throw new Error('credencial incompleta');
    const largo = datos.readUInt16BE(53);
    if (largo < 1 || largo > 1023 || 55 + largo > datos.length) throw new Error('credencial incompleta');
    r.credencialId = datos.subarray(55, 55 + largo);
    const { valor } = leerCbor(datos, 55 + largo);
    r.llaveCose = valor;
  }
  return r;
}

/** Convierte una llave COSE (la que entrega el celular) a JWK, que Node usa directamente. */
function coseAJwk(cose) {
  if (!(cose instanceof Map)) throw new Error('llave pública no válida');
  const kty = cose.get(1);
  const alg = cose.get(3);
  const b = (k) => { const v = cose.get(k); if (!Buffer.isBuffer(v)) throw new Error('llave pública incompleta'); return b64url(v); };
  if (kty === 2 && alg === -7 && cose.get(-1) === 1) return { alg, jwk: { kty: 'EC', crv: 'P-256', x: b(-2), y: b(-3) } };
  if (kty === 3 && alg === -257) return { alg, jwk: { kty: 'RSA', n: b(-1), e: b(-2) } };
  if (kty === 1 && alg === -8 && cose.get(-1) === 6) return { alg, jwk: { kty: 'OKP', crv: 'Ed25519', x: b(-2) } };
  throw new Error('tipo de llave no soportado');
}

function verificarFirma(alg, jwk, datos, firma) {
  const llave = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  if (alg === -7) return crypto.verify('sha256', datos, { key: llave, dsaEncoding: 'der' }, firma);
  if (alg === -257) return crypto.verify('sha256', datos, llave, firma);
  if (alg === -8) return crypto.verify(null, datos, llave, firma);
  return false;
}

// ---------- Retos de un solo uso ----------
const retos = new Map();
const VIGENCIA_RETO_MS = 3 * 60000;

/** Crea un reto para la sesión y propósito indicados ('registro' o 'checar'). */
export function nuevoReto(sesion, proposito) {
  const reto = b64url(crypto.randomBytes(32));
  retos.set(`${sesion}:${proposito}`, { reto, expira: Date.now() + VIGENCIA_RETO_MS });
  return reto;
}

function consumirReto(sesion, proposito, recibido) {
  const clave = `${sesion}:${proposito}`;
  const r = retos.get(clave);
  retos.delete(clave);
  if (!r || r.expira < Date.now()) falla(400, 'La confirmación tardó demasiado. Intente de nuevo.');
  const a = Buffer.from(String(recibido));
  const b = Buffer.from(r.reto);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) falla(400, 'La confirmación no corresponde a esta solicitud. Intente de nuevo.');
}

setInterval(() => {
  const ahora = Date.now();
  for (const [k, r] of retos) if (r.expira < ahora) retos.delete(k);
}, 60000).unref();

/** Dirección exacta (origen) y dominio (rpId) con los que el navegador firma. */
export function sitioDe(req) {
  // El origen y el rpId salen del mismo encabezado Host, para que nunca discrepen entre sí.
  const host = req.get('host');
  let rpId;
  try { rpId = new URL(`http://${host}`).hostname; } catch { rpId = ''; }
  if (!host || !rpId) falla(400, 'La solicitud no indica la dirección del sistema.');
  return { origen: `${req.protocol}://${host}`, rpId };
}

function leerDatosCliente(texto, tipoEsperado, sesion, proposito, origen) {
  let cd;
  try { cd = JSON.parse(texto.toString('utf8')); } catch { falla(400, 'La respuesta del celular no es válida.'); }
  if (!cd || typeof cd !== 'object' || Array.isArray(cd) || cd.type !== tipoEsperado) falla(400, 'La respuesta del celular no es válida.');
  consumirReto(sesion, proposito, cd.challenge);
  if (cd.origin !== origen) falla(400, 'La llave se usó desde otra dirección. Abra el sistema desde su dirección habitual.');
}

function exigirBanderas(datos, rpId) {
  if (!crypto.timingSafeEqual(datos.rpIdHash, crypto.createHash('sha256').update(rpId).digest())) {
    falla(400, 'La llave pertenece a otra dirección del sistema. Pida a RR. HH. que la quite y regístrela de nuevo.');
  }
  if (!(datos.banderas & BANDERA_PRESENCIA)) falla(400, 'No se confirmó la llave en el celular.');
  if (!(datos.banderas & BANDERA_VERIFICADO)) falla(400, 'El celular no pidió su huella, rostro o PIN. Active el bloqueo de pantalla e intente de nuevo.');
}

/**
 * Verifica el registro de una llave nueva.
 * Devuelve { credencialId, llavePublica (JWK en texto), algoritmo, contador }.
 */
export function verificarRegistro(respuesta, { sesion, origen, rpId }) {
  const r = respuesta || {};
  const clientData = deB64url(r.clientDataJSON, 'respuesta del celular');
  const attObj = deB64url(r.attestationObject, 'respuesta del celular');
  leerDatosCliente(clientData, 'webauthn.create', sesion, 'registro', origen);
  let datos;
  let llave;
  try {
    const { valor } = leerCbor(attObj);
    if (!(valor instanceof Map) || !Buffer.isBuffer(valor.get('authData'))) throw new Error('sin authData');
    datos = leerDatosAutenticador(valor.get('authData'));
    if (!datos.credencialId) throw new Error('sin credencial');
    llave = coseAJwk(datos.llaveCose);
    // Confirma que la llave sea utilizable y de tamaño razonable antes de guardarla.
    const pub = crypto.createPublicKey({ key: llave.jwk, format: 'jwk' });
    if (llave.alg === -257 && pub.asymmetricKeyDetails.modulusLength < 2048) throw new Error('llave RSA corta');
  } catch {
    falla(400, 'El celular entregó una llave que el sistema no reconoce.');
  }
  exigirBanderas(datos, rpId);
  const credencialId = b64url(datos.credencialId);
  if (r.id !== credencialId) falla(400, 'La respuesta del celular no es válida.');
  return { credencialId, llavePublica: JSON.stringify(llave.jwk), algoritmo: llave.alg, contador: datos.contador };
}

/**
 * Verifica la firma de un registro de entrada o salida con una llave ya guardada.
 * `buscarLlave(credencialId)` devuelve la fila guardada o null. Devuelve { llave, contador }.
 */
export function verificarFirmaRegistro(respuesta, { sesion, origen, rpId, buscarLlave }) {
  const r = respuesta || {};
  if (typeof r.id !== 'string') falla(400, 'Falta confirmar con la llave del celular.');
  const llave = buscarLlave(r.id);
  if (!llave) falla(403, 'Esta llave no está registrada a su nombre. Regístrela en Mi cuenta.');
  if (llave.rp_id !== rpId) falla(400, 'La llave pertenece a otra dirección del sistema. Pida a RR. HH. que la quite y regístrela de nuevo.');
  const clientData = deB64url(r.clientDataJSON, 'respuesta del celular');
  const authData = deB64url(r.authenticatorData, 'respuesta del celular');
  const firma = deB64url(r.signature, 'firma');
  leerDatosCliente(clientData, 'webauthn.get', sesion, 'checar', origen);
  let datos;
  try { datos = leerDatosAutenticador(authData); } catch { falla(400, 'La respuesta del celular no es válida.'); }
  exigirBanderas(datos, rpId);
  const firmado = Buffer.concat([authData, crypto.createHash('sha256').update(clientData).digest()]);
  let ok = false;
  try { ok = verificarFirma(llave.algoritmo, JSON.parse(llave.llave_publica), firmado, firma); } catch { ok = false; }
  if (!ok) falla(400, 'La firma de la llave no es válida.');
  // Si el celular lleva cuenta de usos, debe avanzar siempre: si no, la llave pudo haberse copiado.
  if ((datos.contador !== 0 || llave.contador !== 0) && datos.contador <= llave.contador) {
    falla(400, 'La llave parece duplicada. Pida a RR. HH. que la quite y regístrela de nuevo.');
  }
  return { llave, contador: datos.contador };
}
