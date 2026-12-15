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
const { localAUtc, partesLocales } = await import('../server/services/tiempo.js');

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

test('configuración inicial solo una vez', async () => {
  const r = await admin.pedir('/setup', { metodo: 'POST', datos: { empresa: 'Prueba SA', industria: 'seguridad', numero: 'admin', nombre: 'Admin Prueba', password: 'Clave12345', zona_horaria: 'America/Mexico_City' } });
  assert.equal(r.status, 201);
  const otra = cliente();
  const r2 = await otra.pedir('/setup', { metodo: 'POST', datos: { empresa: 'X', numero: 'x', nombre: 'X', password: 'Clave12345' } });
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

test('bloqueo tras intentos fallidos', async () => {
  const c = cliente();
  for (let i = 0; i < 3; i++) assert.equal((await c.entrar('G1', 'mala')).status, 401);
  assert.equal((await c.entrar('G1', 'Inicial123')).status, 423);
  bd().prepare('UPDATE empleados SET bloqueado_hasta = NULL WHERE id = ?').run(idGuardia);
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
