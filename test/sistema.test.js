// Pruebas de extremo a extremo: node --test test/
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asistencia-test-'));
process.env.DATA_DIR = dir;
process.env.INTENTOS_MAXIMOS = '3';

const { crearApp } = await import('../server/app.js');
const { bd } = await import('../server/db.js');
const { verificarIntegridad } = await import('../server/seguridad.js');
const { distanciaMetros, evaluarUbicacion } = await import('../server/services/geocerca.js');
const { turnoTrabajaEn, emparejar } = await import('../server/services/jornada.js');
const { localAUtc, partesLocales, esFecha, sumarDias } = await import('../server/services/tiempo.js');
const { calcularJornadas } = await import('../server/services/jornada.js');
const { abrirBD, abrirBDLectura, transaccion } = await import('../server/db.js');
const { registrarBitacora, insertarChecada } = await import('../server/seguridad.js');
const { crearRespaldo, programarRespaldos } = await import('../server/respaldo.js');
const { config } = await import('../server/config.js');
const { numero } = await import('../server/http.js');
const { codigoInstalacion } = await import('../server/codigo-instalacion.js');

let servidor;
let base;

/** Cliente HTTP con su propia cookie de sesión y token CSRF */
function cliente() {
  let cookie = '';
  let csrf = '';
  const pedir = async (ruta, { metodo = 'GET', datos, sinCsrf = false } = {}) => {
    const headers = { Cookie: cookie };
    if (datos !== undefined) headers['Content-Type'] = 'application/json';
    if (metodo !== 'GET' && csrf && !sinCsrf) headers['X-CSRF-Token'] = csrf;
    const r = await fetch(base + '/api' + ruta, { method: metodo, headers, body: datos === undefined ? undefined : JSON.stringify(datos) });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    let cuerpo = null;
    try { cuerpo = await r.json(); } catch { /* */ }
    return { status: r.status, cuerpo };
  };
  return {
    pedir,
    async entrar(numero, password) {
      const r = await pedir('/auth/login', { metodo: 'POST', datos: { numero, password } });
      if (r.status === 200) csrf = (await pedir('/auth/yo')).cuerpo.csrf;
      return r;
    },
    async refrescarCsrf() { csrf = (await pedir('/auth/yo')).cuerpo.csrf; },
    async binario(ruta) { const r = await fetch(base + '/api' + ruta, { headers: { Cookie: cookie } }); return { status: r.status, tipo: r.headers.get('content-type'), cuerpo: Buffer.from(await r.arrayBuffer()) }; },
    async texto(ruta) { const r = await fetch(base + '/api' + ruta, { headers: { Cookie: cookie } }); return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await r.arrayBuffer()); },
  };
}

before(async () => {
  servidor = crearApp().listen(0);
  // El cliente de prueba reutiliza conexiones: sin esto, a veces toma una que el servidor
  // acaba de cerrar por inactividad y la prueba falla con ECONNRESET.
  servidor.keepAliveTimeout = 60000;
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => { servidor.close(); });

// ---------------- Unidades ----------------
test('distancia y geocerca', () => {
  const d = distanciaMetros(19.4326, -99.1332, 19.4336, -99.1332);
  assert.ok(d > 105 && d < 117, `distancia ${d}`);
  const centros = [{ id: 1, lat: 19.4326, lng: -99.1332, radio_m: 150 }, { id: 2, lat: 19.5, lng: -99.2, radio_m: 150 }];
  assert.equal(evaluarUbicacion(centros, 19.4327, -99.1332, 2).centro.id, 1, 'dentro de otro centro');
  const fuera = evaluarUbicacion(centros, 19.44, -99.1332, 1);
  assert.equal(fuera.dentro, false);
  assert.equal(fuera.centro.id, 1);
});

test('turnos semanales y rotativos', () => {
  assert.equal(turnoTrabajaEn({ tipo: 'semanal', dias: '1111100' }, '2026-12-14'), true); // lunes
  assert.equal(turnoTrabajaEn({ tipo: 'semanal', dias: '1111100' }, '2026-12-13'), false); // domingo
  const t24 = { tipo: 'ciclico', dias_trabajo: 1, dias_descanso: 1, fecha_ciclo: '2026-12-01' };
  assert.equal(turnoTrabajaEn(t24, '2026-12-01'), true);
  assert.equal(turnoTrabajaEn(t24, '2026-12-02'), false);
  assert.equal(turnoTrabajaEn(t24, '2026-11-29'), true, 'antes del inicio del ciclo');
});

test('conversión de zona horaria', () => {
  const d = localAUtc('2026-12-14', '19:00', 'America/Mexico_City');
  assert.equal(d.toISOString(), '2026-12-15T01:00:00.000Z');
  assert.deepEqual(partesLocales(d, 'America/Mexico_City').hora, '19:00');
});

test('emparejado de un turno nocturno', () => {
  const c = (id, tipo, t) => ({ id, tipo, efectiva: t });
  const j = emparejar([c(1, 'entrada', '2026-12-15T01:00:00Z'), c(2, 'salida', '2026-12-15T13:05:00Z'), c(3, 'salida', '2026-12-16T13:00:00Z')]);
  assert.equal(j.length, 2);
  assert.equal(j[0].salida.id, 2);
  assert.equal(j[1].entrada, null, 'salida sin entrada');
});

test('dos entradas seguidas: la primera queda sin salida, no en curso', () => {
  const c = (id, tipo, t) => ({ id, tipo, efectiva: t });
  const j = emparejar([c(1, 'entrada', '2026-12-15T15:00:00Z'), c(2, 'entrada', '2026-12-15T16:00:00Z')]);
  assert.equal(j.length, 2);
  assert.equal(j[0].sinSalida, true);
  assert.equal(j[1].sinSalida, undefined, 'la segunda sí puede seguir en curso');
});

// ---------------- Flujo completo ----------------
const admin = cliente();
const guardia = cliente();
let idCentro;
let idGuardia;

test('configuración inicial: exige el código de instalación', async () => {
  const intruso = cliente();
  const datos = { empresa: 'Intruso', numero: 'x', nombre: 'X', password: 'Clave12345' };
  for (const codigo of [undefined, '', 'AAAA-AAAA', codigoInstalacion().slice(0, 4)]) {
    const r = await intruso.pedir('/setup', { metodo: 'POST', datos: { ...datos, codigo } });
    assert.equal(r.status, 403, `código ${codigo}`);
  }
  const e = (await intruso.pedir('/setup/estado')).cuerpo;
  assert.equal(e.necesitaSetup, true, 'ningún intento sin código crea la cuenta');
});

test('configuración inicial solo una vez', async () => {
  // El código se acepta en minúsculas y sin guion
  const codigo = codigoInstalacion().toLowerCase().replace('-', '');
  const r = await admin.pedir('/setup', { metodo: 'POST', datos: { codigo, empresa: 'Prueba SA', industria: 'seguridad', numero: 'admin', nombre: 'Admin Prueba', password: 'Clave12345', zona_horaria: 'America/Mexico_City' } });
  assert.equal(r.status, 201);
  const otra = cliente();
  const r2 = await otra.pedir('/setup', { metodo: 'POST', datos: { codigo: codigoInstalacion(), empresa: 'X', numero: 'x', nombre: 'X', password: 'Clave12345' } });
  assert.equal(r2.status, 409);
  await admin.refrescarCsrf();
});

test('CSRF obligatorio en peticiones que modifican', async () => {
  const r = await admin.pedir('/centros', { metodo: 'POST', datos: { nombre: 'X', lat: 1, lng: 1 }, sinCsrf: true });
  assert.equal(r.status, 403);
});

test('alta de centro, turno y trabajador', async () => {
  let r = await admin.pedir('/centros', { metodo: 'POST', datos: { nombre: 'Plaza', lat: 19.4326, lng: -99.1332, radio_m: 150 } });
  assert.equal(r.status, 201);
  idCentro = r.cuerpo.id;
  r = await admin.pedir('/turnos', { metodo: 'POST', datos: { nombre: '12x12 noche', hora_inicio: '19:00', horas: 12, tipo: 'ciclico', dias_trabajo: 1, dias_descanso: 0, fecha_ciclo: '2026-01-01' } });
  assert.equal(r.status, 201);
  r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero: 'G1', nombre: 'Guardia Uno', puesto: 'Guardia', rol: 'empleado', centro_id: idCentro, turno_id: r.cuerpo.id, password: 'Inicial123' } });
  assert.equal(r.status, 201);
  idGuardia = r.cuerpo.id;
  r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero: 'G2', nombre: 'Débil', puesto: 'Auxiliar', password: '123' } });
  assert.equal(r.status, 400, 'contraseña débil rechazada');
});

test('bloqueo tras intentos fallidos, sin revelar qué cuentas existen', async () => {
  const c = cliente();
  const inexistente = await c.entrar('NO-EXISTE', 'mala');
  assert.equal(inexistente.status, 401);
  for (let i = 0; i < 3; i++) {
    const r = await c.entrar('G1', 'mala');
    assert.equal(r.status, 401);
    assert.equal(r.cuerpo.error, inexistente.cuerpo.error, 'mismo mensaje que una cuenta inexistente');
  }
  // Bloqueada: ni con la contraseña correcta entra, y la respuesta no delata el bloqueo
  const bloqueada = await c.entrar('G1', 'Inicial123');
  assert.equal(bloqueada.status, 401);
  assert.equal(bloqueada.cuerpo.error, inexistente.cuerpo.error);
  bd().prepare('UPDATE empleados SET bloqueado_hasta = NULL WHERE id = ?').run(idGuardia);
});

test('una cuenta dada de baja solo se informa con la contraseña correcta', async () => {
  const r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero: 'B1', nombre: 'Baja', puesto: 'Auxiliar', rol: 'empleado', password: 'Inicial123' } });
  bd().prepare('UPDATE empleados SET activo = 0 WHERE id = ?').run(r.cuerpo.id);
  const c = cliente();
  assert.doesNotMatch((await c.entrar('B1', 'mala')).cuerpo.error, /baja/);
  assert.match((await c.entrar('B1', 'Inicial123')).cuerpo.error, /baja/);
});

test('el trabajador debe cambiar contraseña y aceptar documentos antes de checar', async () => {
  assert.equal((await guardia.entrar('G1', 'Inicial123')).status, 200);
  let r = await guardia.pedir('/checar/estado');
  assert.equal(r.cuerpo.codigo, 'CAMBIAR_PASSWORD');
  // Cambio exigido: no pide la contraseña actual, pero no acepta repetir la temporal.
  r = await guardia.pedir('/auth/cambiar-password', { metodo: 'POST', datos: { nueva: 'Inicial123' } });
  assert.equal(r.status, 400);
  r = await guardia.pedir('/auth/cambiar-password', { metodo: 'POST', datos: { nueva: 'MiClave2026' } });
  assert.equal(r.status, 200);
  // Cambio voluntario: sí pide la contraseña actual.
  r = await guardia.pedir('/auth/cambiar-password', { metodo: 'POST', datos: { nueva: 'OtraClave2026' } });
  assert.match(r.cuerpo.error, /actual es incorrecta/);
  r = await guardia.pedir('/checar', { metodo: 'POST', datos: { tipo: 'entrada', lat: 19.4326, lng: -99.1332, precision: 10 } });
  assert.equal(r.status, 403);
  r = await guardia.pedir('/consentimientos', { metodo: 'POST', datos: { documentos: ['aviso_privacidad', 'acuerdo_registro'] } });
  assert.deepEqual(r.cuerpo.pendientes, []);
});

test('un trabajador no puede ver datos administrativos', async () => {
  assert.equal((await guardia.pedir('/empleados')).status, 403);
  assert.equal((await guardia.pedir('/bitacora')).status, 403);
  assert.equal((await guardia.pedir('/reportes/jornadas')).status, 403);
});

let idChecada;
test('checado con GPS dentro y fuera de zona', async () => {
  let r = await guardia.pedir('/checar', { metodo: 'POST', datos: { tipo: 'entrada', lat: 19.4327, lng: -99.1333, precision: 12 } });
  assert.equal(r.status, 201);
  assert.equal(r.cuerpo.dentro_geocerca, true);
  idChecada = r.cuerpo.id;
  r = await guardia.pedir('/checar', { metodo: 'POST', datos: { tipo: 'salida', lat: 19.4327, lng: -99.1333 } });
  assert.equal(r.status, 409, 'doble registro en menos de un minuto');
  // Fuera de zona con la geocerca obligatoria
  bd().prepare('UPDATE empresa SET exigir_geocerca = 1').run();
  bd().prepare("UPDATE checadas SET fecha_hora = fecha_hora WHERE 0").run(); // no-op
  const viejo = Date.now;
  Date.now = () => viejo() + 120000;
  r = await guardia.pedir('/checar', { metodo: 'POST', datos: { tipo: 'salida', lat: 19.45, lng: -99.1332, precision: 10 } });
  Date.now = viejo;
  assert.equal(r.status, 422);
  bd().prepare('UPDATE empresa SET exigir_geocerca = 0').run();
});

test('modalidades: chofer en ruta y home office', async () => {
  const alta = async (numero, extra) => {
    const r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero, nombre: numero, puesto: 'Auxiliar', rol: 'empleado', centro_id: idCentro, password: 'Inicial123', ...extra } });
    assert.equal(r.status, 201);
    bd().prepare('UPDATE empleados SET debe_cambiar_pw = 0 WHERE id = ?').run(r.cuerpo.id);
    const c = cliente();
    assert.equal((await c.entrar(numero, 'Inicial123')).status, 200);
    await c.pedir('/consentimientos', { metodo: 'POST', datos: { documentos: ['aviso_privacidad', 'acuerdo_registro'] } });
    return c;
  };
  const chofer = await alta('C1', { modalidad: 'ruta', domicilio_lat: 19.4, domicilio_lng: -99.2 });
  const casa = await alta('R1', { modalidad: 'remoto', domicilio_direccion: 'Casa', domicilio_lat: 19.40, domicilio_lng: -99.20, domicilio_radio_m: 100 });
  const lista = (await admin.pedir('/empleados')).cuerpo;
  assert.equal(lista.find((e) => e.numero === 'C1').domicilio_lat, null, 'solo se guarda domicilio en home office');
  assert.equal(lista.find((e) => e.numero === 'R1').domicilio_lat, 19.40);

  bd().prepare('UPDATE empresa SET exigir_geocerca = 1').run();
  // El chofer registra lejos de cualquier centro: no se bloquea ni queda "fuera de zona"
  let r = await chofer.pedir('/checar', { metodo: 'POST', datos: { tipo: 'entrada', lat: 19.30, lng: -99.25, precision: 15 } });
  assert.equal(r.status, 201);
  assert.equal(r.cuerpo.lugar, 'ruta');
  assert.equal(r.cuerpo.dentro_geocerca, null);
  assert.equal((await chofer.pedir('/checar/estado')).cuerpo.zona, null);
  // Home office: en su casa sí; lejos de su casa se bloquea con geocerca obligatoria
  r = await casa.pedir('/checar', { metodo: 'POST', datos: { tipo: 'entrada', lat: 19.4003, lng: -99.2002, precision: 10 } });
  assert.equal(r.status, 201);
  assert.equal(r.cuerpo.lugar, 'domicilio');
  assert.equal(r.cuerpo.dentro_geocerca, true);
  const viejo = Date.now;
  Date.now = () => viejo() + 120000;
  try {
    r = await casa.pedir('/checar', { metodo: 'POST', datos: { tipo: 'salida', lat: 19.42, lng: -99.20, precision: 10 } });
    assert.equal(r.status, 422);
    assert.match(r.cuerpo.error, /su domicilio/);
    bd().prepare('UPDATE empresa SET exigir_geocerca = 0').run();
    r = await casa.pedir('/checar', { metodo: 'POST', datos: { tipo: 'salida', lat: 19.42, lng: -99.20, precision: 10 } });
    assert.equal(r.status, 201);
    assert.equal(r.cuerpo.dentro_geocerca, false, 'fuera de su domicilio queda marcado');
  } finally { Date.now = viejo; }
  // Un día en la oficina cuenta como registro en el centro
  const vieja2 = Date.now;
  Date.now = () => vieja2() + 240000;
  try {
    r = await casa.pedir('/checar', { metodo: 'POST', datos: { tipo: 'entrada', lat: 19.4327, lng: -99.1333, precision: 10 } });
  } finally { Date.now = vieja2; }
  assert.equal(r.status, 201);
  assert.equal(r.cuerpo.lugar, 'centro');
  assert.equal(r.cuerpo.centro, 'Plaza');
  assert.ok(verificarIntegridad(bd()).checadas.ok, 'el lugar forma parte del sello y la cadena sigue íntegra');
});

test('los registros no pueden modificarse ni borrarse', () => {
  assert.throws(() => bd().prepare("UPDATE checadas SET fecha_hora = '2020-01-01' WHERE id = ?").run(idChecada), /inmutables/);
  assert.throws(() => bd().prepare('DELETE FROM checadas WHERE id = ?').run(idChecada), /no pueden borrarse/);
  assert.throws(() => bd().prepare('DELETE FROM bitacora').run(), /no puede borrarse/);
  assert.throws(() => bd().prepare('DELETE FROM empleados WHERE id = ?').run(idGuardia), /no se borran/);
});

test('corrección: el original se conserva y nadie aprueba la suya', async () => {
  const hoy = partesLocales(new Date(Date.now() - 3600000), 'America/Mexico_City');
  let r = await guardia.pedir('/correcciones', { metodo: 'POST', datos: { tipo: 'modificar', checada_id: idChecada, fecha: hoy.fecha, hora: hoy.hora, motivo: 'Llegué antes y no tenía señal en la caseta.' } });
  assert.equal(r.status, 201);
  const idCorr = r.cuerpo.id;
  assert.equal((await guardia.pedir(`/correcciones/${idCorr}/resolver`, { metodo: 'POST', datos: { aprobar: true } })).status, 403);
  r = await admin.pedir(`/correcciones/${idCorr}/resolver`, { metodo: 'POST', datos: { aprobar: true, comentario: 'ok' } });
  assert.equal(r.status, 200);
  const original = bd().prepare('SELECT fecha_hora FROM checadas WHERE id = ?').get(idChecada).fecha_hora;
  r = await admin.pedir('/reportes/modificaciones', {});
  // "Hace una hora" puede ser ayer (entre las 0:00 y la 1:00): el periodo llega hasta hoy
  const finPeriodo = partesLocales(new Date(), 'America/Mexico_City').fecha;
  const mod = (await admin.pedir(`/reportes/modificaciones?desde=${hoy.fecha}&hasta=${finPeriodo}`)).cuerpo.filas[0];
  assert.equal(mod.valor_original, original, 'el valor original queda documentado');
  assert.equal(mod.estatus, 'aprobada');
  r = await admin.pedir(`/correcciones/${idCorr}/resolver`, { metodo: 'POST', datos: { aprobar: false, comentario: 'x' } });
  assert.equal(r.status, 409, 'una corrección resuelta no cambia');
});

test('reporte CSV protegido contra fórmulas', async () => {
  await admin.pedir(`/empleados/${idGuardia}`, { metodo: 'PUT', datos: { numero: 'G1', nombre: '=HYPERLINK("x")', puesto: 'Guardia', rol: 'empleado', centro_id: idCentro } });
  const r = await fetch(`${base}/api/reportes/checadas?formato=csv`, { headers: { Cookie: '' } });
  assert.equal(r.status, 401);
  const csv = await admin.texto('/reportes/checadas?formato=csv');
  assert.ok(csv.startsWith('\uFEFF'), 'BOM para Excel');
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`), 'la fórmula queda neutralizada');
});

// ---------- Correcciones de la auditoría (v1.0.1) ----------
async function altaStaff(numero, rol, extra = {}) {
  const r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero, nombre: numero, puesto: 'Auxiliar', rol, password: 'Inicial123', ...extra } });
  assert.equal(r.status, 201);
  bd().prepare('UPDATE empleados SET debe_cambiar_pw = 0 WHERE id = ?').run(r.cuerpo.id);
  const c = cliente();
  assert.equal((await c.entrar(numero, 'Inicial123')).status, 200);
  return c;
}

test('control dual: quien solicita una corrección no puede autorizarla', async () => {
  const rrhh = await altaStaff('RH1', 'rrhh');
  const ayer = partesLocales(new Date(Date.now() - 86400000), 'America/Mexico_City');
  let r = await admin.pedir('/correcciones', { metodo: 'POST', datos: { tipo: 'agregar', empleado_id: idGuardia, tipo_checada: 'salida',
    fecha: ayer.fecha, hora: '07:00', motivo: 'El trabajador no pudo registrar su salida por falta de señal.' } });
  assert.equal(r.status, 201);
  const id = r.cuerpo.id;
  r = await admin.pedir(`/correcciones/${id}/resolver`, { metodo: 'POST', datos: { aprobar: true } });
  assert.equal(r.status, 403, 'el solicitante no aprueba su propia solicitud');
  assert.match(r.cuerpo.error, /usted solicitó/);
  r = await rrhh.pedir(`/correcciones/${id}/resolver`, { metodo: 'POST', datos: { aprobar: true } });
  assert.equal(r.status, 200, 'otra persona sí puede aprobarla');
});

test('privacidad: el supervisor no ve coordenadas de registros en casa ni la CURP', async () => {
  const R1 = bd().prepare("SELECT id FROM empleados WHERE numero = 'R1'").get().id;
  await admin.pedir(`/empleados/${R1}`, { metodo: 'PUT', datos: { numero: 'R1', nombre: 'R1', puesto: 'Auxiliar', rol: 'empleado', centro_id: idCentro, modalidad: 'remoto',
    curp: 'GOMC800101HDFRRR09', domicilio_direccion: 'Casa', domicilio_lat: 19.40, domicilio_lng: -99.20, domicilio_radio_m: 100 } });
  const sup = await altaStaff('S1', 'supervisor', { centro_id: idCentro, centros_supervisa: [idCentro] });
  const hoy = partesLocales(new Date(), 'America/Mexico_City').fecha;
  const q = `/reportes/checadas?desde=${sumarDias(hoy, -1)}&hasta=${hoy}&empleado_id=${R1}`;
  const deAdmin = (await admin.pedir(q)).cuerpo.filas.filter((c) => c.lugar === 'domicilio');
  const deSup = (await sup.pedir(q)).cuerpo.filas.filter((c) => c.lugar === 'domicilio');
  assert.ok(deAdmin.length > 0 && deAdmin.every((c) => c.lat != null), 'Administración ve las coordenadas');
  assert.equal(deSup.length, deAdmin.length);
  assert.ok(deSup.every((c) => c.lat == null && c.lng == null), 'el supervisor no ve las coordenadas del domicilio');
  assert.ok(deSup.every((c) => c.distancia_m != null), 'pero sí la distancia al domicilio');
  const enCentro = (await sup.pedir(q)).cuerpo.filas.filter((c) => c.lugar === 'centro');
  assert.ok(enCentro.every((c) => c.lat != null), 'los registros en un centro de trabajo sí muestran ubicación');
  const jornadas = (await sup.pedir(`/reportes/jornadas?desde=${sumarDias(hoy, -1)}&hasta=${hoy}&empleado_id=${R1}`)).cuerpo.filas;
  for (const f of jornadas) for (const c of [f.entrada, f.salida]) if (c?.lugar === 'domicilio') assert.equal(c.lat, null);
  // Tampoco en los tramos de la jornada (v1.3)
  const enTramos = jornadas.flatMap((f) => (f.tramos || []).flatMap((t) => [t.entrada, t.salida])).filter((c) => c?.lugar === 'domicilio');
  assert.ok(enTramos.length > 0 && enTramos.every((c) => c.lat == null && c.lng == null), 'los tramos no muestran el domicilio al supervisor');
  const csv = await sup.texto(`${q}&formato=csv`);
  assert.ok(!csv.includes('19.4003'), 'tampoco en el CSV');
  const emps = (await sup.pedir('/empleados')).cuerpo;
  assert.equal(emps.find((e) => e.numero === 'R1').curp, undefined, 'la CURP no llega al supervisor');
  assert.equal((await admin.pedir('/empleados')).cuerpo.find((e) => e.numero === 'R1').curp, 'GOMC800101HDFRRR09');
});

test('jornada: salida sin entrada después del fin del turno no se marca como falta', () => {
  const db = bd();
  const turno = Number(db.prepare(`INSERT INTO turnos (nombre, hora_inicio, horas, tipo, dias) VALUES ('Oficina', '09:00', 9, 'semanal', '1111111')`).run().lastInsertRowid);
  const emp = Number(db.prepare(`INSERT INTO empleados (numero, nombre, rol, password_hash, turno_id, creado_en) VALUES ('J1', 'Jornada', 'empleado', 'x', ?, '2026-01-01T00:00:00.000Z')`).run(turno).lastInsertRowid);
  const tz = 'America/Mexico_City';
  const fecha = '2026-11-10';
  insertarChecada(db, { empleado_id: emp, tipo: 'salida', fecha_hora: new Date(localAUtc(fecha, '18:05', tz)).toISOString(), origen: 'movil' });
  const empresa = { ...db.prepare('SELECT * FROM empresa WHERE id = 1').get(), zona_horaria: tz, tolerancia_min: 10 };
  const empleados = [{ id: emp, numero: 'J1', nombre: 'Jornada', turno_id: turno, creado_en: '2026-01-01T00:00:00.000Z' }];
  const filas = calcularJornadas(db, { empresa, empleados, desde: fecha, hasta: fecha });
  assert.equal(filas.length, 1, 'una sola fila: no se duplica como día no programado');
  assert.ok(filas[0].incidencias.includes('omision_entrada'));
  assert.ok(!filas[0].incidencias.includes('falta'));
  // Retardo: 09:10:35 se muestra como 09:10 y, con 10 min de tolerancia, no es retardo
  const fecha2 = '2026-11-11';
  insertarChecada(db, { empleado_id: emp, tipo: 'entrada', fecha_hora: new Date(localAUtc(fecha2, '09:10', tz).getTime() + 35000).toISOString(), origen: 'movil' });
  insertarChecada(db, { empleado_id: emp, tipo: 'salida', fecha_hora: new Date(localAUtc(fecha2, '18:00', tz).getTime() + 59000).toISOString(), origen: 'movil' });
  const [f2] = calcularJornadas(db, { empresa, empleados, desde: fecha2, hasta: fecha2 });
  assert.equal(f2.entrada.hora, '09:10');
  assert.ok(!f2.incidencias.includes('retardo'), 'coincide con la hora mostrada');
  assert.equal(f2.minutos, 530, '09:10 a 18:00 = 8 h 50 min');
});

test('verificar un respaldo no lo modifica', () => {
  const archivo = crearRespaldo(bd());
  const antes = fs.readFileSync(archivo);
  const db = abrirBDLectura(archivo);
  assert.equal(verificarIntegridad(db).checadas.ok, true);
  assert.throws(() => db.exec('DELETE FROM migraciones'), /readonly/);
  db.close();
  assert.ok(antes.equals(fs.readFileSync(archivo)), 'el archivo queda idéntico');
  assert.deepEqual(fs.readdirSync(path.dirname(archivo)).filter((f) => f.endsWith('-wal') || f.endsWith('-shm')), []);
  assert.throws(() => abrirBDLectura(path.join(dir, 'no-existe.db')), /No existe/);
});

test('al actualizar, se respalda la base de datos antes de migrar', () => {
  const sub = fs.mkdtempSync(path.join(dir, 'migrar-'));
  const archivo = path.join(sub, 'asistencia.db');
  // Simula una instalación de la versión anterior: solo la primera migración aplicada
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const vieja = new DatabaseSync(archivo);
  vieja.exec(fs.readFileSync(path.join(config.raiz, 'server', 'migrations', '001_init.sql'), 'utf8'));
  vieja.exec(`CREATE TABLE IF NOT EXISTS migraciones (nombre TEXT PRIMARY KEY, aplicada_en TEXT NOT NULL);
    INSERT INTO migraciones VALUES ('001_init.sql', '2026-01-01')`);
  vieja.close();
  const db = abrirBD(archivo);
  db.close();
  const copias = fs.readdirSync(path.join(sub, 'respaldos')).filter((f) => f.startsWith('antes-de-actualizar_'));
  assert.equal(copias.length, 1);
  const copia = abrirBDLectura(path.join(sub, 'respaldos', copias[0]));
  assert.deepEqual(copia.prepare('SELECT nombre FROM migraciones').all().map((x) => x.nombre), ['001_init.sql'], 'la copia es la versión anterior');
  copia.close();
  // Una instalación nueva no genera copia
  const nueva = path.join(fs.mkdtempSync(path.join(dir, 'nueva-')), 'asistencia.db');
  abrirBD(nueva).close();
  assert.equal(fs.existsSync(path.join(path.dirname(nueva), 'respaldos')), false);
});

test('hora de respaldo inválida: se usa 03:00 en lugar de respaldar sin parar', () => {
  const original = config.respaldoHora;
  const avisos = [];
  const timeout = globalThis.setTimeout;
  let espera;
  globalThis.setTimeout = (fn, ms) => { espera = ms; return { unref() {} }; };
  try {
    config.respaldoHora = '3am';
    programarRespaldos(bd(), { warn: (m) => avisos.push(m), info() {}, error() {} });
  } finally {
    globalThis.setTimeout = timeout;
    config.respaldoHora = original;
  }
  assert.match(avisos[0], /no es válida/);
  assert.ok(Number.isFinite(espera) && espera > 0, `espera ${espera}`);
});

test('la cadena de la bitácora se sella igual dentro y fuera de una transacción', () => {
  registrarBitacora(bd(), { actor: null, accion: 'prueba_fuera' });
  transaccion(bd(), () => registrarBitacora(bd(), { actor: null, accion: 'prueba_dentro' }));
  assert.equal(verificarIntegridad(bd()).bitacora.ok, true);
});

test('validación de fechas y números', () => {
  assert.equal(esFecha('2026-02-28'), true);
  assert.equal(esFecha('2026-02-31'), false);
  assert.equal(esFecha('2026-13-01'), false);
  assert.equal(numero('  '), null);
  assert.equal(numero(' 12.5 '), 12.5);
  for (const v of [false, true, [], {}]) assert.throws(() => numero(v), /no es válido/);
});

test('errores fuera de /api no muestran detalles internos', async () => {
  for (const ruta of ['/%', '/%E0%A4%A', '/vendor/leaflet/%']) {
    const t = await (await fetch(base + ruta)).text();
    assert.doesNotMatch(t, /\bat \w|node_modules|URIError|[A-Z]:\\/, ruta);
  }
});

// ---------- Verificación de identidad (v1.1): llave del celular y fotografía ----------
const crypto = await import('node:crypto');

/** CBOR mínimo para que el celular simulado arme su respuesta */
function cbor(v) {
  const cab = (mayor, n) => {
    if (n < 24) return Buffer.from([(mayor << 5) | n]);
    if (n < 256) return Buffer.from([(mayor << 5) | 24, n]);
    const b = Buffer.alloc(3); b[0] = (mayor << 5) | 25; b.writeUInt16BE(n, 1); return b;
  };
  if (typeof v === 'number') return v >= 0 ? cab(0, v) : cab(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([cab(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([cab(3, b.length), b]); }
  return Buffer.concat([cab(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

/** Celular simulado: guarda una llave privada P-256 y firma como lo haría el navegador */
function celular() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = crypto.randomBytes(16);
  let contador = 0;
  const cose = new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]);
  const datosAut = (rpId, banderas, conCredencial, cuenta) => {
    const c = Buffer.alloc(4); c.writeUInt32BE(cuenta);
    const partes = [crypto.createHash('sha256').update(rpId).digest(), Buffer.from([banderas]), c];
    if (conCredencial) { const l = Buffer.alloc(2); l.writeUInt16BE(credId.length); partes.push(Buffer.alloc(16), l, credId, cbor(cose)); }
    return Buffer.concat(partes);
  };
  return {
    crear(o, { origen = base, banderas = 0x45 } = {}) {
      const cd = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: o.challenge, origin: origen }));
      const att = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', datosAut(o.rp.id, banderas, true, 0)]]));
      return { id: credId.toString('base64url'), clientDataJSON: cd.toString('base64url'), attestationObject: att.toString('base64url') };
    },
    firmar(o, { origen = base, banderas = 0x05, llave = privateKey, repetirContador = false, rpId = o.rpId } = {}) {
      if (!repetirContador) contador++;
      const cd = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: o.challenge, origin: origen }));
      const ad = datosAut(rpId, banderas, false, contador);
      const firma = crypto.sign('sha256', Buffer.concat([ad, crypto.createHash('sha256').update(cd).digest()]), { key: llave, dsaEncoding: 'der' });
      return { id: credId.toString('base64url'), clientDataJSON: cd.toString('base64url'), authenticatorData: ad.toString('base64url'), signature: firma.toString('base64url') };
    },
  };
}

async function altaTrabajador(numero, extra = {}) {
  const r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero, nombre: numero, puesto: 'Auxiliar', rol: 'empleado', password: 'Inicial123', ...extra } });
  assert.equal(r.status, 201);
  bd().prepare('UPDATE empleados SET debe_cambiar_pw = 0 WHERE id = ?').run(r.cuerpo.id);
  const c = cliente();
  assert.equal((await c.entrar(numero, 'Inicial123')).status, 200);
  await c.pedir('/consentimientos', { metodo: 'POST', datos: { documentos: ['aviso_privacidad', 'acuerdo_registro'] } });
  return { c, id: r.cuerpo.id };
}
const enRuta = { tipo: 'entrada', lat: 19.30, lng: -99.25, precision: 15 };

test('configuración: la empresa elige qué verificación pide a cada modalidad', async () => {
  const e = (await admin.pedir('/empresa')).cuerpo;
  const r = await admin.pedir('/empresa', { metodo: 'PUT', datos: { ...e, llave_modalidades: ['ruta', 'inventada'], selfie_modalidades: [], selfie_dias: 30 } });
  assert.equal(r.status, 200);
  const despues = (await admin.pedir('/empresa')).cuerpo;
  assert.equal(despues.llave_modalidades, 'ruta');
  assert.equal(despues.selfie_modalidades, '');
  assert.equal(despues.selfie_dias, 30);
});

test('llave del celular: registro y confirmación de cada checada', async () => {
  const { c: chofer, id } = await altaTrabajador('L1', { modalidad: 'ruta' });
  const tel = celular();
  let r = await chofer.pedir('/checar/estado');
  assert.deepEqual(r.cuerpo.exige, { llave: true, selfie: false });
  assert.equal(r.cuerpo.tiene_llave, false);
  r = await chofer.pedir('/checar', { metodo: 'POST', datos: enRuta });
  assert.equal(r.status, 403, 'sin llave registrada no puede checar');

  // Registro: el celular debe haber pedido huella, rostro o PIN (bandera UV)
  let o = (await chofer.pedir('/llaves/opciones', { metodo: 'POST' })).cuerpo;
  r = await chofer.pedir('/llaves', { metodo: 'POST', datos: tel.crear(o, { banderas: 0x41 }) });
  assert.equal(r.status, 400, 'sin verificación del usuario');
  o = (await chofer.pedir('/llaves/opciones', { metodo: 'POST' })).cuerpo;
  r = await chofer.pedir('/llaves', { metodo: 'POST', datos: tel.crear(o, { origen: 'https://sitio-falso.example' }) });
  assert.equal(r.status, 400, 'desde otro origen');
  // Respuesta del navegador que no es un objeto: error controlado, no caída del servidor
  r = await chofer.pedir('/llaves', { metodo: 'POST', datos: { ...tel.crear(o), clientDataJSON: Buffer.from('null').toString('base64url') } });
  assert.equal(r.status, 400, 'clientDataJSON nulo');
  o = (await chofer.pedir('/llaves/opciones', { metodo: 'POST' })).cuerpo;
  r = await chofer.pedir('/llaves', { metodo: 'POST', datos: tel.crear(o) });
  assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
  r = await chofer.pedir('/llaves/opciones', { metodo: 'POST' });
  assert.equal(r.status, 409, 'solo una llave por trabajador');

  // Sin firma, con firma de otra llave o con otro reto: rechazado
  r = await chofer.pedir('/checar', { metodo: 'POST', datos: enRuta });
  assert.equal(r.status, 400);
  const otra = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  o = (await chofer.pedir('/checar/reto', { metodo: 'POST' })).cuerpo;
  r = await chofer.pedir('/checar', { metodo: 'POST', datos: { ...enRuta, llave: tel.firmar(o, { llave: otra }) } });
  assert.equal(r.status, 400, 'firma de otra llave');
  r = await chofer.pedir('/checar', { metodo: 'POST', datos: { ...enRuta, llave: tel.firmar({ ...o, challenge: 'reto-inventado' }) } });
  assert.equal(r.status, 400, 'reto que el servidor no emitió');

  // Firma válida
  o = (await chofer.pedir('/checar/reto', { metodo: 'POST' })).cuerpo;
  const firma = tel.firmar(o);
  r = await chofer.pedir('/checar', { metodo: 'POST', datos: { ...enRuta, llave: firma } });
  assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
  assert.equal(r.cuerpo.verificacion, 'llave');
  assert.equal(bd().prepare('SELECT verificacion FROM checadas WHERE id = ?').get(r.cuerpo.id).verificacion, 'llave');

  // La misma firma no sirve dos veces, ni una firma con el contador sin avanzar (llave copiada)
  r = await chofer.pedir('/checar', { metodo: 'POST', datos: { ...enRuta, tipo: 'salida', llave: firma } });
  assert.equal(r.status, 400, 'firma repetida');
  o = (await chofer.pedir('/checar/reto', { metodo: 'POST' })).cuerpo;
  r = await chofer.pedir('/checar', { metodo: 'POST', datos: { ...enRuta, tipo: 'salida', llave: tel.firmar(o, { repetirContador: true }) } });
  assert.equal(r.status, 400, 'contador sin avanzar');

  // Quitar la llave: solo Administración o RR. HH.; después puede registrar la de su nuevo celular
  r = await chofer.pedir(`/empleados/${id}/quitar-llave`, { metodo: 'POST' });
  assert.equal(r.status, 403);
  r = await admin.pedir(`/empleados/${id}/quitar-llave`, { metodo: 'POST' });
  assert.equal(r.status, 200);
  const nuevo = celular();
  o = (await chofer.pedir('/llaves/opciones', { metodo: 'POST' })).cuerpo;
  assert.equal((await chofer.pedir('/llaves', { metodo: 'POST', datos: nuevo.crear(o) })).status, 201);
  o = (await chofer.pedir('/checar/reto', { metodo: 'POST' })).cuerpo;
  r = await chofer.pedir('/checar', { metodo: 'POST', datos: { ...enRuta, tipo: 'salida', llave: tel.firmar(o) } });
  assert.equal(r.status, 403, 'la llave del celular anterior ya no sirve');
  // Si la instalación cambió de dirección, el sistema lo explica en lugar de dejar fallar al navegador
  bd().prepare("UPDATE llaves SET rp_id = 'direccion-anterior.example' WHERE empleado_id = ?").run(id);
  r = await chofer.pedir('/checar/reto', { metodo: 'POST' });
  assert.equal(r.status, 409, 'llave registrada con otra dirección');
  const acciones = bd().prepare("SELECT accion FROM bitacora WHERE accion IN ('registra_llave', 'quita_llave')").all().map((x) => x.accion);
  assert.deepEqual(acciones, ['registra_llave', 'quita_llave', 'registra_llave']);
});

test('fotografía del registro: obligatoria si se activa, solo la ven Administración y RR. HH.', async () => {
  bd().prepare("UPDATE empresa SET llave_modalidades = '', selfie_modalidades = 'ruta'").run();
  const { c: chofer } = await altaTrabajador('F1', { modalidad: 'ruta' });
  let r = await chofer.pedir('/checar', { metodo: 'POST', datos: enRuta });
  assert.equal(r.status, 400, 'falta la foto');
  r = await chofer.pedir('/checar', { metodo: 'POST', datos: { ...enRuta, selfie: 'data:image/png;base64,iVBORw0KGgo=' } });
  assert.equal(r.status, 400, 'solo JPEG');
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(3000), Buffer.from([0xff, 0xd9])]);
  r = await chofer.pedir('/checar', { metodo: 'POST', datos: { ...enRuta, selfie: `data:image/jpeg;base64,${jpeg.subarray(0, -2).toString('base64')}` } });
  assert.equal(r.status, 400, 'JPEG incompleto');
  r = await chofer.pedir('/checar', { metodo: 'POST', datos: { ...enRuta, selfie: `data:image/jpeg;base64,${jpeg.toString('base64')}` } });
  assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
  const folio = r.cuerpo.id;
  const fila = bd().prepare('SELECT verificacion, selfie_sha256 FROM checadas WHERE id = ?').get(folio);
  assert.equal(fila.verificacion, 'selfie');
  assert.equal(fila.selfie_sha256, crypto.createHash('sha256').update(jpeg).digest('hex'), 'la huella de la foto queda en el sello');

  assert.equal((await chofer.pedir(`/checadas/${folio}/selfie`)).status, 403);
  const sup = await altaStaff('SUPF', 'supervisor');
  assert.equal((await sup.pedir(`/checadas/${folio}/selfie`)).status, 403, 'el supervisor no ve fotos');
  const foto = await admin.binario(`/checadas/${folio}/selfie`);
  assert.equal(foto.status, 200);
  assert.equal(foto.tipo, 'image/jpeg');
  assert.deepEqual(foto.cuerpo, jpeg);
  assert.ok(bd().prepare("SELECT 1 FROM bitacora WHERE accion = 'ver_selfie' AND entidad_id = ?").get(folio), 'la consulta queda en la bitácora');

  // Al cumplirse el plazo se borra la foto, pero el registro y su sello siguen intactos
  const { borrarSelfiesVencidas } = await import('../server/routes/identidad.js');
  bd().prepare("UPDATE selfies SET creada_en = '2000-01-01T00:00:00.000Z' WHERE checada_id = ?").run(folio);
  assert.equal(borrarSelfiesVencidas(bd()), 1);
  assert.equal((await admin.pedir(`/checadas/${folio}/selfie`)).status, 404);
  const rep = (await admin.pedir('/reportes/checadas?desde=2000-01-01')).cuerpo;
  assert.ok(rep.filas === undefined || rep.filas.every((x) => x.id !== folio || x.tiene_selfie === 0));
  bd().prepare("UPDATE empresa SET selfie_modalidades = ''").run();
});

test('los registros con verificación de identidad conservan la cadena de sellos', () => {
  const v = verificarIntegridad(bd());
  assert.equal(v.checadas.ok, true, JSON.stringify(v.checadas.errores));
  assert.ok(bd().prepare('SELECT COUNT(*) AS n FROM checadas WHERE verificacion IS NOT NULL').get().n >= 2);
});

// Al final: esta prueba altera un registro a propósito y deja la cadena rota.
test('la verificación de integridad detecta una alteración directa', () => {
  assert.equal(verificarIntegridad(bd()).checadas.ok, true);
  assert.equal(verificarIntegridad(bd()).bitacora.ok, true);
  // Un atacante con acceso al archivo quita el trigger y altera un registro
  bd().exec('DROP TRIGGER checadas_no_update');
  bd().prepare("UPDATE checadas SET fecha_hora = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(idChecada);
  const r = verificarIntegridad(bd());
  assert.equal(r.checadas.ok, false);
  assert.match(r.checadas.errores[0].motivo, /alterado/);
});

// Al final: deja bloqueada la IP de las pruebas.
test('límite por IP: muchos ingresos correctos no bloquean; los fallidos sí', async () => {
  for (let i = 0; i < 25; i++) assert.equal((await cliente().entrar('admin', 'Clave12345')).status, 200, `ingreso ${i + 1}`);
  // Las pruebas anteriores ya tuvieron algunos intentos fallidos: el bloqueo llega en 20 fallidos como máximo.
  let fallidos = 0;
  while ((await cliente().entrar(`nadie${fallidos}`, 'Equivocada1')).status === 401) assert.ok(++fallidos <= 20);
  assert.equal((await cliente().entrar('admin', 'Clave12345')).status, 429, 'bloqueada la IP, ni la contraseña correcta entra');
});
