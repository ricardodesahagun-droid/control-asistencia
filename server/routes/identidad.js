// Verificación de identidad al checar: llave de acceso del celular y selfie opcional.
import { Router } from 'express';
import crypto from 'node:crypto';
import { bd, transaccion } from '../db.js';
import { requiere } from '../auth.js';
import { registrarBitacora } from '../seguridad.js';
import { numero, falla, ipDe } from '../http.js';
import { MODALIDADES } from '../services/geocerca.js';
import { b64url, nuevoReto, sitioDe, verificarRegistro, verificarFirmaRegistro } from '../webauthn.js';
import { empresa } from './auth.js';

const r = Router();

/** 'remoto,ruta' → ['remoto', 'ruta'] (solo modalidades válidas) */
export const modalidadesDe = (txt) => String(txt || '').split(',').map((x) => x.trim()).filter((x) => MODALIDADES.includes(x));
export const normalizarModalidades = (v) => {
  const lista = Array.isArray(v) ? v : modalidadesDe(v);
  return MODALIDADES.filter((m) => lista.includes(m)).join(',');
};

/** Qué verificación exige la empresa para la modalidad del trabajador */
export function exigencias(e, modalidad) {
  return {
    llave: modalidadesDe(e.llave_modalidades).includes(modalidad),
    selfie: modalidadesDe(e.selfie_modalidades).includes(modalidad),
  };
}

export const llaveDe = (empleadoId) => bd().prepare('SELECT * FROM llaves WHERE empleado_id = ?').get(empleadoId);

const dispositivoDe = (req) => {
  const ua = String(req.headers['user-agent'] || '');
  const m = ua.match(/\(([^)]+)\)/);
  return (m ? m[1] : ua).slice(0, 120) || null;
};

// ---------- Llave del propio trabajador ----------
r.get('/llaves/mia', requiere(), (req, res) => {
  const l = llaveDe(req.usuario.id);
  res.json(l ? { tiene: true, creada_en: l.creada_en, dispositivo: l.dispositivo, ultimo_uso: l.ultimo_uso } : { tiene: false });
});

r.post('/llaves/opciones', requiere(), (req, res) => {
  if (llaveDe(req.usuario.id)) falla(409, 'Ya tiene una llave registrada. Si cambió de celular, pida a RR. HH. que quite la anterior.');
  const { rpId } = sitioDe(req);
  const u = req.usuario;
  res.json({
    challenge: nuevoReto(req.sesion.tokenHash, 'registro'),
    rp: { name: empresa().nombre.slice(0, 60), id: rpId },
    // Identificador interno de la cuenta: no contiene datos personales.
    user: { id: b64url(crypto.createHash('sha256').update(`empleado:${u.id}`).digest().subarray(0, 16)), name: u.numero, displayName: u.nombre },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -8 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
    attestation: 'none',
    timeout: 120000,
  });
});

r.post('/llaves', requiere(), (req, res) => {
  const db = bd();
  const u = req.usuario;
  const { origen, rpId } = sitioDe(req);
  const v = verificarRegistro(req.body, { sesion: req.sesion.tokenHash, origen, rpId });
  transaccion(db, () => {
    if (llaveDe(u.id)) falla(409, 'Ya tiene una llave registrada. Si cambió de celular, pida a RR. HH. que quite la anterior.');
    if (db.prepare('SELECT 1 FROM llaves WHERE credencial_id = ?').get(v.credencialId)) falla(409, 'Esta llave ya está registrada.');
    const id = Number(db.prepare(`INSERT INTO llaves (empleado_id, credencial_id, llave_publica, algoritmo, contador, rp_id, dispositivo, creada_en)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(u.id, v.credencialId, v.llavePublica, v.algoritmo, v.contador, rpId, dispositivoDe(req), new Date().toISOString()).lastInsertRowid);
    registrarBitacora(db, { actor: u, accion: 'registra_llave', entidad: 'llave', entidadId: id, detalle: { dispositivo: dispositivoDe(req) }, ip: ipDe(req) });
  });
  res.status(201).json({ ok: true });
});

// ---------- Reto para confirmar un registro de entrada o salida ----------
r.post('/checar/reto', requiere(), (req, res) => {
  const l = llaveDe(req.usuario.id);
  if (!l) falla(403, 'Primero registre la llave de su celular.');
  if (l.rp_id !== sitioDe(req).rpId) {
    falla(409, 'Su llave se registró cuando el sistema tenía otra dirección. Pida a RR. HH. que la quite y regístrela de nuevo.');
  }
  res.json({
    challenge: nuevoReto(req.sesion.tokenHash, 'checar'),
    rpId: l.rp_id,
    allowCredentials: [{ type: 'public-key', id: l.credencial_id }],
    userVerification: 'required',
    timeout: 120000,
  });
});

/**
 * Verifica la identidad exigida para la modalidad del trabajador antes de guardar su registro.
 * Devuelve lo que se guarda junto con la checada.
 */
export function verificarIdentidad(req, e, modalidad, { sinLlave = false } = {}) {
  // Un registro hecho sin conexión no puede confirmarse con la llave (el reto lo da el servidor): queda marcado como tal.
  const exige = { ...exigencias(e, modalidad), ...(sinLlave ? { llave: false } : {}) };
  const b = req.body || {};
  const out = { verificacion: null, selfie: null, selfieSha: null, llave: null };
  if (exige.llave) {
    if (!llaveDe(req.usuario.id)) falla(403, 'Su empresa pide confirmar cada registro con la llave de su celular. Regístrela primero.');
    if (!b.llave) falla(400, 'Falta confirmar con la llave del celular.');
    const { origen, rpId } = sitioDe(req);
    out.llave = verificarFirmaRegistro(b.llave, {
      sesion: req.sesion.tokenHash, origen, rpId,
      buscarLlave: (id) => bd().prepare('SELECT * FROM llaves WHERE credencial_id = ? AND empleado_id = ?').get(id, req.usuario.id),
    });
  }
  if (exige.selfie) {
    if (typeof b.selfie !== 'string' || !b.selfie) falla(400, 'Falta la fotografía del registro.');
    const m = b.selfie.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!m || b.selfie.length > 400000) falla(400, 'La fotografía no es válida.');
    const img = Buffer.from(m[1], 'base64');
    if (img.length < 1000 || img[0] !== 0xff || img[1] !== 0xd8 || img[2] !== 0xff
      || img[img.length - 2] !== 0xff || img[img.length - 1] !== 0xd9) falla(400, 'La fotografía no es válida.');
    out.selfie = img;
    out.selfieSha = crypto.createHash('sha256').update(img).digest('hex');
  }
  out.verificacion = [exige.llave && 'llave', exige.selfie && 'selfie'].filter(Boolean).join('+') || null;
  return out;
}

/** Guarda lo verificado, dentro de la misma transacción que la checada */
export function guardarIdentidad(db, checadaId, empleadoId, v) {
  if (v.llave) db.prepare('UPDATE llaves SET contador = ?, ultimo_uso = ? WHERE id = ?').run(v.llave.contador, new Date().toISOString(), v.llave.llave.id);
  if (v.selfie) db.prepare('INSERT INTO selfies (checada_id, empleado_id, imagen, creada_en) VALUES (?, ?, ?, ?)').run(checadaId, empleadoId, v.selfie, new Date().toISOString());
}

// ---------- Administración ----------
r.post('/empleados/:id/quitar-llave', requiere('admin', 'rrhh'), (req, res) => {
  const db = bd();
  const id = numero(req.params.id, { entero: true, requerido: true });
  const emp = db.prepare('SELECT * FROM empleados WHERE id = ?').get(id);
  if (!emp) falla(404, 'Empleado no encontrado.');
  if (['admin', 'rrhh'].includes(emp.rol) && req.usuario.rol !== 'admin' && emp.id !== req.usuario.id) falla(403, 'Solo un administrador puede hacerlo.');
  const l = llaveDe(id);
  if (!l) falla(404, 'Este trabajador no tiene llave registrada.');
  transaccion(db, () => {
    db.prepare('DELETE FROM llaves WHERE id = ?').run(l.id);
    registrarBitacora(db, { actor: req.usuario, accion: 'quita_llave', entidad: 'empleado', entidadId: id,
      detalle: { dispositivo: l.dispositivo, registrada: l.creada_en }, ip: ipDe(req) });
  });
  res.json({ ok: true });
});

// La foto es un dato personal: solo Administración y RR. HH. la ven, y cada consulta queda en la bitácora.
r.get('/checadas/:id/selfie', requiere('admin', 'rrhh'), (req, res) => {
  const id = numero(req.params.id, { entero: true, requerido: true });
  const s = bd().prepare('SELECT * FROM selfies WHERE checada_id = ?').get(id);
  if (!s) falla(404, 'La fotografía no existe o ya se borró por el plazo de conservación.');
  registrarBitacora(bd(), { actor: req.usuario, accion: 'ver_selfie', entidad: 'checada', entidadId: id, ip: ipDe(req) });
  res.set('Cache-Control', 'no-store, private');
  res.type('image/jpeg').send(Buffer.from(s.imagen));
});

/** Borra las fotografías más antiguas que el plazo de conservación. Devuelve cuántas borró. */
export function borrarSelfiesVencidas(db = bd()) {
  const e = db.prepare('SELECT selfie_dias FROM empresa WHERE id = 1').get();
  if (!e) return 0;
  const limite = new Date(Date.now() - e.selfie_dias * 86400000).toISOString();
  return Number(db.prepare('DELETE FROM selfies WHERE creada_en < ?').run(limite).changes);
}

export default r;
