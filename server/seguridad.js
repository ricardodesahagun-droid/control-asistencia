import crypto from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(password) {
  const sal = crypto.randomBytes(16);
  const dk = crypto.scryptSync(password, sal, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${sal.toString('base64')}$${dk.toString('base64')}`;
}

export function verificarPassword(password, almacenado) {
  try {
    const [alg, N, r, p, sal, dk] = almacenado.split('$');
    if (alg !== 'scrypt') return false;
    const esperado = Buffer.from(dk, 'base64');
    const calc = crypto.scryptSync(password, Buffer.from(sal, 'base64'), esperado.length, {
      N: Number(N), r: Number(r), p: Number(p),
    });
    return crypto.timingSafeEqual(esperado, calc);
  } catch {
    return false;
  }
}

// Hash ficticio para igualar tiempos cuando el usuario no existe (evita enumerar usuarios).
export const HASH_FICTICIO = hashPassword(crypto.randomBytes(12).toString('hex'));

/** Política mínima de contraseñas. Devuelve un mensaje de error o null. */
export function validarPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  if (pw.length > 128) return 'La contraseña es demasiado larga.';
  if (!/[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(pw) || !/\d/.test(pw)) return 'La contraseña debe incluir letras y números.';
  return null;
}

export const tokenAleatorio = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (txt) => crypto.createHash('sha256').update(txt).digest('hex');
export const HASH_GENESIS = '0'.repeat(64);

/** Representación canónica de los campos de una fila de la cadena */
export const canonico = (campos) => JSON.stringify(campos);

/**
 * Ejecuta fn con el candado de escritura de la base de datos, para que nadie más lea el mismo "último sello"
 * (por ejemplo, un script de consola corriendo junto al servidor). Si ya hay una transacción abierta, la aprovecha.
 */
function conCandado(db, fn) {
  try {
    db.exec('BEGIN IMMEDIATE');
  } catch (e) {
    if (/within a transaction/i.test(e.message)) return fn();
    throw e;
  }
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// ---- Bitácora encadenada ----
const camposBitacora = (r) => [r.fecha, r.actor_id ?? null, r.actor ?? null, r.accion, r.entidad ?? null,
  r.entidad_id ?? null, r.detalle ?? null, r.ip ?? null];

export function registrarBitacora(db, datos) {
  return conCandado(db, () => insertarBitacora(db, datos));
}

function insertarBitacora(db, { actor, accion, entidad = null, entidadId = null, detalle = null, ip = null }) {
  const prev = db.prepare('SELECT hash FROM bitacora ORDER BY id DESC LIMIT 1').get();
  const fila = {
    fecha: new Date().toISOString(),
    actor_id: actor?.id ?? null,
    actor: actor ? `${actor.numero} - ${actor.nombre}` : 'sistema',
    accion,
    entidad,
    entidad_id: entidadId,
    detalle: detalle == null ? null : JSON.stringify(detalle),
    ip,
  };
  const hashPrev = prev?.hash ?? HASH_GENESIS;
  const hash = sha256(hashPrev + canonico(camposBitacora(fila)));
  db.prepare(`INSERT INTO bitacora (fecha, actor_id, actor, accion, entidad, entidad_id, detalle, ip, hash_prev, hash)
              VALUES (:fecha, :actor_id, :actor, :accion, :entidad, :entidad_id, :detalle, :ip, :hash_prev, :hash)`)
    .run({ ...fila, hash_prev: hashPrev, hash });
}

// ---- Cadena de checadas ----
const camposChecada = (c) => [c.empleado_id, c.tipo, c.fecha_hora, c.origen, c.centro_id ?? null, c.lat ?? null,
  c.lng ?? null, c.precision_m ?? null, c.distancia_m ?? null, c.dentro_geocerca ?? null, c.ip ?? null,
  c.user_agent ?? null, c.registrado_por ?? null, c.correccion_id ?? null,
  // Campos agregados después: solo entran al sello cuando existen, así los registros anteriores siguen verificando.
  // 'lugar' (v1.0) y la verificación de identidad (v1.1). Si hay verificación, 'lugar' ocupa su posición aunque sea nulo.
  ...(c.lugar != null || c.verificacion != null || c.selfie_sha256 != null ? [c.lugar ?? null] : []),
  ...(c.verificacion != null || c.selfie_sha256 != null ? [c.verificacion ?? null, c.selfie_sha256 ?? null] : [])];

export function insertarChecada(db, c) {
  return conCandado(db, () => insertarChecadaSellada(db, c));
}

function insertarChecadaSellada(db, c) {
  const prev = db.prepare('SELECT hash FROM checadas ORDER BY id DESC LIMIT 1').get();
  const hashPrev = prev?.hash ?? HASH_GENESIS;
  const fila = { origen: 'movil', centro_id: null, lat: null, lng: null, precision_m: null, distancia_m: null,
    dentro_geocerca: null, ip: null, user_agent: null, registrado_por: null, correccion_id: null, lugar: null,
    verificacion: null, selfie_sha256: null, ...c };
  const hash = sha256(hashPrev + canonico(camposChecada(fila)));
  const r = db.prepare(`INSERT INTO checadas (empleado_id, tipo, fecha_hora, origen, centro_id, lat, lng, precision_m,
      distancia_m, dentro_geocerca, ip, user_agent, registrado_por, correccion_id, lugar, verificacion, selfie_sha256, hash_prev, hash)
    VALUES (:empleado_id, :tipo, :fecha_hora, :origen, :centro_id, :lat, :lng, :precision_m, :distancia_m,
      :dentro_geocerca, :ip, :user_agent, :registrado_por, :correccion_id, :lugar, :verificacion, :selfie_sha256, :hash_prev, :hash)`)
    .run({ ...fila, hash_prev: hashPrev, hash });
  return Number(r.lastInsertRowid);
}

/** Recorre una cadena y devuelve { ok, total, errores: [{id, motivo}] } */
function verificarCadena(filas, campos) {
  const errores = [];
  let prev = HASH_GENESIS;
  let idAnterior = 0;
  for (const f of filas) {
    if (f.hash_prev !== prev) errores.push({ id: f.id, motivo: 'Enlace roto: falta o se alteró el registro anterior' });
    const calc = sha256(f.hash_prev + canonico(campos(f)));
    if (calc !== f.hash) errores.push({ id: f.id, motivo: 'El contenido del registro fue alterado' });
    if (f.id !== idAnterior + 1) errores.push({ id: f.id, motivo: `Faltan registros entre ${idAnterior} y ${f.id}` });
    prev = f.hash;
    idAnterior = f.id;
  }
  return { ok: errores.length === 0, total: filas.length, ultimoHash: prev, errores: errores.slice(0, 100) };
}

export function verificarIntegridad(db) {
  return {
    bitacora: verificarCadena(db.prepare('SELECT * FROM bitacora ORDER BY id').all(), camposBitacora),
    checadas: verificarCadena(db.prepare('SELECT * FROM checadas ORDER BY id').all(), camposChecada),
    verificado_en: new Date().toISOString(),
  };
}
