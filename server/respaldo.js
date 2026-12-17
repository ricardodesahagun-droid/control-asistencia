import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { esHora } from './services/tiempo.js';
import { configRemota, enviarRespaldo } from './respaldo-remoto.js';
import { registrarBitacora } from './seguridad.js';

/** Crea una copia consistente de la base de datos (VACUUM INTO) y conserva solo los N respaldos más recientes. */
export function crearRespaldo(db) {
  const dir = path.join(config.dataDir, 'respaldos');
  fs.mkdirSync(dir, { recursive: true });
  const sello = new Date().toISOString().replace(/[:.]/g, '-').replace('Z', '');
  const destino = path.join(dir, `asistencia_${sello}.db`);
  db.prepare('VACUUM INTO ?').run(destino);
  const archivos = fs.readdirSync(dir).filter((f) => /^asistencia_.*\.db$/.test(f)).sort();
  for (const viejo of archivos.slice(0, Math.max(0, archivos.length - config.respaldosConservar))) {
    fs.unlinkSync(path.join(dir, viejo));
  }
  return destino;
}

/**
 * Si está configurado, envía el respaldo cifrado fuera del servidor y lo anota en la bitácora.
 * Devuelve el resultado, o null si el envío no está configurado. Lanza el error si el envío falla.
 */
export async function enviarFuera(db, archivo, actor = null, log = console) {
  const c = configRemota();
  if (!c.activo) return null;
  try {
    const r = await enviarRespaldo(archivo, c);
    log.info?.(`Respaldo enviado fuera del servidor: ${c.host}/${c.bucket}/${c.prefijo}${r.archivo}`);
    registrarBitacora(db, { actor, accion: 'envia_respaldo', detalle: { archivo: r.archivo, bytes: r.bytes, destino: `${c.host}/${c.bucket}`, borrados: r.borrados } });
    return r;
  } catch (e) {
    log.error?.(`No se pudo enviar el respaldo fuera del servidor: ${e.message}`);
    registrarBitacora(db, { actor, accion: 'falla_envio_respaldo', detalle: { archivo: path.basename(archivo), error: e.message } });
    throw e;
  }
}

/** Programa un respaldo diario a la hora configurada (HH:MM, hora del servidor) */
export function programarRespaldos(db, log = console) {
  let hora = config.respaldoHora;
  if (!esHora(hora)) {
    log.warn?.(`RESPALDO_HORA="${hora}" no es válida (use HH:MM, por ejemplo 03:00). Se usará 03:00.`);
    hora = '03:00';
  }
  const remoto = configRemota();
  if (remoto.error) log.warn?.(`AVISO: ${remoto.error} Los respaldos se guardarán solo en este servidor.`);
  else if (remoto.activo) log.info?.(`Los respaldos se enviarán cifrados a ${remoto.host}/${remoto.bucket}/${remoto.prefijo}`);
  else log.info?.('AVISO: los respaldos se guardan solo en este servidor. Si el servidor se pierde, se pierden los registros. Vea "Respaldo fuera del servidor" en docs/INSTALACION.md.');
  const [hh, mm] = hora.split(':').map(Number);
  const siguiente = () => {
    const ahora = new Date();
    const t = new Date(ahora);
    t.setHours(hh, mm, 0, 0);
    if (t <= ahora) t.setDate(t.getDate() + 1);
    return t - ahora;
  };
  const ciclo = () => {
    setTimeout(() => {
      let archivo;
      try { archivo = crearRespaldo(db); log.info?.(`Respaldo creado: ${archivo}`); } catch (e) { log.error?.('Error al crear respaldo', e); }
      if (archivo) enviarFuera(db, archivo, null, log).catch(() => {});
      ciclo();
    }, siguiente()).unref();
  };
  ciclo();
}
