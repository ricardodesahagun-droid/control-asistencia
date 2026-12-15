// Carga una empresa de demostración (oficina, almacén, choferes en ruta y home office) con 14 días de registros.
// Uso: npm run demo            (solo si la base está vacía)
//      npm run demo -- --reiniciar   (BORRA la base de datos actual y crea la demo)
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../server/config.js';
import { abrirBD, transaccion } from '../server/db.js';
import { hashPassword, insertarChecada, registrarBitacora, sha256 } from '../server/seguridad.js';
import { AVISO_PRIVACIDAD, ACUERDO_REGISTRO, rellenar } from '../server/plantillas.js';
import { localAUtc, sumarDias, hoyLocal } from '../server/services/tiempo.js';
import { turnoTrabajaEn } from '../server/services/jornada.js';
import { evaluarRegistro } from '../server/services/geocerca.js';

const TZ = 'America/Mexico_City';
const archivo = path.join(config.dataDir, 'asistencia.db');
if (process.argv.includes('--reiniciar')) {
  for (const sufijo of ['', '-wal', '-shm']) if (fs.existsSync(archivo + sufijo)) fs.unlinkSync(archivo + sufijo);
  console.log('Base de datos anterior eliminada.');
}
const db = abrirBD(archivo);
if (db.prepare('SELECT COUNT(*) AS n FROM empleados').get().n > 0) {
  console.error('La base de datos ya tiene información. Use "npm run demo -- --reiniciar" para borrarla y cargar la demostración.');
  process.exit(1);
}

// Aleatorio reproducible
let semilla = 20260501;
const azar = () => ((semilla = (semilla * 1664525 + 1013904223) % 4294967296) / 4294967296);
const entre = (a, b) => Math.round(a + azar() * (b - a));

const PASSWORD = 'Demo2026';
const hoy = hoyLocal(TZ);
const inicioDemo = sumarDias(hoy, -14);

transaccion(db, () => {
  const empresa = {
    nombre: 'Distribuidora del Valle, S.A. de C.V.', domicilio: 'Av. Insurgentes Sur 1000, Ciudad de México',
  };
  db.prepare(`INSERT INTO empresa (id, nombre, rfc, domicilio, industria, zona_horaria, tolerancia_min, etiqueta_centro, limite_jornada_h,
      aviso_privacidad, acuerdo_registro) VALUES (1, ?, 'DVA000101AB1', ?, 'logistica', ?, 10, 'Centro de trabajo', 12, ?, ?)`)
    .run(empresa.nombre, empresa.domicilio, TZ, AVISO_PRIVACIDAD, ACUERDO_REGISTRO);

  const centro = db.prepare('INSERT INTO centros (nombre, cliente, direccion, lat, lng, radio_m) VALUES (?, ?, ?, ?, ?, ?)');
  const centros = [
    ['Oficinas corporativas', null, 'Av. Insurgentes Sur 1000, Del Valle', 19.3866, -99.1735, 120],
    ['CEDIS Vallejo', null, 'Poniente 140, Industrial Vallejo', 19.4870, -99.1592, 200],
    ['Sucursal Santa Fe', null, 'Av. Vasco de Quiroga 3800, Santa Fe', 19.3594, -99.2752, 150],
  ].map((c) => Number(centro.run(...c).lastInsertRowid));
  const [OFICINAS, CEDIS, SANTAFE] = centros;

  const turno = db.prepare(`INSERT INTO turnos (nombre, hora_inicio, horas, tipo, dias, dias_trabajo, dias_descanso, fecha_ciclo)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const T = {
    oficina: Number(turno.run('Oficina L a V', '09:00', 9, 'semanal', '1111100', 1, 1, null).lastInsertRowid),
    almacen: Number(turno.run('Almacén L a S', '07:00', 8, 'semanal', '1111110', 1, 1, null).lastInsertRowid),
    ruta: Number(turno.run('Ruta L a S', '06:00', 10, 'semanal', '1111110', 1, 1, null).lastInsertRowid),
  };

  const hash = hashPassword(PASSWORD);
  const emp = db.prepare(`INSERT INTO empleados (numero, nombre, puesto, rol, centro_id, turno_id, modalidad,
      domicilio_direccion, domicilio_lat, domicilio_lng, domicilio_radio_m, password_hash, debe_cambiar_pw)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`);
  // [número, nombre, puesto, rol, centro, turno, modalidad, domicilio (home office)]
  const personas = [
    ['admin', 'Laura Méndez Ortiz', 'Gerente de administración', 'admin', OFICINAS, T.oficina, 'presencial'],
    ['rrhh01', 'Jorge Ramírez Salas', 'Recursos Humanos', 'rrhh', OFICINAS, T.oficina, 'presencial'],
    ['SUP01', 'Martha Cruz Villanueva', 'Supervisora de logística', 'supervisor', CEDIS, T.almacen, 'presencial'],
    ['O001', 'Sofía Navarro Ruiz', 'Analista contable', 'empleado', OFICINAS, T.oficina, 'presencial'],
    ['O002', 'Daniel Ortega Fuentes', 'Ejecutivo de ventas', 'empleado', SANTAFE, T.oficina, 'presencial'],
    ['A001', 'Patricia Gómez Díaz', 'Auxiliar de almacén', 'empleado', CEDIS, T.almacen, 'presencial'],
    ['C001', 'Juan Pérez Hernández', 'Chofer', 'empleado', CEDIS, T.ruta, 'ruta'],
    ['C002', 'Rosa Elena Torres', 'Chofer', 'empleado', CEDIS, T.ruta, 'ruta'],
    ['C003', 'Pedro Salinas Ríos', 'Repartidor', 'empleado', CEDIS, T.ruta, 'ruta'],
    ['R001', 'Andrea Vázquez León', 'Diseñadora', 'empleado', OFICINAS, T.oficina, 'remoto', ['Av. Miguel Ángel de Quevedo 500, Coyoacán', 19.3445, -99.1712]],
    ['R002', 'Luis Herrera Campos', 'Soporte técnico', 'empleado', OFICINAS, T.oficina, 'remoto', ['Calle Pino 45, Santa María la Ribera', 19.4512, -99.1613]],
  ];
  const ids = Object.fromEntries(personas.map((p) => [p[0], Number(emp.run(...p.slice(0, 7),
    p[7]?.[0] ?? null, p[7]?.[1] ?? null, p[7]?.[2] ?? null, p[7] ? 150 : null, hash).lastInsertRowid)]));
  db.prepare('UPDATE empleados SET creado_en = ?').run(localAUtc(sumarDias(inicioDemo, -1), '08:00', TZ).toISOString());
  db.prepare('INSERT INTO supervisor_centros (supervisor_id, centro_id) VALUES (?, ?)').run(ids.SUP01, CEDIS);

  // Aceptación de documentos
  const e = db.prepare('SELECT * FROM empresa').get();
  const cons = db.prepare(`INSERT INTO consentimientos (empleado_id, documento, version, texto_hash, ip, user_agent, fecha) VALUES (?, ?, 1, ?, '127.0.0.1', 'demo', ?)`);
  for (const id of Object.values(ids)) {
    if (id === ids.C003) continue; // uno pendiente para mostrar el aviso en el tablero
    cons.run(id, 'aviso_privacidad', sha256(rellenar(e.aviso_privacidad, e)), localAUtc(inicioDemo, '08:00', TZ).toISOString());
    cons.run(id, 'acuerdo_registro', sha256(rellenar(e.acuerdo_registro, e)), localAUtc(inicioDemo, '08:00', TZ).toISOString());
  }
  registrarBitacora(db, { actor: null, accion: 'configuracion_inicial', entidad: 'empresa', entidadId: 1, detalle: { demo: true } });

  // Generar checadas
  const turnos = new Map(db.prepare('SELECT * FROM turnos').all().map((t) => [t.id, t]));
  const todosCentros = db.prepare('SELECT * FROM centros').all();
  const filasEmp = new Map(db.prepare('SELECT * FROM empleados').all().map((x) => [x.id, x]));
  const cerca = (lat, lng, d = 0.0006) => ({ lat: lat + (azar() - 0.5) * d, lng: lng + (azar() - 0.5) * d, precision: entre(6, 35) });
  // Puntos de entrega en la ciudad para choferes
  const enRuta = () => ({ lat: 19.30 + azar() * 0.22, lng: -99.25 + azar() * 0.18, precision: entre(8, 40) });
  const eventos = [];
  const ahora = Date.now();
  for (const p of personas) {
    const id = ids[p[0]];
    const t = turnos.get(p[5]);
    const c = todosCentros.find((x) => x.id === p[4]);
    const modalidad = p[6];
    for (let f = inicioDemo; f <= hoy; f = sumarDias(f, 1)) {
      if (!turnoTrabajaEn(t, f)) continue;
      if (p[0] === 'A001' && f === sumarDias(hoy, -3)) continue; // una falta
      if (p[0] === 'O001' && (f === sumarDias(hoy, -8) || f === sumarDias(hoy, -7))) continue; // incapacidad
      const inicio = localAUtc(f, t.hora_inicio, TZ).getTime();
      let llegada = inicio + entre(-15, 6) * 60000;
      if (azar() < 0.12) llegada = inicio + entre(12, 35) * 60000; // retardo
      const salida = inicio + t.horas * 3600000 + entre(-3, 25) * 60000;
      const omitirSalida = p[0] === 'C002' && f === sumarDias(hoy, -2);
      let pEntrada;
      let pSalida;
      if (modalidad === 'ruta') {
        // Casi siempre salen del CEDIS; la salida queda donde terminó la última entrega
        pEntrada = azar() < 0.75 ? cerca(c.lat, c.lng) : enRuta();
        pSalida = azar() < 0.3 ? cerca(c.lat, c.lng) : enRuta();
      } else if (modalidad === 'remoto') {
        const fe = filasEmp.get(id);
        const diaEnOficina = p[0] === 'R002' && (f === sumarDias(hoy, -4) || f === sumarDias(hoy, -11));
        const base = diaEnOficina ? [c.lat, c.lng] : [fe.domicilio_lat, fe.domicilio_lng];
        const cafe = p[0] === 'R001' && f === sumarDias(hoy, -5); // checó desde una cafetería
        pEntrada = cafe ? cerca(base[0] + 0.005, base[1] + 0.003, 0.0004) : cerca(base[0], base[1], 0.0005);
        pSalida = cerca(base[0], base[1], 0.0005);
      } else {
        const fuera = p[0] === 'O002' && f === sumarDias(hoy, -5);
        pEntrada = cerca(c.lat, c.lng, fuera ? 0.004 : 0.0006);
        pSalida = cerca(c.lat, c.lng);
      }
      if (llegada < ahora) eventos.push({ id, tipo: 'entrada', t: llegada, ...pEntrada });
      if (salida < ahora && !omitirSalida) eventos.push({ id, tipo: 'salida', t: salida, ...pSalida });
    }
  }
  eventos.sort((a, b) => a.t - b.t);
  for (const ev of eventos) {
    const ub = evaluarRegistro(filasEmp.get(ev.id), todosCentros, ev.lat, ev.lng);
    insertarChecada(db, {
      empleado_id: ev.id, tipo: ev.tipo, fecha_hora: new Date(ev.t).toISOString(), origen: 'movil',
      centro_id: ub.centro?.id ?? null, lat: ev.lat, lng: ev.lng, precision_m: ev.precision,
      distancia_m: ub.distancia == null ? null : Math.round(ub.distancia * 10) / 10,
      dentro_geocerca: ub.dentro == null ? null : ub.dentro ? 1 : 0, lugar: ub.lugar,
      ip: '10.0.0.' + entre(2, 250), user_agent: 'Mozilla/5.0 (Linux; Android 14) demo', registrado_por: ev.id,
    });
  }

  // Corrección aprobada (la entrada se corrige con el original conservado) y una pendiente
  const ultimaEntradaC001 = db.prepare(`SELECT * FROM checadas WHERE empleado_id = ? AND tipo = 'entrada' ORDER BY fecha_hora DESC LIMIT 1 OFFSET 3`).get(ids.C001);
  if (ultimaEntradaC001) {
    const nuevo = new Date(Date.parse(ultimaEntradaC001.fecha_hora) - 20 * 60000).toISOString();
    const rid = Number(db.prepare(`INSERT INTO correcciones (empleado_id, tipo, checada_id, tipo_checada, valor_original, valor_nuevo, motivo,
        solicitado_por, solicitado_en, estatus, resuelto_por, resuelto_en, comentario)
      VALUES (?, 'modificar', ?, 'entrada', ?, ?, 'Llegué al CEDIS a las 5:45 pero no tenía datos en el celular; registré hasta que tuve señal.', ?, ?, 'aprobada', ?, ?, 'Confirmado con la bitácora de salida de unidades.')`)
      .run(ids.C001, ultimaEntradaC001.id, ultimaEntradaC001.fecha_hora, nuevo, ids.C001, ultimaEntradaC001.fecha_hora, ids.SUP01, ultimaEntradaC001.fecha_hora).lastInsertRowid);
    registrarBitacora(db, { actor: { id: ids.SUP01, numero: 'SUP01', nombre: 'Martha Cruz Villanueva' }, accion: 'aprueba_correccion', entidad: 'correccion', entidadId: rid });
  }
  const c002 = db.prepare(`SELECT * FROM checadas WHERE empleado_id = ? AND tipo = 'entrada' ORDER BY fecha_hora DESC LIMIT 1 OFFSET 1`).get(ids.C002);
  if (c002) {
    const salidaReal = new Date(Date.parse(c002.fecha_hora) + 10 * 3600000 + 5 * 60000).toISOString();
    db.prepare(`INSERT INTO correcciones (empleado_id, tipo, tipo_checada, valor_nuevo, motivo, solicitado_por)
      VALUES (?, 'agregar', 'salida', ?, 'Se me terminó la batería al final de la ruta y no pude registrar la salida.', ?)`).run(ids.C002, salidaReal, ids.C002);
  }
  db.prepare(`INSERT INTO incidencias (empleado_id, tipo, fecha_inicio, fecha_fin, motivo, creado_por) VALUES (?, 'incapacidad', ?, ?, 'Incapacidad IMSS folio AB123456', ?)`)
    .run(ids.O001, sumarDias(hoy, -8), sumarDias(hoy, -7), ids.rrhh01);
});

console.log(`
Demostración cargada (${inicioDemo} a ${hoy}).
Usuarios (contraseña para todos: ${PASSWORD}):
  admin   Administrador
  rrhh01  Recursos Humanos
  SUP01   Supervisora del CEDIS (almacén y choferes)
  O001    Oficina (presencial)
  C001    Chofer (en ruta)
  R001    Home office
  C003    Repartidor que aún no acepta el aviso de privacidad
Inicie con: npm start`);
