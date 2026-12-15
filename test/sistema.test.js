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
    async texto(ruta) { const r = await fetch(base + '/api' + ruta, { headers: { Cookie: cookie } }); return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await r.arrayBuffer()); },
  };
}

before(async () => {
  servidor = crearApp().listen(0);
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
  r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero: 'G1', nombre: 'Guardia Uno', rol: 'empleado', centro_id: idCentro, turno_id: r.cuerpo.id, password: 'Inicial123' } });
  assert.equal(r.status, 201);
  idGuardia = r.cuerpo.id;
  r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero: 'G2', nombre: 'Débil', password: '123' } });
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
  const r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero: 'B1', nombre: 'Baja', rol: 'empleado', password: 'Inicial123' } });
  bd().prepare('UPDATE empleados SET activo = 0 WHERE id = ?').run(r.cuerpo.id);
  const c = cliente();
  assert.doesNotMatch((await c.entrar('B1', 'mala')).cuerpo.error, /baja/);
  assert.match((await c.entrar('B1', 'Inicial123')).cuerpo.error, /baja/);
});

test('el trabajador debe cambiar contraseña y aceptar documentos antes de checar', async () => {
  assert.equal((await guardia.entrar('G1', 'Inicial123')).status, 200);
  let r = await guardia.pedir('/checar/estado');
  assert.equal(r.cuerpo.codigo, 'CAMBIAR_PASSWORD');
  r = await guardia.pedir('/auth/cambiar-password', { metodo: 'POST', datos: { actual: 'Inicial123', nueva: 'MiClave2026' } });
  assert.equal(r.status, 200);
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
    const r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero, nombre: numero, rol: 'empleado', centro_id: idCentro, password: 'Inicial123', ...extra } });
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
  const mod = (await admin.pedir(`/reportes/modificaciones?desde=${hoy.fecha}&hasta=${hoy.fecha}`)).cuerpo.filas[0];
  assert.equal(mod.valor_original, original, 'el valor original queda documentado');
  assert.equal(mod.estatus, 'aprobada');
  r = await admin.pedir(`/correcciones/${idCorr}/resolver`, { metodo: 'POST', datos: { aprobar: false, comentario: 'x' } });
  assert.equal(r.status, 409, 'una corrección resuelta no cambia');
});

test('reporte CSV protegido contra fórmulas', async () => {
  await admin.pedir(`/empleados/${idGuardia}`, { metodo: 'PUT', datos: { numero: 'G1', nombre: '=HYPERLINK("x")', rol: 'empleado', centro_id: idCentro } });
  const r = await fetch(`${base}/api/reportes/checadas?formato=csv`, { headers: { Cookie: '' } });
  assert.equal(r.status, 401);
  const csv = await admin.texto('/reportes/checadas?formato=csv');
  assert.ok(csv.startsWith('\uFEFF'), 'BOM para Excel');
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`), 'la fórmula queda neutralizada');
});

// ---------- Correcciones de la auditoría (v1.0.1) ----------
async function altaStaff(numero, rol, extra = {}) {
  const r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero, nombre: numero, rol, password: 'Inicial123', ...extra } });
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
  await admin.pedir(`/empleados/${R1}`, { metodo: 'PUT', datos: { numero: 'R1', nombre: 'R1', rol: 'empleado', centro_id: idCentro, modalidad: 'remoto',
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
