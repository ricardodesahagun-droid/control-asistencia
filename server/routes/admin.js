import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { bd, transaccion } from '../db.js';
import { config } from '../config.js';
import { requiere } from '../auth.js';
import { registrarBitacora, verificarIntegridad } from '../seguridad.js';
import { texto, numero, opcion, booleano, falla, ipDe } from '../http.js';
import { esFecha, localAUtc, sumarDias, partesLocales } from '../services/tiempo.js';
import { empresa } from './auth.js';
import { crearRespaldo, enviarFuera } from '../respaldo.js';
import { resumenRemoto } from '../respaldo-remoto.js';
import { normalizarModalidades, borrarSelfiesVencidas } from './identidad.js';
import { modoDemo } from '../demo.js';

const r = Router();

// ---------- Configuración de la empresa ----------
r.get('/empresa', requiere('admin', 'rrhh'), (req, res) => res.json(empresa()));

r.put('/empresa', requiere('admin'), (req, res) => {
  const db = bd();
  const b = req.body || {};
  const antes = empresa();
  const d = {
    nombre: texto(b.nombre, { requerido: true, max: 150, nombre: 'nombre' }),
    rfc: texto(b.rfc, { max: 20, nombre: 'RFC' })?.toUpperCase().replace(/[\s-]/g, '') || null,
    registro_patronal: texto(b.registro_patronal, { max: 20, nombre: 'registro patronal' })?.toUpperCase() ?? null,
    domicilio: texto(b.domicilio, { max: 300, nombre: 'domicilio' }),
    industria: texto(b.industria, { max: 40, nombre: 'industria' }) || 'general',
    zona_horaria: texto(b.zona_horaria, { requerido: true, max: 60, nombre: 'zona horaria' }),
    tolerancia_min: numero(b.tolerancia_min, { requerido: true, entero: true, min: 0, max: 120, nombre: 'tolerancia' }),
    etiqueta_centro: texto(b.etiqueta_centro, { requerido: true, max: 40, nombre: 'etiqueta' }),
    color_primario: /^#[0-9a-fA-F]{6}$/.test(b.color_primario || '') ? b.color_primario : antes.color_primario,
    exigir_geocerca: booleano(b.exigir_geocerca) ? 1 : 0,
    permitir_contingencia: b.permitir_contingencia === undefined ? antes.permitir_contingencia : booleano(b.permitir_contingencia) ? 1 : 0,
    precision_max_m: numero(b.precision_max_m, { requerido: true, entero: true, min: 10, max: 5000, nombre: 'precisión máxima' }),
    limite_jornada_h: numero(b.limite_jornada_h, { requerido: true, min: 1, max: 48, nombre: 'límite de jornada' }),
    aviso_privacidad: texto(b.aviso_privacidad, { requerido: true, max: 30000, nombre: 'aviso de privacidad' }),
    acuerdo_registro: texto(b.acuerdo_registro, { requerido: true, max: 30000, nombre: 'acuerdo de registro' }),
    llave_modalidades: b.llave_modalidades === undefined ? antes.llave_modalidades : normalizarModalidades(b.llave_modalidades),
    selfie_modalidades: b.selfie_modalidades === undefined ? antes.selfie_modalidades : normalizarModalidades(b.selfie_modalidades),
    selfie_dias: b.selfie_dias === undefined ? antes.selfie_dias
      : numero(b.selfie_dias, { requerido: true, entero: true, min: 1, max: 365, nombre: 'plazo de conservación de fotografías' }),
  };
  try { new Intl.DateTimeFormat('es', { timeZone: d.zona_horaria }); } catch { falla(400, 'Zona horaria no válida.'); }
  if (d.rfc && d.rfc !== antes.rfc?.toUpperCase().replace(/[\s-]/g, '') && !/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(d.rfc)) falla(400, 'El RFC no tiene un formato válido (12 caracteres para persona moral, 13 para persona física).');
  if (d.registro_patronal && !/^[A-Z0-9-]{8,20}$/.test(d.registro_patronal)) falla(400, 'El registro patronal no es válido.');
  if (b.logo !== undefined) {
    if (b.logo && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.logo)) falla(400, 'El logo debe ser PNG, JPG o WEBP.');
    if (b.logo && b.logo.length > 400000) falla(400, 'El logo es demasiado grande (máx. 300 KB).');
    d.logo = b.logo || null;
  } else d.logo = antes.logo;
  // Demostración pública: se pueden probar las reglas (tolerancia, geocerca, verificación de identidad...),
  // pero no los textos que todos los visitantes ven (nombre, documentos legales, logotipo).
  if (modoDemo()) {
    const fijos = { nombre: 'el nombre', rfc: 'el RFC', registro_patronal: 'el registro patronal', domicilio: 'el domicilio', etiqueta_centro: 'la etiqueta de los centros',
      aviso_privacidad: 'el aviso de privacidad', acuerdo_registro: 'el acuerdo de registro', logo: 'el logotipo' };
    const igual = (a, b) => String(a ?? '').replace(/\r\n/g, '\n').trim() === String(b ?? '').replace(/\r\n/g, '\n').trim();
    const cambiados = Object.keys(fijos).filter((k) => !igual(d[k], antes[k]));
    if (cambiados.length) {
      falla(403, `En la demostración pública no se puede cambiar ${cambiados.map((k) => fijos[k]).join(', ')} de la empresa; las reglas de registro sí. Deshaga esos cambios para guardar.`);
    }
    for (const k of Object.keys(fijos)) d[k] = antes[k]; // sin cambios de espacios que abran una nueva versión de los documentos
  }
  const docsCambiaron = d.aviso_privacidad !== antes.aviso_privacidad || d.acuerdo_registro !== antes.acuerdo_registro;
  transaccion(db, () => {
    db.prepare(`UPDATE empresa SET nombre=:nombre, rfc=:rfc, registro_patronal=:registro_patronal, permitir_contingencia=:permitir_contingencia, domicilio=:domicilio, industria=:industria, zona_horaria=:zona_horaria,
      tolerancia_min=:tolerancia_min, etiqueta_centro=:etiqueta_centro, color_primario=:color_primario, exigir_geocerca=:exigir_geocerca,
      precision_max_m=:precision_max_m, limite_jornada_h=:limite_jornada_h, aviso_privacidad=:aviso_privacidad, acuerdo_registro=:acuerdo_registro,
      llave_modalidades=:llave_modalidades, selfie_modalidades=:selfie_modalidades, selfie_dias=:selfie_dias, logo=:logo, version_documentos = version_documentos + :inc, actualizado_en = :ahora WHERE id = 1`)
      .run({ ...d, inc: docsCambiaron ? 1 : 0, ahora: new Date().toISOString() });
    const cambios = {};
    for (const k of Object.keys(d)) {
      if (antes[k] !== d[k]) cambios[k] = ['aviso_privacidad', 'acuerdo_registro', 'logo'].includes(k) ? 'modificado' : { antes: antes[k], despues: d[k] };
    }
    registrarBitacora(db, { actor: req.usuario, accion: 'configuracion_empresa', entidad: 'empresa', entidadId: 1,
      detalle: { cambios, nueva_version_documentos: docsCambiaron }, ip: ipDe(req) });
  });
  if (d.selfie_dias < antes.selfie_dias) borrarSelfiesVencidas(db);
  res.json({ ok: true, documentos_actualizados: docsCambiaron });
});

// ---------- Bitácora ----------
r.get('/bitacora', requiere('admin', 'rrhh'), (req, res) => {
  const e = empresa();
  const cond = ['1=1'];
  const params = [];
  if (esFecha(req.query.desde)) { cond.push('fecha >= ?'); params.push(localAUtc(req.query.desde, '00:00', e.zona_horaria).toISOString()); }
  if (esFecha(req.query.hasta)) { cond.push('fecha < ?'); params.push(localAUtc(sumarDias(req.query.hasta, 1), '00:00', e.zona_horaria).toISOString()); }
  if (req.query.q) {
    const q = `%${String(req.query.q).slice(0, 60)}%`;
    cond.push('(accion LIKE ? OR actor LIKE ? OR detalle LIKE ? OR entidad LIKE ?)');
    params.push(q, q, q, q);
  }
  const pagina = Math.max(1, numero(req.query.pagina, { entero: true, min: 1, max: 100000 }) || 1);
  const total = bd().prepare(`SELECT COUNT(*) AS n FROM bitacora WHERE ${cond.join(' AND ')}`).get(...params).n;
  const filas = bd().prepare(`SELECT * FROM bitacora WHERE ${cond.join(' AND ')} ORDER BY id DESC LIMIT 50 OFFSET ?`)
    .all(...params, (pagina - 1) * 50)
    .map((b) => ({ ...b, local: (({ fecha, hora, segundos }) => `${fecha} ${hora}:${segundos}`)(partesLocales(b.fecha, e.zona_horaria)) }));
  res.json({ total, pagina, paginas: Math.max(1, Math.ceil(total / 50)), filas });
});

r.get('/integridad', requiere('admin', 'rrhh'), (req, res) => {
  const resultado = verificarIntegridad(bd());
  registrarBitacora(bd(), { actor: req.usuario, accion: 'verifica_integridad', detalle: {
    bitacora_ok: resultado.bitacora.ok, checadas_ok: resultado.checadas.ok }, ip: ipDe(req) });
  res.json(resultado);
});

// ---------- Respaldos ----------
r.get('/respaldos', requiere('admin'), (req, res) => {
  const dir = path.join(config.dataDir, 'respaldos');
  const zona = empresa().zona_horaria;
  const lista = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort().reverse()
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      // El nombre lleva la hora UTC (asistencia_2026-12-17T03-35-12-112.db); se muestra en la hora de la empresa
      const m = f.match(/_(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/);
      const utc = m ? new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : st.mtime;
      const { fecha, hora } = partesLocales(Number.isNaN(utc.getTime()) ? st.mtime : utc, zona);
      return { archivo: f, bytes: st.size, fecha, hora, antes_de_actualizar: f.startsWith('antes-de-actualizar_') };
    }) : [];
  res.json(lista);
});

r.get('/respaldos/remoto', requiere('admin'), (req, res) => {
  res.json(resumenRemoto());
});

r.post('/respaldos', requiere('admin'), (req, res, next) => enviarManual(req, res).catch(next));

async function enviarManual(req, res) {
  const archivo = crearRespaldo(bd());
  registrarBitacora(bd(), { actor: req.usuario, accion: 'crea_respaldo', detalle: { archivo: path.basename(archivo) }, ip: ipDe(req) });
  // Si hay almacenamiento externo, también se envía la copia cifrada; un fallo del envío no anula el respaldo local
  let remoto = null;
  try {
    const r = await enviarFuera(bd(), archivo, req.usuario);
    if (r) remoto = { enviado: true, archivo: r.archivo };
  } catch (e) { remoto = { enviado: false, error: e.message }; }
  res.status(201).json({ archivo: path.basename(archivo), remoto });
}

r.get('/respaldos/:archivo', requiere('admin'), (req, res) => {
  const nombre = req.params.archivo;
  if (!/^(asistencia|antes-de-actualizar)_[0-9T\-]+\.db$/.test(nombre)) falla(400, 'Archivo no válido.');
  const ruta = path.join(config.dataDir, 'respaldos', nombre);
  if (!fs.existsSync(ruta)) falla(404, 'Respaldo no encontrado.');
  registrarBitacora(bd(), { actor: req.usuario, accion: 'descarga_respaldo', detalle: { archivo: nombre }, ip: ipDe(req) });
  res.download(ruta, nombre);
});

export default r;
