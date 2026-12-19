// Pruebas de la v1.3: disposiciones de la STPS para el registro electrónico de la jornada (DOF 16-dic-2026).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asistencia-dof-'));
process.env.DATA_DIR = dir;

const { crearApp } = await import('../server/app.js');
const { bd } = await import('../server/db.js');
const { verificarIntegridad, insertarChecada } = await import('../server/seguridad.js');
const { calcularJornadas } = await import('../server/services/jornada.js');
const { localAUtc, hoyLocal, sumarDias } = await import('../server/services/tiempo.js');
const { codigoInstalacion } = await import('../server/codigo-instalacion.js');

const TZ = 'America/Mexico_City';
let servidor;
let base;

function cliente() {
  let cookie = '';
  let csrf = '';
  const pedir = async (ruta, { metodo = 'GET', datos } = {}) => {
    const headers = { Cookie: cookie };
    if (datos !== undefined) headers['Content-Type'] = 'application/json';
    if (metodo !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf;
    const r = await fetch(base + '/api' + ruta, { method: metodo, headers, body: datos === undefined ? undefined : JSON.stringify(datos) });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const txt = await r.text();
    let cuerpo = null;
    try { cuerpo = JSON.parse(txt); } catch { cuerpo = txt; }
    return { status: r.status, cuerpo, tipo: r.headers.get('content-type') };
  };
  return {
    pedir,
    async entrar(numero, password) {
      const r = await pedir('/auth/login', { metodo: 'POST', datos: { numero, password } });
      if (r.status === 200) csrf = (await pedir('/auth/yo')).cuerpo.csrf;
      return r;
    },
    async refrescarCsrf() { csrf = (await pedir('/auth/yo')).cuerpo.csrf; },
    fijarCsrf(t) { csrf = t; },
  };
}

const admin = cliente();
let idCentro;

before(async () => {
  servidor = crearApp().listen(0);
  // El cliente de prueba reutiliza conexiones: sin esto, a veces toma una que el servidor
  // acaba de cerrar por inactividad y la prueba falla con ECONNRESET.
  servidor.keepAliveTimeout = 60000;
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  const r = await admin.pedir('/setup', { metodo: 'POST', datos: { codigo: codigoInstalacion(), empresa: 'Comercial Norte SA', numero: 'admin', nombre: 'Admin', password: 'Clave12345', zona_horaria: TZ } });
  assert.equal(r.status, 201);
  await admin.refrescarCsrf();
  idCentro = (await admin.pedir('/centros', { metodo: 'POST', datos: { nombre: 'Tienda', lat: 19.4326, lng: -99.1332, radio_m: 150 } })).cuerpo.id;
});
after(() => servidor.close());

async function altaTrabajador(numero, extra = {}) {
  const r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero, nombre: numero, puesto: 'Vendedora', rol: 'empleado', centro_id: idCentro, password: 'Inicial123', ...extra } });
  assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
  bd().prepare('UPDATE empleados SET debe_cambiar_pw = 0 WHERE id = ?').run(r.cuerpo.id);
  const c = cliente();
  assert.equal((await c.entrar(numero, 'Inicial123')).status, 200);
  await c.pedir('/consentimientos', { metodo: 'POST', datos: { documentos: ['aviso_privacidad', 'acuerdo_registro'] } });
  return { c, id: r.cuerpo.id };
}

// ---------- Cálculo de jornadas ----------
const empresaDe = () => ({ ...bd().prepare('SELECT * FROM empresa WHERE id = 1').get(), zona_horaria: TZ, tolerancia_min: 10 });
const marca = (emp, tipo, fecha, hora) => insertarChecada(bd(), { empleado_id: emp, tipo, fecha_hora: localAUtc(fecha, hora, TZ).toISOString(), origen: 'movil' });
function empleadoDirecto(numero, turnoId) {
  const id = Number(bd().prepare(`INSERT INTO empleados (numero, nombre, puesto, rol, password_hash, turno_id, creado_en)
    VALUES (?, ?, 'Auxiliar', 'empleado', 'x', ?, '2026-01-01T00:00:00.000Z')`).run(numero, numero, turnoId).lastInsertRowid);
  return { id, numero, nombre: numero, turno_id: turnoId, creado_en: '2026-01-01T00:00:00.000Z' };
}
const turnoDirecto = (nombre, inicio, horas, descanso = 0, dias = '1111111') => Number(bd().prepare(
  `INSERT INTO turnos (nombre, hora_inicio, horas, descanso_min, tipo, dias) VALUES (?, ?, ?, ?, 'semanal', ?)`).run(nombre, inicio, horas, descanso, dias).lastInsertRowid);

test('comida registrada: una sola jornada con dos tramos, descanso y horas ordinarias', () => {
  const emp = empleadoDirecto('K1', turnoDirecto('Oficina 9 a 6', '09:00', 9, 60));
  const f = '2026-11-03';
  marca(emp.id, 'entrada', f, '09:00'); marca(emp.id, 'salida', f, '14:00');
  marca(emp.id, 'entrada', f, '15:10'); marca(emp.id, 'salida', f, '18:30');
  const filas = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: f, hasta: f });
  assert.equal(filas.length, 1, 'el regreso de comida no crea un día "no programado"');
  const [x] = filas;
  assert.equal(x.tramos.length, 2);
  assert.equal(x.entrada.hora, '09:00');
  assert.equal(x.salida.hora, '18:30');
  assert.equal(x.descanso_min, 70);
  assert.equal(x.minutos, 500, '5 h + 3 h 20 min');
  assert.equal(x.ordinarias_min, 480, '9 h de horario menos 1 h de comida');
  assert.equal(x.extra_min, 20);
  assert.ok(!x.incidencias.includes('no_programado'));
  assert.equal(x.estado, 'ok');
});

test('horas extra: las primeras 9 de la semana son dobles y las siguientes triples (art. 68)', () => {
  const emp = empleadoDirecto('HX1', turnoDirecto('Chofer L a V', '09:00', 9, 60, '1111100'));
  // Lunes 16 a viernes 20 de noviembre de 2026, de 9:00 a 21:00: 3 h extra cada día (15 h en la semana)
  for (const f of ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']) {
    marca(emp.id, 'entrada', f, '09:00'); marca(emp.id, 'salida', f, '21:00');
  }
  const filas = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: '2026-11-16', hasta: '2026-11-20' });
  assert.deepEqual(filas.map((f) => f.extra_min), [180, 180, 180, 180, 180]);
  assert.deepEqual(filas.map((f) => f.extra_dobles_min), [180, 180, 180, 0, 0]);
  assert.deepEqual(filas.map((f) => f.extra_triples_min), [0, 0, 0, 180, 180]);
  // 2026: 9 h dobles y hasta 4 triples (13 h); las 2 h restantes del viernes pasan el máximo legal
  assert.deepEqual(filas.map((f) => f.extra_fuera_ley_min), [0, 0, 0, 0, 120]);
  assert.ok(filas[4].incidencias.includes('extra_excede_semana'));
  assert.ok(filas[4].incidencias.includes('extra_mas_4_dias'), 'quinto día de la semana con horas extra');
  assert.ok(!filas[3].incidencias.includes('extra_mas_4_dias'));
  // Un reporte que empieza a media semana toma en cuenta las horas extra de los días anteriores de esa semana
  const [jueves] = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: '2026-11-19', hasta: '2026-11-19' });
  assert.equal(jueves.fecha, '2026-11-19');
  assert.equal(jueves.extra_triples_min, 180);
});

test('2027: lo que pasa de 46 h ordinarias a la semana cuenta como extra (art. 59 y transitorio Segundo)', () => {
  const emp = empleadoDirecto('RF1', turnoDirecto('L a S 8 h', '08:00', 8, 0, '1111110'));
  const dias = ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-16'];
  for (const f of dias) { marca(emp.id, 'entrada', f, '08:00'); marca(emp.id, 'salida', f, '16:00'); }
  const filas = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: dias[0], hasta: dias[5] });
  assert.deepEqual(filas.map((f) => f.ordinarias_min), [480, 480, 480, 480, 480, 360]);
  assert.equal(filas[5].extra_min, 120);
  assert.equal(filas[5].extra_semanal_min, 120);
  assert.equal(filas[5].extra_dobles_min, 120);
  assert.ok(filas[5].incidencias.includes('horas_extra'));
});

test('semana que cruza el año: usa los límites del año en que termina', () => {
  const emp = empleadoDirecto('RF2', turnoDirecto('L a S 8 h b', '08:00', 8, 0, '1111110'));
  const dias = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'];
  for (const f of dias) { marca(emp.id, 'entrada', f, '08:00'); marca(emp.id, 'salida', f, '16:00'); }
  const filas = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: dias[0], hasta: dias[5] });
  assert.equal(filas[5].extra_semanal_min, 120, '48 h contra el máximo de 46 h de 2027');
});

test('2028: 10 h extra dobles a la semana (transitorio Cuarto)', () => {
  const emp = empleadoDirecto('RF3', turnoDirecto('L a V 8 h', '08:00', 8, 0, '1111100'));
  const dias = ['2028-01-10', '2028-01-11', '2028-01-12', '2028-01-13'];
  for (const f of dias) { marca(emp.id, 'entrada', f, '08:00'); marca(emp.id, 'salida', f, '19:00'); }
  const filas = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: dias[0], hasta: dias[3] });
  assert.equal(filas.reduce((s, f) => s + f.extra_dobles_min, 0), 600);
  assert.equal(filas.reduce((s, f) => s + f.extra_triples_min, 0), 120);
});

test('jornada de 16 h: pasa las 12 h diarias y las 4 h extra del día', () => {
  const emp = empleadoDirecto('RF4', turnoDirecto('Chofer 16', '06:00', 9, 60, '1111100'));
  marca(emp.id, 'entrada', '2026-11-24', '06:00'); marca(emp.id, 'salida', '2026-11-24', '23:00');
  const [x] = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: '2026-11-24', hasta: '2026-11-24' });
  assert.equal(x.minutos, 960);
  assert.equal(x.extra_min, 480);
  assert.ok(x.incidencias.includes('mas_12h'));
  assert.ok(x.incidencias.includes('extra_mas_4h'));
});

test('domingo de descanso trabajado: no son horas ordinarias y se paga como descanso, sin prima dominical', () => {
  const emp = empleadoDirecto('HX2', turnoDirecto('Chofer L a V b', '09:00', 9, 60, '1111100'));
  marca(emp.id, 'entrada', '2026-11-22', '07:00'); marca(emp.id, 'salida', '2026-11-22', '19:00');
  const [x] = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: '2026-11-22', hasta: '2026-11-22' });
  assert.equal(x.minutos, 660, '12 h menos 1 h de comida del horario');
  assert.equal(x.descanso_laborado_min, 480, 'hasta la jornada normal (8 h) es descanso trabajado');
  assert.equal(x.extra_min, 180, 'lo que pasa de la jornada normal es extra');
  assert.equal(x.ordinarias_min, 0);
  assert.equal(x.prima_dominical, false);
  assert.ok(x.incidencias.includes('descanso_laborado') && !x.incidencias.includes('domingo'));
  assert.ok(!x.incidencias.includes('no_programado'));
});

test('domingo dentro del turno: horas ordinarias, pero con prima dominical', () => {
  const emp = empleadoDirecto('HX3', turnoDirecto('Fin de semana', '09:00', 8, 0, '0000011'));
  marca(emp.id, 'entrada', '2026-11-22', '09:00'); marca(emp.id, 'salida', '2026-11-22', '17:00');
  const [x] = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: '2026-11-22', hasta: '2026-11-22' });
  assert.equal(x.ordinarias_min, 480);
  assert.equal(x.descanso_laborado_min, 0);
  assert.equal(x.prima_dominical, true);
  assert.ok(x.incidencias.includes('domingo'));
});

test('domingo trabajado sin turno asignado: se marca la prima dominical', () => {
  const emp = empleadoDirecto('HX5', null);
  marca(emp.id, 'entrada', '2026-11-22', '09:00'); marca(emp.id, 'salida', '2026-11-22', '17:00');
  const [x] = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: '2026-11-22', hasta: '2026-11-22' });
  assert.equal(x.prima_dominical, true);
});

test('segunda jornada el mismo día en que ya trabajó su turno: todo es tiempo extra', () => {
  const emp = empleadoDirecto('HX4', turnoDirecto('Oficina 9 a 5', '09:00', 8, 0, '1111100'));
  marca(emp.id, 'entrada', '2026-11-17', '09:00'); marca(emp.id, 'salida', '2026-11-17', '17:00');
  marca(emp.id, 'entrada', '2026-11-17', '23:00'); marca(emp.id, 'salida', '2026-11-18', '01:00');
  const filas = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: '2026-11-17', hasta: '2026-11-17' });
  assert.equal(filas.length, 2);
  const otra = filas.find((f) => !f.programado);
  assert.equal(otra.extra_min, 120);
  assert.equal(otra.ordinarias_min, 0);
  assert.ok(otra.incidencias.includes('no_programado'));
});

test('comida no registrada: se descuenta la del horario; si se fue temprano, no', () => {
  const emp = empleadoDirecto('K2', turnoDirecto('Oficina 9 a 6 b', '09:00', 9, 60));
  marca(emp.id, 'entrada', '2026-11-04', '09:00'); marca(emp.id, 'salida', '2026-11-04', '18:00');
  marca(emp.id, 'entrada', '2026-11-05', '09:00'); marca(emp.id, 'salida', '2026-11-05', '12:00');
  const [a, b] = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: '2026-11-04', hasta: '2026-11-05' });
  assert.equal(a.minutos, 480);
  assert.equal(a.descanso_programado, true);
  assert.equal(a.extra_min, 0);
  assert.equal(b.minutos, 180, 'tres horas trabajadas: no se descuenta comida');
  assert.equal(b.descanso_programado, false);
});

test('turno partido sin turno asignado: los tramos con una pausa corta son la misma jornada', () => {
  const emp = empleadoDirecto('K3', null);
  const f = '2026-11-06';
  marca(emp.id, 'entrada', f, '10:00'); marca(emp.id, 'salida', f, '14:00');
  marca(emp.id, 'entrada', f, '17:00'); marca(emp.id, 'salida', f, '21:00');
  const filas = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: f, hasta: f });
  assert.equal(filas.length, 1);
  assert.equal(filas[0].minutos, 480);
  assert.equal(filas[0].descanso_min, 180);
});

test('una salida intermedia sin regreso es omisión; la jornada del día siguiente no se mezcla', () => {
  const emp = empleadoDirecto('K4', turnoDirecto('Matutino', '08:00', 8));
  marca(emp.id, 'entrada', '2026-11-09', '08:00'); marca(emp.id, 'entrada', '2026-11-09', '13:00'); marca(emp.id, 'salida', '2026-11-09', '16:00');
  marca(emp.id, 'entrada', '2026-11-10', '08:00'); marca(emp.id, 'salida', '2026-11-10', '16:00');
  const [a, b] = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: '2026-11-09', hasta: '2026-11-10' });
  assert.ok(a.incidencias.includes('omision_salida'), 'falta la salida de comida');
  assert.equal(b.tramos.length, 1);
  assert.equal(b.minutos, 480);
});

test('historial de turnos: reasignar o cambiar un horario no altera los días anteriores', () => {
  const tA = turnoDirecto('Mañana', '07:00', 8);
  const tB = turnoDirecto('Tarde', '15:00', 8);
  const emp = empleadoDirecto('K5', tB);
  const db = bd();
  db.prepare(`INSERT INTO asignaciones_turno (empleado_id, turno_id, desde) VALUES (?, ?, '0000-01-01'), (?, ?, '2026-11-12')`).run(emp.id, tA, emp.id, tB);
  // Antes del cambio trabajaba de 07:00 a 15:00: llegar 07:05 no es retardo ni falta
  marca(emp.id, 'entrada', '2026-11-11', '07:05'); marca(emp.id, 'salida', '2026-11-11', '15:00');
  marca(emp.id, 'entrada', '2026-11-12', '15:00'); marca(emp.id, 'salida', '2026-11-12', '23:00');
  let [a, b] = calcularJornadas(db, { empresa: empresaDe(), empleados: [emp], desde: '2026-11-11', hasta: '2026-11-12' });
  assert.equal(a.horario, '07:00 a 15:00');
  assert.equal(a.estado, 'ok');
  assert.equal(b.horario, '15:00 a 23:00');
  // El turno Tarde cambia a 16:00 desde el 13: el día 12 conserva su horario
  db.prepare(`INSERT INTO turno_versiones (turno_id, desde, hora_inicio, horas, descanso_min, tipo, dias, dias_trabajo, dias_descanso)
    VALUES (?, '0000-01-01', '15:00', 8, 0, 'semanal', '1111111', 1, 1), (?, '2026-11-13', '16:00', 8, 0, 'semanal', '1111111', 1, 1)`).run(tB, tB);
  db.prepare(`UPDATE turnos SET hora_inicio = '16:00' WHERE id = ?`).run(tB);
  [a, b] = calcularJornadas(db, { empresa: empresaDe(), empleados: [emp], desde: '2026-11-12', hasta: '2026-11-13' });
  assert.equal(a.horario, '15:00 a 23:00');
  assert.ok(!a.incidencias.includes('retardo'));
  assert.equal(b.horario, '16:00 a 00:00');
});

test('baja: después del último día no se marcan faltas; tras el reingreso, sí se esperan jornadas', () => {
  const emp = empleadoDirecto('K6', turnoDirecto('Diario', '09:00', 8));
  bd().prepare(`INSERT INTO bajas (empleado_id, ultimo_dia, reingreso) VALUES (?, '2026-11-15', '2026-11-20')`).run(emp.id);
  const filas = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: '2026-11-15', hasta: '2026-11-21' });
  assert.deepEqual(filas.map((f) => f.fecha), ['2026-11-15', '2026-11-20', '2026-11-21']);
});

// ---------- API ----------
test('el puesto es obligatorio y la CURP se valida', async () => {
  let r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero: 'P1', nombre: 'Sin puesto', rol: 'empleado', password: 'Inicial123' } });
  assert.equal(r.status, 400);
  assert.match(r.cuerpo.error, /puesto/);
  r = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero: 'P1', nombre: 'X', puesto: 'Cajero', curp: 'NOVALIDA', rol: 'empleado', password: 'Inicial123' } });
  assert.match(r.cuerpo.error, /CURP/);
});

test('sin zona obligatoria se puede registrar sin ubicación (por ejemplo, desde una computadora)', async () => {
  const { c } = await altaTrabajador('PC1');
  let r = await c.pedir('/checar', { metodo: 'POST', datos: { tipo: 'entrada' } });
  assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
  assert.ok(r.cuerpo.avisos.includes('Registro sin ubicación.'));
  assert.equal((await c.pedir('/checar/estado')).cuerpo.ubicacion_obligatoria, false);
  // Con la zona obligatoria, el personal presencial debe enviar su ubicación
  bd().prepare('UPDATE empresa SET exigir_geocerca = 1').run();
  const viejo = Date.now;
  Date.now = () => viejo() + 120000;
  try {
    r = await c.pedir('/checar', { metodo: 'POST', datos: { tipo: 'salida' } });
    assert.equal(r.status, 400);
  } finally {
    Date.now = viejo;
    bd().prepare('UPDATE empresa SET exigir_geocerca = 0').run();
  }
});

test('registro sin conexión: conserva su hora, no se duplica y queda marcado en los reportes', async () => {
  const { c, id } = await altaTrabajador('SC1');
  const hace2h = new Date(Date.now() - 2 * 3600000);
  const reg = { id_cliente: 'a1b2c3d4-0001', tipo: 'entrada', hora_registro: hace2h.toISOString(),
    hora_dispositivo: new Date(hace2h.getTime() - 90000).toISOString(), lat: 19.4327, lng: -99.1333, precision: 12 };
  let r = await c.pedir('/checar/contingencia', { metodo: 'POST', datos: reg });
  assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
  const folio = r.cuerpo.id;
  // Reenvío (se perdió la respuesta): no se duplica
  r = await c.pedir('/checar/contingencia', { metodo: 'POST', datos: reg });
  assert.equal(r.status, 200);
  assert.equal(r.cuerpo.duplicado, true);
  assert.equal(r.cuerpo.id, folio);
  const fila = bd().prepare('SELECT * FROM checadas WHERE id = ?').get(folio);
  assert.equal(fila.fecha_hora, hace2h.toISOString(), 'hora del registro, no la de llegada');
  assert.equal(fila.contingencia, 1);
  assert.equal(fila.hora_dispositivo, reg.hora_dispositivo);
  assert.ok(Date.parse(fila.recibido_en) > hace2h.getTime());
  assert.ok(verificarIntegridad(bd()).checadas.ok, 'los campos nuevos forman parte del sello');
  // Hora futura o demasiado antigua: se rechaza
  r = await c.pedir('/checar/contingencia', { metodo: 'POST', datos: { ...reg, id_cliente: 'a1b2c3d4-0002', hora_registro: new Date(Date.now() + 3600000).toISOString() } });
  assert.equal(r.status, 422);
  r = await c.pedir('/checar/contingencia', { metodo: 'POST', datos: { ...reg, id_cliente: 'a1b2c3d4-0003', hora_registro: new Date(Date.now() - 8 * 86400000).toISOString() } });
  assert.equal(r.status, 422);
  // En los reportes queda marcado
  const hoy = hoyLocal(TZ);
  const dia = sumarDias(hoy, -1);
  r = await admin.pedir(`/reportes/jornadas?desde=${dia}&hasta=${hoy}&empleado_id=${id}`);
  assert.ok(r.cuerpo.filas.some((f) => f.incidencias.includes('contingencia')));
  r = await admin.pedir(`/reportes/checadas?desde=${dia}&hasta=${hoy}&empleado_id=${id}&formato=csv`);
  assert.match(r.cuerpo, /Sin conexión/);
  // La empresa puede desactivarlo
  bd().prepare('UPDATE empresa SET permitir_contingencia = 0').run();
  r = await c.pedir('/checar/contingencia', { metodo: 'POST', datos: { ...reg, id_cliente: 'a1b2c3d4-0004', tipo: 'salida', hora_registro: new Date(Date.now() - 3600000).toISOString() } });
  assert.equal(r.status, 403);
  bd().prepare('UPDATE empresa SET permitir_contingencia = 1').run();
});

test('cambio de turno y de horario: aplican desde la fecha indicada y no antes del último cambio', async () => {
  const hoy = hoyLocal(TZ);
  const t1 = (await admin.pedir('/turnos', { metodo: 'POST', datos: { nombre: 'T1', hora_inicio: '08:00', horas: 9, descanso_min: 60, tipo: 'semanal', dias: '1111100' } })).cuerpo.id;
  const t2 = (await admin.pedir('/turnos', { metodo: 'POST', datos: { nombre: 'T2', hora_inicio: '14:00', horas: 8, tipo: 'semanal', dias: '1111100' } })).cuerpo.id;
  const { id } = await altaTrabajador('CT1', { turno_id: t1 });
  const editar = (turno_id, turno_desde) => admin.pedir(`/empleados/${id}`, { metodo: 'PUT', datos: { numero: 'CT1', nombre: 'CT1', puesto: 'Vendedora', rol: 'empleado', centro_id: idCentro, turno_id, turno_desde } });
  let r = await editar(t2, sumarDias(hoy, -3));
  assert.equal(r.status, 200, JSON.stringify(r.cuerpo));
  const asig = bd().prepare('SELECT turno_id, desde FROM asignaciones_turno WHERE empleado_id = ? ORDER BY desde').all(id);
  assert.deepEqual(asig.map((a) => [a.turno_id, a.desde]), [[t1, '0000-01-01'], [t2, sumarDias(hoy, -3)]]);
  r = await editar(t1, sumarDias(hoy, -5));
  assert.equal(r.status, 400, 'no puede aplicar antes del último cambio');
  r = await editar(t1, sumarDias(hoy, 2));
  assert.equal(r.status, 400, 'no puede ser futura');
  // Cambio de horario de un turno
  r = await admin.pedir(`/turnos/${t1}`, { metodo: 'PUT', datos: { nombre: 'T1', hora_inicio: '09:00', horas: 9, descanso_min: 60, tipo: 'semanal', dias: '1111100' } });
  assert.equal(r.status, 200);
  const vers = bd().prepare('SELECT desde, hora_inicio FROM turno_versiones WHERE turno_id = ? ORDER BY desde').all(t1);
  assert.deepEqual(vers.map((v) => [v.desde, v.hora_inicio]), [['0000-01-01', '08:00'], [hoy, '09:00']]);
  r = await admin.pedir(`/turnos/${t1}`, { metodo: 'PUT', datos: { nombre: 'T1', hora_inicio: '09:00', horas: 9, descanso_min: 300, tipo: 'semanal', dias: '1111100' } });
  assert.equal(r.status, 400, 'el descanso no puede pasar de 4 h');
});

test('baja y reingreso con fechas', async () => {
  const hoy = hoyLocal(TZ);
  const { id } = await altaTrabajador('BJ1');
  let r = await admin.pedir(`/empleados/${id}/estatus`, { metodo: 'POST', datos: { activo: false, motivo: 'Renuncia voluntaria', ultimo_dia: sumarDias(hoy, -2) } });
  assert.equal(r.status, 200, JSON.stringify(r.cuerpo));
  r = await admin.pedir(`/empleados/${id}/estatus`, { metodo: 'POST', datos: { activo: false, motivo: 'Otra vez' } });
  assert.equal(r.status, 409);
  r = await admin.pedir(`/empleados/${id}/estatus`, { metodo: 'POST', datos: { activo: true, reingreso: sumarDias(hoy, -3) } });
  assert.equal(r.status, 400, 'el reingreso debe ser posterior a la baja');
  r = await admin.pedir(`/empleados/${id}/estatus`, { metodo: 'POST', datos: { activo: true, reingreso: hoy } });
  assert.equal(r.status, 200);
  const b = bd().prepare('SELECT ultimo_dia, reingreso FROM bajas WHERE empleado_id = ?').get(id);
  assert.deepEqual({ ...b }, { ultimo_dia: sumarDias(hoy, -2), reingreso: hoy });
});

test('reportes: datos del patrón, CURP, horas en número y exportación JSON', async () => {
  let r = await admin.pedir('/empresa');
  const e = r.cuerpo;
  r = await admin.pedir('/empresa', { metodo: 'PUT', datos: { ...e, rfc: 'CNO010101AB1', registro_patronal: 'Y5412345106', logo: undefined } });
  assert.equal(r.status, 200, JSON.stringify(r.cuerpo));
  r = await admin.pedir('/empresa', { metodo: 'PUT', datos: { ...e, rfc: 'MAL', logo: undefined } });
  assert.equal(r.status, 400);
  const { c, id } = await altaTrabajador('RP1', { curp: 'GOMC800101HDFRRR09' });
  await c.pedir('/checar', { metodo: 'POST', datos: { tipo: 'entrada', lat: 19.4327, lng: -99.1333, precision: 10 } });
  const hoy = hoyLocal(TZ);
  r = await admin.pedir(`/reportes/jornadas?desde=${hoy}&hasta=${hoy}&empleado_id=${id}&formato=csv`);
  const [enc, fila] = r.cuerpo.replace(/^﻿/, '').split('\r\n');
  assert.match(enc, /^Patrón,RFC o registro patronal,Fecha,No\. empleado,Nombre,CURP,Puesto/);
  assert.match(fila, /Comercial Norte SA,RFC CNO010101AB1 \/ Registro patronal Y5412345106/);
  assert.match(fila, /GOMC800101HDFRRR09,Vendedora/);
  r = await admin.pedir(`/reportes/jornadas?desde=${hoy}&hasta=${hoy}&empleado_id=${id}&formato=json`);
  assert.match(r.tipo, /application\/json/);
  assert.deepEqual(r.cuerpo.patron, { nombre: 'Comercial Norte SA', rfc: 'CNO010101AB1', registro_patronal: 'Y5412345106' });
  assert.equal(r.cuerpo.jornadas[0].trabajador.curp, 'GOMC800101HDFRRR09');
  assert.equal(r.cuerpo.jornadas[0].trabajador.puesto, 'Vendedora');
  // El tablero avisa de los datos que faltan
  r = await admin.pedir('/dashboard');
  assert.equal(r.cuerpo.datos_faltantes.patron, false);
  assert.ok(r.cuerpo.datos_faltantes.sin_curp >= 1);
});

test('incidencias de comisión y falla técnica justifican el día', async () => {
  const { id } = await altaTrabajador('IN1');
  const hoy = hoyLocal(TZ);
  for (const tipo of ['comision', 'falla_tecnica']) {
    const r = await admin.pedir('/incidencias', { metodo: 'POST', datos: { empleado_id: id, tipo, fecha_inicio: hoy, motivo: 'Prueba' } });
    assert.equal(r.status, 201, tipo);
  }
});

// ---------- Correcciones de la revisión de la v1.3 ----------
test('un registro cuya respuesta se perdió y luego se guardó sin conexión no se duplica', async () => {
  const { c, id } = await altaTrabajador('DUP1');
  let r = await c.pedir('/checar', { metodo: 'POST', datos: { tipo: 'entrada', lat: 19.4327, lng: -99.1333, precision: 10, id_cliente: 'dup1-0000-0001' } });
  assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
  // El celular no recibió la respuesta y lo guardó con una hora 90 s distinta (fuera de la ventana de ±60 s):
  // solo el identificador evita el duplicado
  const otraHora = new Date(Date.now() + 90000).toISOString();
  r = await c.pedir('/checar/contingencia', { metodo: 'POST', datos: { id_cliente: 'dup1-0000-0001', tipo: 'entrada', hora_registro: otraHora,
    hora_dispositivo: otraHora, lat: 19.4327, lng: -99.1333 } });
  assert.equal(r.status, 200);
  assert.equal(r.cuerpo.duplicado, true);
  assert.equal(bd().prepare('SELECT COUNT(*) AS n FROM checadas WHERE empleado_id = ?').get(id).n, 1);
  assert.ok(verificarIntegridad(bd()).checadas.ok);
});

test('los errores de sesión llevan un código para que el celular no descarte lo guardado', async () => {
  const { c } = await altaTrabajador('CSRF1');
  c.fijarCsrf('token-equivocado'); // como si la aplicación se hubiera abierto sin conexión
  const r = await c.pedir('/checar/contingencia', { metodo: 'POST', datos: {} });
  assert.equal(r.status, 403);
  assert.equal(r.cuerpo.codigo, 'CSRF');
});

test('registro sin ubicación queda señalado en la jornada', async () => {
  const { c, id } = await altaTrabajador('SU1');
  assert.equal((await c.pedir('/checar', { metodo: 'POST', datos: { tipo: 'entrada' } })).status, 201);
  const hoy = hoyLocal(TZ);
  const r = await admin.pedir(`/reportes/jornadas?desde=${sumarDias(hoy, -1)}&hasta=${hoy}&empleado_id=${id}`);
  assert.ok(r.cuerpo.filas.some((f) => f.incidencias.includes('sin_ubicacion')), JSON.stringify(r.cuerpo.filas.map((f) => f.incidencias)));
});

test('reingreso el mismo día de la baja (baja por error)', async () => {
  const hoy = hoyLocal(TZ);
  const { id } = await altaTrabajador('BJ2');
  assert.equal((await admin.pedir(`/empleados/${id}/estatus`, { metodo: 'POST', datos: { activo: false, motivo: 'Error' } })).status, 200);
  const r = await admin.pedir(`/empleados/${id}/estatus`, { metodo: 'POST', datos: { activo: true, reingreso: hoy } });
  assert.equal(r.status, 200, JSON.stringify(r.cuerpo));
});

test('renombrar un turno no se toma como cambio de horario', async () => {
  const t = Number(bd().prepare(`INSERT INTO turnos (nombre, hora_inicio, horas, tipo, dias, dias_trabajo, dias_descanso, fecha_ciclo, activo)
    VALUES ('Viejo', '09:00', 9, 'semanal', '1111100', 5, 2, NULL, 1)`).run().lastInsertRowid);
  const r = await admin.pedir(`/turnos/${t}`, { metodo: 'PUT', datos: { nombre: 'Nuevo', hora_inicio: '09:00', horas: 9, tipo: 'semanal', dias: '1111100', fecha_ciclo: hoyLocal(TZ) } });
  assert.equal(r.status, 200, JSON.stringify(r.cuerpo));
  assert.equal(bd().prepare('SELECT COUNT(*) AS n FROM turno_versiones WHERE turno_id = ?').get(t).n, 0);
});

test('un RFC guardado con guiones no impide guardar la configuración', async () => {
  bd().prepare("UPDATE empresa SET rfc = 'ABC-010101-XY1'").run();
  const e = (await admin.pedir('/empresa')).cuerpo;
  const r = await admin.pedir('/empresa', { metodo: 'PUT', datos: { ...e, tolerancia_min: 15 } });
  assert.equal(r.status, 200, JSON.stringify(r.cuerpo));
  assert.equal(bd().prepare('SELECT rfc FROM empresa').get().rfc, 'ABC010101XY1');
  bd().prepare('UPDATE empresa SET rfc = NULL').run();
});

// ---------- Horario flexible ----------
test('horario flexible: sin retardos, todo lo del día es su jornada y la falta se marca al terminar el día', () => {
  const turno = Number(bd().prepare(`INSERT INTO turnos (nombre, flexible, hora_inicio, horas, descanso_min, tipo, dias)
    VALUES ('Chofer flexible', 1, '00:00', 10, 0, 'semanal', '1111100')`).run().lastInsertRowid);
  const emp = empleadoDirecto('FX1', turno);
  marca(emp.id, 'entrada', '2026-11-23', '05:00'); marca(emp.id, 'salida', '2026-11-23', '15:00'); // lunes, 10 h
  marca(emp.id, 'entrada', '2026-11-24', '13:00'); marca(emp.id, 'salida', '2026-11-24', '23:30'); // martes, 10.5 h
  // miércoles sin registros
  marca(emp.id, 'entrada', '2026-11-26', '06:00'); marca(emp.id, 'salida', '2026-11-26', '10:00'); // jueves, dos tramos
  marca(emp.id, 'entrada', '2026-11-26', '17:00'); marca(emp.id, 'salida', '2026-11-26', '23:00'); // separados 7 h
  marca(emp.id, 'entrada', '2026-11-28', '08:00'); marca(emp.id, 'salida', '2026-11-28', '12:00'); // sábado (descanso)
  const ahora = localAUtc('2026-11-27', '12:00', TZ); // los registros del sábado aún no existen a esta hora, pero el cálculo los ve
  const filas = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: '2026-11-23', hasta: '2026-11-28', ahora });
  const dia = (f) => filas.filter((x) => x.fecha === f);
  const [lun] = dia('2026-11-23');
  assert.equal(lun.programado, true);
  assert.equal(lun.horario, 'flexible, 10 h');
  assert.equal(lun.retardo_min, 0);
  assert.ok(!lun.incidencias.includes('retardo'), 'entró a las 5:00 sin hora fija: no hay retardo');
  assert.equal(lun.ordinarias_min, 600);
  assert.equal(lun.extra_min, 0);
  const [mar] = dia('2026-11-24');
  assert.equal(mar.retardo_min, 0, 'entró a las 13:00: tampoco es retardo');
  assert.equal(mar.extra_min, 30);
  const [mie] = dia('2026-11-25');
  assert.equal(mie.estado, 'falta');
  assert.equal(dia('2026-11-26').length, 1, 'los dos tramos del jueves son un solo día');
  assert.equal(dia('2026-11-26')[0].minutos, 600);
  assert.equal(dia('2026-11-26')[0].extra_min, 0);
  const [vie] = dia('2026-11-27');
  assert.equal(vie.estado, 'pendiente', 'el viernes aún no termina: no es falta');
  const [sab] = dia('2026-11-28');
  assert.equal(sab.programado, false);
  assert.ok(sab.incidencias.includes('descanso_laborado'));
});

test('horario flexible desde la API: no pide hora de entrada', async () => {
  const r = await admin.pedir('/turnos', { metodo: 'POST', datos: { nombre: 'Ventas flexible', flexible: true, horas: 9, descanso_min: 60, tipo: 'semanal', dias: '1111100' } });
  assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
  const t = bd().prepare('SELECT * FROM turnos WHERE id = ?').get(r.cuerpo.id);
  assert.equal(t.flexible, 1);
  assert.equal(t.hora_inicio, '00:00');
  // Quitarle lo flexible sin dar hora de entrada no es válido
  const r2 = await admin.pedir(`/turnos/${r.cuerpo.id}`, { metodo: 'PUT', datos: { nombre: 'Ventas', flexible: false, horas: 9, tipo: 'semanal', dias: '1111100' } });
  assert.equal(r2.status, 400);
});

// ---------- Rol rotativo ----------
test('rol rotativo: cada semana toma el turno que le toca, sin retardos falsos', () => {
  const a = turnoDirecto('Matutino rol', '06:00', 8, 0, '1111100');
  const b = turnoDirecto('Nocturno rol', '22:00', 8, 0, '1111100');
  // Inicia un miércoles: cuenta desde el lunes de esa semana
  const rol = Number(bd().prepare(`INSERT INTO turnos (nombre, hora_inicio, horas, tipo, dias, fecha_ciclo, rotacion, rotacion_semanas)
    VALUES ('Rol planta', '00:00', 8, 'semanal', '1111100', '2026-12-02', ?, 1)`).run(JSON.stringify([a, b])).lastInsertRowid);
  const emp = empleadoDirecto('RR1', rol);
  marca(emp.id, 'entrada', '2026-11-30', '06:00'); marca(emp.id, 'salida', '2026-11-30', '14:00'); // semana 1: matutino
  marca(emp.id, 'entrada', '2026-12-07', '22:00'); marca(emp.id, 'salida', '2026-12-08', '06:00'); // semana 2: nocturno
  marca(emp.id, 'entrada', '2026-12-14', '06:05'); marca(emp.id, 'salida', '2026-12-14', '14:00'); // semana 3: matutino otra vez
  const ahora = localAUtc('2026-12-20', '12:00', TZ);
  const filas = calcularJornadas(bd(), { empresa: empresaDe(), empleados: [emp], desde: '2026-11-23', hasta: '2026-12-14', ahora });
  const dia = (f) => filas.find((x) => x.fecha === f);
  assert.equal(dia('2026-11-23'), undefined, 'antes de que inicie la rotación no hay jornada programada');
  assert.equal(dia('2026-11-30').turno, 'Rol planta: Matutino rol');
  assert.equal(dia('2026-11-30').horario, '06:00 a 14:00');
  assert.equal(dia('2026-11-30').retardo_min, 0);
  assert.equal(dia('2026-12-07').turno, 'Rol planta: Nocturno rol');
  assert.equal(dia('2026-12-07').horario, '22:00 a 06:00');
  assert.equal(dia('2026-12-07').retardo_min, 0, 'entró a las 22:00 su semana de noche: no es retardo');
  assert.equal(dia('2026-12-07').minutos, 480);
  assert.equal(dia('2026-12-14').horario, '06:00 a 14:00');
  assert.equal(dia('2026-12-14').retardo_min, 0, '5 min, dentro de la tolerancia');
  assert.equal(dia('2026-12-01').estado, 'falta', 'el martes de la semana matutina sin registros es falta');
});

test('rol rotativo desde la API: valida los turnos que alterna', async () => {
  const crear = (datos) => admin.pedir('/turnos', { metodo: 'POST', datos: { tipo: 'semanal', dias: '1111100', horas: 8, hora_inicio: '07:00', ...datos } });
  const a = (await crear({ nombre: 'Día API' })).cuerpo.id;
  const b = (await crear({ nombre: 'Noche API', hora_inicio: '22:00' })).cuerpo.id;
  const rol = await crear({ nombre: 'Rol API', tipo: 'rol', rotacion: [a, b], rotacion_semanas: 2, fecha_ciclo: '2026-12-07', horas: undefined, hora_inicio: undefined });
  assert.equal(rol.status, 201, JSON.stringify(rol.cuerpo));
  const t = bd().prepare('SELECT * FROM turnos WHERE id = ?').get(rol.cuerpo.id);
  assert.equal(t.rotacion, JSON.stringify([a, b]));
  assert.equal(t.rotacion_semanas, 2);
  assert.equal((await crear({ nombre: 'Rol corto', tipo: 'rol', rotacion: [a], fecha_ciclo: '2026-12-07' })).status, 400, 'un solo turno no es rol');
  assert.equal((await crear({ nombre: 'Rol de roles', tipo: 'rol', rotacion: [a, rol.cuerpo.id], fecha_ciclo: '2026-12-07' })).status, 400);
  const convertir = await admin.pedir(`/turnos/${a}`, { metodo: 'PUT', datos: { nombre: 'Día API', tipo: 'rol', rotacion: [b, b], fecha_ciclo: '2026-12-07', desde: hoyLocal(TZ) } });
  assert.equal(convertir.status, 400, 'un turno que forma parte de un rol no puede convertirse en rol');
});
