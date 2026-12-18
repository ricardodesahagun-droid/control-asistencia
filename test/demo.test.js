// Modo de demostración pública (MODO_DEMO=true): datos que se reinician, registros en vivo y candados.
// Va en un archivo aparte porque reemplaza la base de datos en uso.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asistencia-demo-'));
process.env.DATA_DIR = dir;
process.env.MODO_DEMO = 'true';
process.env.INTENTOS_MAXIMOS = '3';

const { crearApp } = await import('../server/app.js');
const { bd } = await import('../server/db.js');
const { reiniciarDemo, avanzarSimulacion, cargarDemo, _estadoDemo, PASSWORD_DEMO } = await import('../server/demo.js');
const { abrirBD } = await import('../server/db.js');
const { verificarIntegridad, insertarChecada } = await import('../server/seguridad.js');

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
    let cuerpo = null;
    try { cuerpo = await r.json(); } catch { /* */ }
    return { status: r.status, cuerpo };
  };
  return {
    pedir,
    async entrar(numero, password = PASSWORD_DEMO) {
      const r = await pedir('/auth/login', { metodo: 'POST', datos: { numero, password } });
      if (r.status === 200) csrf = (await pedir('/auth/yo')).cuerpo.csrf;
      return r;
    },
  };
}

before(async () => {
  reiniciarDemo();
  servidor = crearApp().listen(0);
  // El cliente de prueba reutiliza conexiones: sin esto, a veces toma una que el servidor
  // acaba de cerrar por inactividad y la prueba falla con ECONNRESET.
  servidor.keepAliveTimeout = 60000;
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => { servidor.close(); });

test('la pantalla de ingreso anuncia la demostración y sus cuentas', async () => {
  const s = (await cliente().pedir('/setup/estado')).cuerpo;
  assert.equal(s.necesitaSetup, false);
  assert.equal(s.demo.password, PASSWORD_DEMO);
  assert.ok(s.demo.usuarios.some((u) => u.numero === 'admin'));
  const c = cliente();
  for (const u of s.demo.usuarios) assert.equal((await c.entrar(u.numero)).status, 200, u.numero);
  assert.ok((await c.pedir('/auth/yo')).cuerpo.demo);
});

test('nadie puede bloquear una cuenta de la demostración', async () => {
  for (let i = 0; i < 6; i++) assert.equal((await cliente().entrar('admin', 'Equivocada1')).status, 401);
  assert.equal((await cliente().entrar('admin')).status, 200);
});

test('candados: contraseñas, cuentas de la demostración y textos de la empresa', async () => {
  const admin = cliente();
  await admin.entrar('admin');
  const r = await admin.pedir('/auth/cambiar-password', { metodo: 'POST', datos: { actual: PASSWORD_DEMO, nueva: 'OtraClave2026' } });
  assert.equal(r.status, 403);

  const idC001 = bd().prepare("SELECT id FROM empleados WHERE numero = 'C001'").get().id;
  assert.equal((await admin.pedir(`/empleados/${idC001}/estatus`, { metodo: 'POST', datos: { activo: false, motivo: 'x' } })).status, 403);
  assert.equal((await admin.pedir(`/empleados/${idC001}/restablecer-password`, { metodo: 'POST', datos: { password: 'Temporal2026' } })).status, 403);
  assert.equal((await admin.pedir(`/empleados/${idC001}`, { metodo: 'PUT', datos: { numero: 'C001', nombre: 'Otro nombre', puesto: 'Chofer', rol: 'empleado', modalidad: 'ruta' } })).status, 403);

  // Una persona nueva sí se puede dar de alta, editar y dar de baja; y entra a fijar su propia contraseña
  const centro = bd().prepare('SELECT id FROM centros LIMIT 1').get().id;
  const alta = await admin.pedir('/empleados', { metodo: 'POST', datos: { numero: 'N900', nombre: 'Visitante Prueba', rol: 'empleado', puesto: 'Auxiliar', modalidad: 'presencial', centro_id: centro, password: 'Temporal2026' } });
  assert.equal(alta.status, 201, JSON.stringify(alta.cuerpo));
  const nuevo = cliente();
  await nuevo.entrar('N900', 'Temporal2026');
  assert.equal((await nuevo.pedir('/auth/cambiar-password', { metodo: 'POST', datos: { nueva: 'MiClave2026' } })).status, 200);
  assert.equal((await admin.pedir(`/empleados/${alta.cuerpo.id}/estatus`, { metodo: 'POST', datos: { activo: false, motivo: 'prueba' } })).status, 200);

  // Empresa: las reglas sí, los textos no
  const e = (await admin.pedir('/empresa')).cuerpo;
  const reglas = await admin.pedir('/empresa', { metodo: 'PUT', datos: { ...e, tolerancia_min: 15, logo: undefined } });
  assert.equal(reglas.status, 200, JSON.stringify(reglas.cuerpo));
  assert.equal(bd().prepare('SELECT tolerancia_min FROM empresa').get().tolerancia_min, 15);
  const version = bd().prepare('SELECT version_documentos FROM empresa').get().version_documentos;
  assert.equal(version, e.version_documentos, 'guardar sin tocar los documentos no abre una nueva versión');
  const nombre = await admin.pedir('/empresa', { metodo: 'PUT', datos: { ...e, nombre: 'Texto ofensivo', logo: undefined } });
  assert.equal(nombre.status, 403);
  assert.match(nombre.cuerpo.error, /el nombre/);
});

test('la simulación agrega en vivo los registros del día sin duplicar los de un visitante', () => {
  const ahora = Date.parse('2026-12-15T12:00:00Z'); // martes, 06:00 en la Ciudad de México
  const db = abrirBD(path.join(dir, 'simulacion.db'));
  const { pendientes } = cargarDemo(db, { ahora });
  assert.ok(pendientes.length > 0, 'quedan registros del día por ocurrir');
  assert.ok(pendientes.every((p) => p.t >= ahora));
  // Un visitante registra por esa persona antes de que llegue la hora simulada
  const p = pendientes[0];
  insertarChecada(db, { empleado_id: p.id, tipo: p.tipo, fecha_hora: new Date(ahora).toISOString(), origen: 'movil', registrado_por: p.id });
  const total = pendientes.length;
  const n = avanzarSimulacion(db, pendientes, ahora + 24 * 3600000);
  assert.equal(pendientes.length, 0);
  assert.equal(n, total - 1, 'solo se omite la que el visitante ya registró');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM checadas WHERE empleado_id = ? AND fecha_hora = ?').get(p.id, new Date(p.t).toISOString()).n, 0);
  assert.equal(verificarIntegridad(db).checadas.ok, true);
  db.close();
});

test('el reinicio crea datos nuevos, cierra las sesiones y borra la base anterior', async () => {
  const c = cliente();
  await c.entrar('admin');
  const anterior = _estadoDemo.archivo;
  bd().prepare("INSERT INTO centros (nombre, lat, lng, radio_m) VALUES ('Basura de un visitante', 19, -99, 100)").run();
  reiniciarDemo(Date.now() + 1);
  assert.notEqual(_estadoDemo.archivo, anterior);
  assert.equal(fs.existsSync(anterior), false);
  assert.equal(bd().prepare("SELECT COUNT(*) AS n FROM centros WHERE nombre LIKE 'Basura%'").get().n, 0);
  assert.equal((await c.pedir('/auth/yo')).status, 401);
  assert.equal((await cliente().entrar('admin')).status, 200);
});
