// Código de instalación: protege la pantalla de configuración inicial.
// Mientras el sistema no tiene usuarios, cualquiera que conozca la dirección podría crear la cuenta de
// administrador. Por eso la configuración inicial pide este código, que solo aparece en el registro del
// servidor (lo ve quien instaló el sistema). Cambia cada vez que el servidor arranca, salvo que se fije
// con la variable CODIGO_INSTALACION.
import crypto from 'node:crypto';

// Sin letras ni números que se confundan al copiarlos (0/O, 1/I/L)
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

let codigo = null;

const normalizar = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function generar() {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALFABETO[crypto.randomInt(ALFABETO.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export function codigoInstalacion() {
  if (!codigo) codigo = process.env.CODIGO_INSTALACION?.trim() || generar();
  return codigo;
}

export function codigoValido(propuesto) {
  const a = Buffer.from(normalizar(propuesto));
  const b = Buffer.from(normalizar(codigoInstalacion()));
  return a.length === b.length && b.length > 0 && crypto.timingSafeEqual(a, b);
}

export function anunciarCodigo() {
  const linea = '='.repeat(66);
  console.log([
    linea,
    ' Configuración inicial pendiente.',
    ` Código de instalación:  ${codigoInstalacion()}`,
    ' Escríbalo en la pantalla "Configurar el sistema". Cambia si el servidor se reinicia.',
    linea,
  ].join('\n'));
}
