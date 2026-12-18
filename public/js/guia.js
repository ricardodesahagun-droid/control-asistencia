// Guía de cada sección: una pestaña en el borde derecho (en celular, un botón en la barra)
// abre un panel que explica para qué sirve la pantalla, qué se puede hacer ahí y cuál es el siguiente paso.
// Se abre sola la primera vez que cada persona entra a una sección (se recuerda en este navegador).
import { html, montar, ico } from './ui.js';

// Orden recomendado para poner en marcha el sistema; cada perfil ve solo las secciones que tiene permitidas
const ORDEN_STAFF = ['configuracion', 'centros', 'turnos', 'empleados', 'tablero', 'correcciones', 'incidencias', 'reportes', 'bitacora'];
const ORDEN_EMPLEADO = ['documentos', 'checar', 'historial', 'cuenta'];

const esStaff = (rol) => rol !== 'empleado';
const admin = (rol) => rol === 'admin';
const gestiona = (rol) => rol === 'admin' || rol === 'rrhh';

/** Textos de cada sección. `c` trae el rol y cómo llama la empresa a sus lugares de trabajo. */
const GUIAS = {
  configuracion: () => ({
    para: 'Los datos de su empresa y las reglas con las que el sistema calcula la jornada. Conviene llenarla antes que todo lo demás.',
    acciones: [
      'Capturar el nombre o razón social y el RFC o registro patronal: aparecen en todos los reportes',
      'Fijar la tolerancia de retardo y la duración máxima de una jornada',
      'Decidir si la ubicación es obligatoria al checar y si se permite registrar sin conexión',
      'Pedir huella, rostro o PIN del celular, o una fotografía, para confirmar cada registro',
      'Revisar el aviso de privacidad y el acuerdo que acepta el personal',
    ],
    saber: 'Si cambia el aviso de privacidad o el acuerdo, todo el personal tendrá que aceptarlos de nuevo antes de volver a checar.',
  }),
  centros: (c) => ({
    para: `Los lugares donde se trabaja (${c.centros}). Cada uno tiene un punto en el mapa y un radio: con esa zona el sistema sabe si alguien registró en el lugar correcto.`,
    acciones: [
      `Agregar cada ${c.centro} con su nombre y dirección`,
      'Tocar el mapa para marcar el punto exacto de la entrada',
      'Ajustar el radio permitido en metros',
      'Desactivar un lugar que ya no se usa, sin perder su historial',
    ],
    saber: 'Si el radio es muy chico, el GPS puede marcar «fuera de zona» a alguien que está en la puerta, sobre todo dentro de edificios. Empiece con el valor sugerido y ajústelo con la experiencia.',
  }),
  turnos: () => ({
    para: 'Los horarios de trabajo. Con ellos el sistema sabe a qué hora debe llegar cada quien y calcula retardos, faltas y horas trabajadas.',
    acciones: [
      'Crear turnos de días fijos, por ejemplo de lunes a viernes de 9:00 a 18:00',
      'Crear turnos rotativos, como 24x24 o 12x36',
      'Crear turnos de horario flexible, sin hora fija de entrada, para quien empieza a distinta hora cada día',
      'Crear roles rotativos que cambian de turno por semanas, por ejemplo una semana de día y otra de noche',
      'Indicar el tiempo de comida o descanso que no cuenta como jornada',
      'Cambiar un horario indicando desde qué día aplica',
    ],
    saber: [
      'Al cambiar un horario, los días anteriores se siguen calculando con el horario que tenían: el historial no se reescribe.',
      'Medio tiempo o pago por hora: cree un turno con la duración acordada (por ejemplo 4 h). Los reportes muestran las horas ordinarias de cada día y lo que pase de esa duración aparece como horas extra.',
      'Esperar a disposición de la empresa (una carga, a un cliente, una instrucción) también es jornada (art. 58 LFT): el trabajador no debe marcar salida mientras espera. Solo el descanso en que puede irse del lugar se descuenta (art. 64).',
    ],
  }),
  empleados: (c) => (gestiona(c.rol) ? {
    para: 'Todas las personas que usan el sistema: quienes registran su asistencia y quienes lo administran.',
    acciones: [
      'Dar de alta a alguien con su número, puesto, turno y contraseña inicial',
      `Asignarle su ${c.centro} o la modalidad de home office con su domicilio`,
      'Elegir su perfil: Trabajador, Supervisor, Recursos Humanos o Administrador',
      'Dar de baja o reingresar a una persona sin perder su historial',
      'Quitar la llave del celular si alguien lo cambió o lo perdió',
    ],
    saber: 'La primera vez que entra, cada persona cambia su contraseña y acepta el aviso de privacidad y el acuerdo. Hasta entonces no puede checar.',
  } : {
    para: 'La lista del personal a su cargo, con su puesto, su turno y su lugar de trabajo.',
    acciones: [
      'Buscar a una persona por nombre o número',
      'Consultar su turno, su modalidad y si ya registró la llave de su celular',
      'Ver al personal activo y al que ya fue dado de baja',
    ],
    saber: 'Las altas, bajas y cambios de datos los hacen Recursos Humanos o la administración.',
  }),
  tablero: () => ({
    para: 'La foto del día: quién está trabajando, quién no ha llegado y qué necesita su atención.',
    acciones: [
      'Ver quién está en jornada ahora y desde qué hora',
      'Revisar retardos, faltas y correcciones por revisar en «Requiere atención»',
      'Ver los turnos que están por iniciar',
      'Consultar en el mapa dónde se hicieron los últimos registros',
    ],
    saber: 'Una falta en el tablero no es definitiva: si la persona tenía permiso, vacaciones o incapacidad, regístrelo en Permisos e incidencias y el día queda justificado.',
  }),
  checar: (c) => (esStaff(c.rol) ? {
    para: 'Aquí registra su propia entrada y salida, igual que cualquier trabajador.',
    acciones: [
      'Registrar su entrada o su salida con un toque',
      'Ver a qué distancia está de su lugar de trabajo',
      'Registrar sin conexión, si la empresa lo permite: se envía sola al volver la señal',
    ],
    saber: [
      'Ningún registro se puede borrar. Si se equivocó, pida una corrección en Mi historial; otra persona autorizada debe aprobarla.',
      'Esperar a disposición de la empresa (una carga, a un cliente, una instrucción) también es jornada (art. 58 LFT): no marque su salida mientras espera.',
    ],
  } : {
    para: 'Aquí marca su entrada al llegar y su salida al terminar.',
    acciones: [
      'Tocar el botón grande para marcar su entrada o su salida',
      'Permitir la ubicación cuando el celular la pida',
      'Si su empresa lo pide, confirmar con su huella, rostro o PIN, o tomarse una foto',
      'Si no hay señal, registrar de todos modos (si su empresa lo permite): se envía sola después',
    ],
    saber: [
      'Si olvidó marcar o marcó mal, no se preocupe: en Mi historial puede pedir la corrección.',
      'Esperar a disposición de la empresa (una carga, a un cliente, una instrucción) también es jornada (art. 58 LFT): no marque su salida mientras espera. Marque salida solo cuando termine su día o cuando pueda irse a descansar.',
    ],
  }),
  historial: () => ({
    para: 'Sus días de trabajo: a qué hora entró, a qué hora salió y cuántas horas sumó.',
    acciones: [
      'Elegir las fechas que quiere revisar',
      'Pedir la corrección de un día con «Corregir este día»',
      'Ver si sus solicitudes de corrección fueron aprobadas o rechazadas',
    ],
    saber: 'Su supervisor o Recursos Humanos revisa cada solicitud. El registro original no se borra: queda guardado junto con la corrección.',
  }),
  correcciones: () => ({
    para: 'Aquí llegan las solicitudes para arreglar un registro: una entrada olvidada, una salida a la hora equivocada o un registro duplicado.',
    acciones: [
      'Leer el motivo y aprobar o rechazar cada solicitud',
      'Agregar un registro que un trabajador omitió',
      'Consultar las solicitudes ya aprobadas o rechazadas',
    ],
    saber: 'Nada se borra: el reporte para la autoridad muestra el valor original, el nuevo, quién lo pidió y quién lo autorizó. Nadie puede aprobar su propia solicitud.',
  }),
  incidencias: (c) => ({
    para: 'Para justificar los días en que alguien no checó por un motivo válido, y que no cuenten como falta.',
    acciones: [
      'Registrar permisos, vacaciones, incapacidades, comisiones o descansos',
      'Indicar el periodo con fecha de inicio y de fin',
      'Anotar el motivo o una referencia, como el folio de la incapacidad',
      ...(gestiona(c.rol) ? ['Cancelar una incidencia capturada por error'] : []),
    ],
    saber: 'Una incidencia justifica días completos. Si la persona sí trabajó pero olvidó checar, lo que corresponde es una corrección.',
  }),
  reportes: () => ({
    para: 'La evidencia: los reportes de asistencia para la nómina, para dar seguimiento al personal o para presentar en una inspección de la STPS.',
    acciones: [
      'Ver las jornadas por día o un resumen por trabajador',
      'Generar la ficha individual para la autoridad',
      'Consultar los registros originales con su ubicación',
      'Ver todas las correcciones realizadas',
      'Descargar en Excel (CSV) o imprimir y guardar como PDF',
    ],
    saber: 'Cada registro lleva un sello encadenado (hash) que permite demostrar que no se alteró después.',
  }),
  bitacora: (c) => ({
    para: 'El registro de todo lo que se hace en el sistema (quién, qué y cuándo)' + (admin(c.rol) ? ' y los respaldos de la información.' : '.'),
    acciones: [
      'Buscar movimientos por fecha o por texto',
      'Verificar la integridad: comprobar que ningún registro fue alterado',
      ...(admin(c.rol) ? ['Descargar un respaldo de la información'] : []),
    ],
    saber: admin(c.rol)
      ? 'Cada día se crea un respaldo automático. Si aparece el aviso de que solo están en este servidor, configure la copia externa o descargue un respaldo de vez en cuando.'
      : 'La bitácora no se puede editar ni borrar: es la prueba de que la información se maneja correctamente.',
  }),
  documentos: () => ({
    para: 'El aviso de privacidad y el acuerdo que explican cómo se registra la asistencia en su empresa y qué datos se guardan.',
    acciones: [
      'Leer qué datos se guardan y para qué',
      'Aceptarlos para poder registrar su asistencia',
    ],
    saber: 'Si la empresa los cambia, se le pedirá aceptarlos de nuevo.',
  }),
  cuenta: (c) => ({
    para: 'Sus datos de acceso al sistema.',
    acciones: [
      'Cambiar su contraseña',
      'Registrar la llave de este celular para confirmar sus registros con huella, rostro o PIN',
      'Cerrar sesión',
    ],
    saber: esStaff(c.rol)
      ? 'Use una contraseña que no use en otros sitios: con su perfil se puede consultar información del personal.'
      : 'Si cambia de celular, registre la llave en el nuevo. Si perdió el anterior, avise a Recursos Humanos para que quiten la llave vieja.',
  }),
};

let ctx = null;        // { usuarioId, rol, permitida(r), titulo(r), centro, centros }
let raiz = null;       // <aside id="guia">
let rutaActual = null;
let seguir = false;    // se llegó con «Siguiente paso»: el panel se queda abierto
let origen = null;     // botón que abrió el panel, para devolverle el foco

const clave = () => `guia-vistas:${ctx.usuarioId}`;
function vistas() { try { return new Set(JSON.parse(localStorage.getItem(clave()) || '[]')); } catch { return new Set(); } }
function marcarVista(r) {
  try { const v = vistas(); v.add(r); localStorage.setItem(clave(), JSON.stringify([...v])); } catch { /* almacenamiento bloqueado */ }
}

/** Botón para la barra superior (celular y pantallas angostas) */
export const botonGuia = () => html`
  <button type="button" class="btn-icono guia-boton" data-guia-abrir aria-controls="guia" aria-expanded="false"
    aria-label="¿Qué hago aquí? Guía de esta sección" title="¿Qué hago aquí? (tecla ?)">${ico('ayuda')}</button>`;

/** Pestaña del borde derecho y panel */
export const panelGuia = () => html`
  <button type="button" class="guia-pestana" data-guia-abrir aria-controls="guia" aria-expanded="false" title="Guía de esta sección (tecla ?)">
    ${ico('ayuda')}<span>¿Qué hago aquí?</span></button>
  <aside class="guia" id="guia" aria-labelledby="guia-titulo" inert></aside>`;

export function iniciarGuia(marco, datos) {
  ctx = datos;
  raiz = marco.querySelector('#guia');
  rutaActual = null;
  marco.querySelectorAll('[data-guia-abrir]').forEach((b) => b.addEventListener('click', (ev) => {
    if (raiz.classList.contains('abierta')) cerrar(); else { origen = ev.currentTarget; abrir(true); }
  }));
  raiz.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-guia-cerrar]')) cerrar();
    else if (ev.target.closest('[data-guia-siguiente]')) seguir = true;
  });
}

// Teclado: «?» abre o cierra, Esc cierra. Un solo escucha para toda la sesión.
document.addEventListener('keydown', (ev) => {
  if (!raiz || !raiz.isConnected || document.querySelector('dialog[open], .confirmacion')) return;
  const t = ev.target;
  const escribiendo = t.closest?.('input, textarea, select, [contenteditable="true"]');
  if (ev.key === 'Escape' && raiz.classList.contains('abierta')) { cerrar(); return; }
  if (ev.key === '?' && !escribiendo && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
    ev.preventDefault();
    if (raiz.classList.contains('abierta')) cerrar(); else { origen = document.activeElement; abrir(true); }
  }
});

function estadoBotones(abierta) {
  document.querySelectorAll('[data-guia-abrir]').forEach((b) => b.setAttribute('aria-expanded', String(abierta)));
}

function abrir(porUsuario) {
  if (!rutaActual) return;
  raiz.inert = false;
  raiz.classList.add('abierta');
  estadoBotones(true);
  marcarVista(rutaActual);
  if (porUsuario) raiz.querySelector('#guia-titulo')?.focus({ preventScroll: true });
}

function cerrar() {
  const enfocado = raiz.contains(document.activeElement);
  raiz.classList.remove('abierta');
  raiz.inert = true;
  estadoBotones(false);
  if (enfocado) {
    // Vuelve al botón que la abrió; si no hay (tecla ?), al botón de la guía que esté visible
    const visible = (el) => el?.isConnected && el.getClientRects().length > 0 && el !== document.body;
    const volver = visible(origen) ? origen : [...document.querySelectorAll('[data-guia-abrir]')].find(visible);
    volver?.focus?.({ preventScroll: true });
  }
  origen = null;
}

/** Se llama en cada cambio de sección */
export function mostrarGuia(ruta, { automatica = true } = {}) {
  if (!raiz || !ctx) return;
  const crear = GUIAS[ruta];
  rutaActual = crear ? ruta : null;
  document.querySelectorAll('[data-guia-abrir]').forEach((b) => { b.hidden = !crear; });
  if (!crear) { cerrar(); return; }

  const g = crear(ctx);
  const orden = (esStaff(ctx.rol) ? ORDEN_STAFF : ORDEN_EMPLEADO).filter(ctx.permitida);
  const i = orden.indexOf(ruta);
  const siguiente = i >= 0 && i < orden.length - 1 ? orden[i + 1] : null;

  montar(raiz, html`
    <header class="guia-cab">
      <span class="guia-sello">${ico('ayuda')}</span>
      <div><small>Guía de la sección</small><h2 id="guia-titulo" tabindex="-1">${ctx.titulo(ruta)}</h2></div>
      <button type="button" class="btn-icono" data-guia-cerrar aria-label="Cerrar la guía">${ico('x')}</button>
    </header>
    <div class="guia-cuerpo">
      <h3>Para qué sirve</h3>
      <p>${g.para}</p>
      <h3>Qué puede hacer aquí</h3>
      <ul class="guia-lista">${g.acciones.map((a) => html`<li>${a}</li>`)}</ul>
      <div class="guia-saber"><h3>Bueno saber</h3>${[g.saber].flat().map((s) => html`<p>${s}</p>`)}</div>
    </div>
    <footer class="guia-pie">
      ${siguiente ? html`
        <a class="guia-siguiente" href="#/${siguiente}" data-guia-siguiente>
          <span><small>Siguiente paso${i >= 0 ? ` (${i + 2} de ${orden.length})` : ''}</small><b>${ctx.titulo(siguiente)}</b></span>
          <span aria-hidden="true">→</span></a>`
        : i === orden.length - 1 && i > 0 ? html`<p class="guia-fin">${ico('escudo')} Es la última sección de la ruta de arranque.</p>` : ''}
      <p class="tenue pequeno">Vuelva a abrir esta guía cuando quiera con el botón <b>?</b><span class="guia-tecla"> o la tecla <kbd>?</kbd></span>.</p>
    </footer>`);

  const yaVista = vistas().has(ruta);
  if (seguir || (automatica && !yaVista)) abrir(seguir);
  else if (raiz.classList.contains('abierta')) cerrar();
  seguir = false;
}
