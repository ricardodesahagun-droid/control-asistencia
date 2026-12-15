// Crea o restablece una cuenta de administrador desde la consola del servidor.
// Uso: npm run crear-admin -- <numero> "<Nombre completo>"
// La contraseña se pide por la terminal (no queda en el historial de comandos).
import readline from 'node:readline';
import { bd, transaccion } from '../server/db.js';
import { hashPassword, validarPassword, registrarBitacora } from '../server/seguridad.js';

const [numero, nombre] = process.argv.slice(2);
if (!numero || !nombre) {
  console.error('Uso: npm run crear-admin -- <numero> "<Nombre completo>"');
  process.exit(1);
}

function preguntarOculto(texto) {
  return new Promise((resolver) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(texto)) process.stdout.write(s); };
    rl.question(texto, (r) => { rl.close(); process.stdout.write('\n'); resolver(r); });
  });
}

const pw = await preguntarOculto('Contraseña: ');
const err = validarPassword(pw);
if (err) { console.error(err); process.exit(1); }
if (pw !== await preguntarOculto('Repita la contraseña: ')) { console.error('Las contraseñas no coinciden.'); process.exit(1); }

const db = bd();
if (!db.prepare('SELECT 1 FROM empresa WHERE id = 1').get()) {
  console.error('Primero configure el sistema desde el navegador (pantalla inicial).');
  process.exit(1);
}
transaccion(db, () => {
  const existe = db.prepare('SELECT id FROM empleados WHERE numero = ?').get(numero);
  let id;
  if (existe) {
    db.prepare(`UPDATE empleados SET rol = 'admin', activo = 1, password_hash = ?, debe_cambiar_pw = 0, intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = ?`)
      .run(hashPassword(pw), existe.id);
    id = existe.id;
  } else {
    id = Number(db.prepare(`INSERT INTO empleados (numero, nombre, puesto, rol, password_hash, debe_cambiar_pw) VALUES (?, ?, 'Administrador', 'admin', ?, 0)`)
      .run(numero, nombre, hashPassword(pw)).lastInsertRowid);
  }
  registrarBitacora(db, { actor: null, accion: existe ? 'restablece_admin_consola' : 'alta_admin_consola', entidad: 'empleado', entidadId: id, detalle: { numero } });
});
console.log(`Administrador ${numero} listo.`);
