// Copia de los respaldos fuera del servidor, cifrada, en un almacenamiento compatible con S3
// (Backblaze B2, Cloudflare R2, Wasabi, Amazon S3, MinIO...). Sin dependencias: firma AWS Signature V4 propia.
//
// El archivo se comprime y se cifra en este servidor con AES-256-GCM, con una llave derivada (scrypt) de
// RESPALDO_CLAVE. El proveedor de almacenamiento solo recibe datos cifrados. Sin la clave no se puede recuperar.
//
// Formato del archivo: "JLR1" (4 bytes) + sal (16) + iv (12) + datos cifrados (gzip de la base) + etiqueta GCM (16).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { config } from './config.js';

const MAGIA = Buffer.from('JLR1');
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const EXTENSION = '.db.gz.cifrado';
export const CLAVE_MINIMA = 12;

const llave = (clave, sal) => crypto.scryptSync(clave, sal, 32, SCRYPT);

/** Comprime y cifra un archivo. */
export async function cifrarArchivo(origen, destino, clave) {
  const sal = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cifrador = crypto.createCipheriv('aes-256-gcm', llave(clave, sal), iv);
  const salida = fs.createWriteStream(destino);
  salida.write(Buffer.concat([MAGIA, sal, iv]));
  await pipeline(fs.createReadStream(origen), zlib.createGzip(), cifrador, salida, { end: false });
  await new Promise((ok, mal) => salida.end(cifrador.getAuthTag(), (e) => (e ? mal(e) : ok())));
}

/** Descifra y descomprime un archivo creado por cifrarArchivo. Falla si la clave es incorrecta o el archivo se alteró. */
export async function descifrarArchivo(origen, destino, clave) {
  const { size } = fs.statSync(origen);
  const fd = fs.openSync(origen, 'r');
  const cabeza = Buffer.alloc(32);
  const etiqueta = Buffer.alloc(16);
  try {
    if (size < 48) throw new Error('El archivo no es un respaldo cifrado de Jornada Libre.');
    fs.readSync(fd, cabeza, 0, 32, 0);
    fs.readSync(fd, etiqueta, 0, 16, size - 16);
  } finally { fs.closeSync(fd); }
  if (!cabeza.subarray(0, 4).equals(MAGIA)) throw new Error('El archivo no es un respaldo cifrado de Jornada Libre.');
  const descifrador = crypto.createDecipheriv('aes-256-gcm', llave(clave, cabeza.subarray(4, 20)), cabeza.subarray(20, 32));
  descifrador.setAuthTag(etiqueta);
  // Primero se descifra completo y se comprueba la etiqueta GCM; solo entonces se descomprime.
  const comprimido = `${destino}.gz.parcial`;
  const temporal = `${destino}.parcial`;
  try {
    try {
      await pipeline(fs.createReadStream(origen, { start: 32, end: size - 17 }), descifrador, fs.createWriteStream(comprimido));
    } catch (e) {
      if (/auth|unsupported state/i.test(e.message)) throw new Error('La clave no es correcta o el archivo está dañado.');
      throw e;
    }
    await pipeline(fs.createReadStream(comprimido), zlib.createGunzip(), fs.createWriteStream(temporal));
  } catch (e) {
    fs.rmSync(temporal, { force: true });
    throw e;
  } finally {
    fs.rmSync(comprimido, { force: true });
  }
  fs.renameSync(temporal, destino);
}

// ---------- Firma AWS Signature V4 ----------
const sha256 = (d) => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const codificar = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * Devuelve las cabeceras firmadas para una petición. `ruta` es la ruta ya codificada (con /),
 * `consulta` un objeto de parámetros y `cabeceras` las cabeceras adicionales que se firman.
 */
export function firmar({ metodo, host, ruta, consulta = {}, cabeceras = {}, hashCuerpo, region, accessKey, secretKey, fecha = new Date() }) {
  const amzFecha = fecha.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dia = amzFecha.slice(0, 8);
  const todas = { ...Object.fromEntries(Object.entries(cabeceras).map(([k, v]) => [k.toLowerCase(), String(v).trim()])),
    host, 'x-amz-content-sha256': hashCuerpo, 'x-amz-date': amzFecha };
  const nombres = Object.keys(todas).sort();
  const consultaCanonica = Object.keys(consulta).sort().map((k) => `${codificar(k)}=${codificar(consulta[k])}`).join('&');
  const canonica = [metodo, ruta, consultaCanonica, nombres.map((k) => `${k}:${todas[k]}\n`).join(''), nombres.join(';'), hashCuerpo].join('\n');
  const alcance = `${dia}/${region}/s3/aws4_request`;
  const aFirmar = ['AWS4-HMAC-SHA256', amzFecha, alcance, sha256(canonica)].join('\n');
  const llaveFirma = hmac(hmac(hmac(hmac(`AWS4${secretKey}`, dia), region), 's3'), 'aws4_request');
  const firma = crypto.createHmac('sha256', llaveFirma).update(aFirmar).digest('hex');
  return { ...todas, authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${alcance}, SignedHeaders=${nombres.join(';')}, Signature=${firma}` };
}

// ---------- Configuración ----------
export function configRemota(env = process.env) {
  const url = env.RESPALDO_S3_URL?.trim();
  const datos = { url, bucket: env.RESPALDO_S3_BUCKET?.trim(), accessKey: env.RESPALDO_S3_ACCESS_KEY?.trim(),
    secretKey: env.RESPALDO_S3_SECRET_KEY?.trim(), clave: env.RESPALDO_CLAVE ?? '' };
  const faltan = Object.entries({ RESPALDO_S3_URL: datos.url, RESPALDO_S3_BUCKET: datos.bucket, RESPALDO_S3_ACCESS_KEY: datos.accessKey,
    RESPALDO_S3_SECRET_KEY: datos.secretKey, RESPALDO_CLAVE: datos.clave }).filter(([, v]) => !v).map(([k]) => k);
  if (faltan.length === 5) return { activo: false };
  if (faltan.length) return { activo: false, error: `Para enviar los respaldos fuera del servidor faltan estas variables: ${faltan.join(', ')}.` };
  if (datos.clave.length < CLAVE_MINIMA) return { activo: false, error: `RESPALDO_CLAVE debe tener al menos ${CLAVE_MINIMA} caracteres.` };
  let u;
  try { u = new URL(/^https?:\/\//.test(url) ? url : `https://${url}`); } catch { return { activo: false, error: 'RESPALDO_S3_URL no es una dirección válida.' }; }
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) return { activo: false, error: 'RESPALDO_S3_URL debe usar https://.' };
  // Región: la indicada, la que trae la dirección (s3.us-west-004.backblazeb2.com, s3.us-east-2.amazonaws.com) o "auto" (Cloudflare R2)
  const region = env.RESPALDO_S3_REGION?.trim() || u.hostname.match(/^s3[.-]([a-z0-9-]+)\.(?:backblazeb2|amazonaws|wasabisys)\.com$/)?.[1]
    || (u.hostname === 's3.amazonaws.com' ? 'us-east-1' : 'auto');
  let prefijo = (env.RESPALDO_S3_PREFIJO ?? 'jornada-libre/').trim().replace(/^\/+/, '');
  if (prefijo && !prefijo.endsWith('/')) prefijo += '/';
  return { activo: true, ...datos, origen: u.origin, host: u.host, base: u.pathname.replace(/\/+$/, ''), region, prefijo,
    conservar: Math.max(1, Number(env.RESPALDOS_REMOTOS_CONSERVAR) || 30) };
}

async function peticion(c, metodo, clave, { consulta = {}, cuerpo } = {}) {
  const ruta = `${c.base}/${codificar(c.bucket)}${clave ? `/${clave.split('/').map(codificar).join('/')}` : ''}`;
  const hashCuerpo = sha256(cuerpo ?? '');
  const cabeceras = firmar({ metodo, host: c.host, ruta, consulta, hashCuerpo, region: c.region, accessKey: c.accessKey, secretKey: c.secretKey });
  delete cabeceras.host;
  const qs = new URLSearchParams(consulta).toString().replace(/\+/g, '%20');
  const r = await fetch(`${c.origen}${ruta}${qs ? `?${qs}` : ''}`, { method: metodo, headers: cabeceras, body: cuerpo, signal: AbortSignal.timeout(10 * 60000) });
  const texto = await r.text();
  if (!r.ok) {
    const codigo = texto.match(/<Code>([^<]+)<\/Code>/)?.[1];
    const mensaje = texto.match(/<Message>([^<]+)<\/Message>/)?.[1];
    throw new Error(`El almacenamiento respondió ${r.status}${codigo ? ` (${codigo})` : ''}${mensaje ? `: ${mensaje}` : ''}.`);
  }
  return texto;
}

async function listar(c) {
  const claves = [];
  let token;
  do {
    const xml = await peticion(c, 'GET', '', { consulta: { 'list-type': '2', prefix: c.prefijo, ...(token ? { 'continuation-token': token } : {}) } });
    for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) claves.push(m[1].replace(/&amp;/g, '&'));
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1] : undefined;
  } while (token);
  return claves;
}

// ---------- Estado del último envío (para mostrarlo a Administración) ----------
const archivoEstado = () => path.join(config.dataDir, 'respaldo-remoto.json');
export function leerEstado() {
  try { return JSON.parse(fs.readFileSync(archivoEstado(), 'utf8')); } catch { return {}; }
}
function guardarEstado(cambios) {
  fs.writeFileSync(archivoEstado(), JSON.stringify({ ...leerEstado(), ...cambios }, null, 2));
}

/** Cifra un respaldo local, lo sube y borra las copias remotas más antiguas que el límite. */
export async function enviarRespaldo(respaldoLocal, c = configRemota()) {
  if (!c.activo) throw new Error(c.error || 'El envío de respaldos fuera del servidor no está configurado.');
  const nombre = path.basename(respaldoLocal, '.db') + EXTENSION;
  const temporal = path.join(path.dirname(respaldoLocal), `.${nombre}`);
  const intento = new Date().toISOString();
  try {
    await cifrarArchivo(respaldoLocal, temporal, c.clave);
    const cuerpo = fs.readFileSync(temporal);
    await peticion(c, 'PUT', c.prefijo + nombre, { cuerpo });
    let borrados = 0;
    try {
      const nuestros = (await listar(c)).filter((k) => k.startsWith(c.prefijo) && k.endsWith(EXTENSION) && !k.slice(c.prefijo.length).includes('/')).sort();
      for (const viejo of nuestros.slice(0, Math.max(0, nuestros.length - c.conservar))) { await peticion(c, 'DELETE', viejo); borrados++; }
    } catch (e) {
      console.warn(`El respaldo se envió, pero no se pudieron borrar las copias antiguas: ${e.message}`);
    }
    const resultado = { archivo: nombre, bytes: cuerpo.length, borrados };
    guardarEstado({ ultimo_intento: intento, ultimo_ok: new Date().toISOString(), ultimo_archivo: nombre, ultimo_bytes: cuerpo.length, error: null });
    return resultado;
  } catch (e) {
    guardarEstado({ ultimo_intento: intento, error: e.message });
    throw e;
  } finally {
    fs.rmSync(temporal, { force: true });
  }
}

/** Resumen para la pantalla de respaldos, sin datos sensibles. */
export function resumenRemoto(c = configRemota()) {
  const estado = leerEstado();
  return { configurado: c.activo, error_configuracion: c.error || null, destino: c.activo ? `${c.host}/${c.bucket}/${c.prefijo}` : null,
    conservar: c.conservar ?? null, ultimo_ok: estado.ultimo_ok || null, ultimo_intento: estado.ultimo_intento || null,
    ultimo_bytes: estado.ultimo_bytes || null, error: estado.error || null };
}
