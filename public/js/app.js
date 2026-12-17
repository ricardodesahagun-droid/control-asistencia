import { api, fijarCsrf, alSesionExpirada } from './api.js';
import { html, montar, $, ico, aviso, confirmar, ROLES, acciones, plural } from './ui.js';
import { guardarCopiaSesion, leerCopiaSesion, borrarCopiaSesion, enviarPendientes, pendientesDe } from './pendientes.js';
import * as login from './views/login.js';
import * as setup from './views/setup.js';
import * as checar from './views/checar.js';
import * as historial from './views/historial.js';
import * as documentos from './views/documentos.js';
import * as cuenta from './views/cuenta.js';
import * as tablero from './views/tablero.js';
import * as empleados from './views/empleados.js';
import * as centros from './views/centros.js';
import * as turnos from './views/turnos.js';
import * as correcciones from './views/correcciones.js';
import * as incidencias from './views/incidencias.js';
import * as reportes from './views/reportes.js';
import * as bitacora from './views/bitacora.js';
import * as configuracion from './views/configuracion.js';
import { botonGuia, panelGuia, iniciarGuia, mostrarGuia } from './guia.js';

export const estado = { usuario: null, empresa: null, documentosPendientes: [], demo: null, sinConexion: false };

const STAFF = ['admin', 'rrhh', 'supervisor'];
const RUTAS = {
  checar: { vista: checar, titulo: 'Registrar asistencia', icono: 'reloj' },
  historial: { vista: historial, titulo: 'Mi historial', icono: 'historial' },
  tablero: { vista: tablero, titulo: 'Tablero', icono: 'tablero', roles: STAFF },
  empleados: { vista: empleados, titulo: 'Personal', icono: 'personas', roles: STAFF },
  centros: { vista: centros, titulo: () => plural(estado.empresa?.etiqueta_centro || 'Centro'), icono: 'pin', roles: ['admin', 'rrhh'] },
  turnos: { vista: turnos, titulo: 'Turnos', icono: 'calendario', roles: ['admin', 'rrhh'] },
  correcciones: { vista: correcciones, titulo: 'Correcciones', icono: 'editar', roles: STAFF },
  incidencias: { vista: incidencias, titulo: 'Permisos e incidencias', icono: 'alerta', roles: STAFF },
  reportes: { vista: reportes, titulo: 'Reportes', icono: 'reporte', roles: STAFF },
  bitacora: { vista: bitacora, titulo: 'Bitácora y respaldo', icono: 'escudo', roles: ['admin', 'rrhh'] },
  configuracion: { vista: configuracion, titulo: 'Configuración', icono: 'ajustes', roles: ['admin'] },
  documentos: { vista: documentos, titulo: 'Aviso y acuerdo', icono: 'documento' },
  cuenta: { vista: cuenta, titulo: 'Mi cuenta', icono: 'usuario' },
};
const MENU_STAFF = [
  ['Operación', ['tablero', 'checar', 'correcciones', 'incidencias']],
  ['Administración', ['empleados', 'centros', 'turnos']],
  ['Evidencia', ['reportes', 'bitacora']],
  ['Sistema', ['configuracion', 'cuenta']],
];
const MENU_EMPLEADO = ['checar', 'historial', 'cuenta'];

const titulo = (r) => (typeof RUTAS[r].titulo === 'function' ? RUTAS[r].titulo() : RUTAS[r].titulo);
const esStaff = () => STAFF.includes(estado.usuario?.rol);
const permitida = (r) => RUTAS[r] && (!RUTAS[r].roles || RUTAS[r].roles.includes(estado.usuario.rol));
const inicio = () => (esStaff() ? 'tablero' : 'checar');

export function ir(ruta) { location.hash = `#/${ruta}`; }

export async function cargarSesion() {
  const yo = await api('/auth/yo');
  estado.usuario = yo.usuario;
  estado.empresa = yo.empresa;
  estado.documentosPendientes = yo.documentosPendientes;
  estado.demo = yo.demo;
  fijarCsrf(yo.csrf);
  estado.sinConexion = false;
  aplicarMarca();
  guardarCopiaSesion(estado);
  // Registros que se guardaron en este celular sin conexión: se envían en cuanto hay sesión
  if (pendientesDe(estado.usuario.id).length) enviarPendientes(estado.usuario.id).catch(() => {});
}

/**
 * Sin conexión: si este celular ya tenía una sesión, abre directamente la pantalla de checar con la última copia
 * guardada, para que el registro se guarde en el celular y se envíe después (registro alternativo).
 */
function arrancarSinConexion() {
  const copia = leerCopiaSesion();
  if (!copia?.checar || copia.usuario.debe_cambiar_pw || copia.documentosPendientes?.length) return false;
  Object.assign(estado, { usuario: copia.usuario, empresa: copia.empresa, documentosPendientes: [], sinConexion: true });
  aplicarMarca();
  history.replaceState(null, '', '#/checar');
  enrutar();
  return true;
}

// Al volver la conexión después de abrir la app sin ella, se recupera la sesión normal.
window.addEventListener('online', async () => {
  if (!estado.sinConexion) return;
  try { await cargarSesion(); marco?.remove(); marco = null; enrutar(); } catch (e) { if (e.status === 401) mostrarLogin(); }
});

function aplicarMarca() {
  const e = estado.empresa;
  if (!e) return;
  document.documentElement.style.setProperty('--marca', e.color_primario || '#1e3a5f');
  document.title = `Asistencia · ${e.nombre}`;
}

async function arrancar() {
  try {
    const s = await api('/setup/estado');
    if (s.necesitaSetup) return setup.mostrar($('#app'), async () => { await cargarSesion(); enrutar(); });
    estado.empresa = s.empresa;
    estado.demo = s.demo;
    aplicarMarca();
  } catch (e) {
    if (e.status === 0 && arrancarSinConexion()) return;
    return montar($('#app'), html`<div class="pantalla-centro"><p>${e.message}</p></div>`);
  }
  try {
    await cargarSesion();
  } catch (e) {
    if (e.status === 0 && arrancarSinConexion()) return;
    return mostrarLogin();
  }
  enrutar();
}

export function mostrarLogin() {
  estado.usuario = null;
  login.mostrar($('#app'), estado.empresa, estado.demo, async () => { await cargarSesion(); history.replaceState(null, '', '#/'); enrutar(); });
}

alSesionExpirada(() => {
  if (!estado.usuario) return;
  aviso('Su sesión expiró. Ingrese de nuevo.', 'error');
  mostrarLogin();
});

export async function salir() {
  const pend = estado.usuario ? pendientesDe(estado.usuario.id).length : 0;
  if (pend && !(await confirmar('Registros sin enviar',
    `Hay ${pend === 1 ? '1 registro guardado' : `${pend} registros guardados`} sin conexión en este celular. Se enviarán cuando vuelva a ingresar con su cuenta en este mismo celular. ¿Cerrar sesión de todos modos?`,
    'Cerrar sesión', 'peligro'))) return;
  borrarCopiaSesion();
  estado.sinConexion = false;
  try { await api('/auth/logout', { metodo: 'POST' }); } catch { /* */ }
  history.replaceState(null, '', '#/');
  mostrarLogin();
}

let marco = null;

function construirMarco() {
  const u = estado.usuario;
  const e = estado.empresa;
  const enlace = (r) => html`<a href="#/${r}" data-ruta="${r}">${ico(RUTAS[r].icono)}<span>${titulo(r)}</span></a>`;
  montar($('#app'), html`
    <div class="marco ${esStaff() ? 'con-lateral' : 'movil'}">
      ${esStaff() ? html`
        <aside class="lateral" id="lateral">
          <div class="lateral-marca">
            ${e.logo ? html`<img src="${e.logo}" alt="">` : html`<span class="sello">${(e.nombre || '?').slice(0, 1)}</span>`}
            <div><b>${e.nombre}</b><small>Registro de jornada</small></div>
          </div>
          <nav>${MENU_STAFF.map(([grupo, rutas]) => {
            const visibles = rutas.filter(permitida);
            return visibles.length ? html`<div class="grupo-menu"><p>${grupo}</p>${visibles.map(enlace)}</div>` : '';
          })}</nav>
          <div class="lateral-usuario">
            <div><b>${u.nombre}</b><small>${ROLES[u.rol]}</small></div>
            <button class="btn-icono" data-accion="salir" title="Cerrar sesión" aria-label="Cerrar sesión">${ico('salir')}</button>
          </div>
        </aside>
        <div class="velo" data-accion="cerrar-menu"></div>` : ''}
      <div class="principal">
        ${estado.demo ? html`
          <p class="franja-demo" role="note"><b>Demostración</b> con datos ficticios: se reinicia cada día a las ${estado.demo.reinicio} (hora del centro de México). No registre información real.
            <a href="${estado.demo.proyecto}" target="_blank" rel="noopener">Instálelo gratis en su empresa →</a></p>` : ''}
        <header class="barra">
          ${esStaff() ? html`<button class="btn-icono solo-movil" data-accion="abrir-menu" aria-label="Menú">${ico('menu')}</button>` : html`
            <div class="barra-marca">${e.logo ? html`<img src="${e.logo}" alt="">` : html`<span class="sello">${(e.nombre || '?').slice(0, 1)}</span>`}<b>${e.nombre}</b></div>`}
          <h1 id="titulo-vista"></h1>
          ${botonGuia()}
          ${!esStaff() ? html`<button class="btn-icono" data-accion="salir" aria-label="Cerrar sesión" title="Cerrar sesión">${ico('salir')}</button>` : ''}
        </header>
        <main id="vista" tabindex="-1"></main>
      </div>
      ${!esStaff() ? html`<nav class="pestanas">${MENU_EMPLEADO.map(enlace)}</nav>` : ''}
      ${panelGuia()}
    </div>`);
  marco = $('.marco');
  acciones(marco, {
    salir,
    'abrir-menu': () => marco.classList.add('menu-abierto'),
    'cerrar-menu': () => marco.classList.remove('menu-abierto'),
  });
  const centro = (estado.empresa?.etiqueta_centro || 'Centro de trabajo').toLowerCase();
  iniciarGuia(marco, { usuarioId: u.id, rol: u.rol, permitida, titulo, centro, centros: plural(centro) });
}

let limpiezaVista = null;
let navegacion = 0;

export async function enrutar() {
  if (!estado.usuario) return mostrarLogin();
  let ruta = (location.hash.replace(/^#\/?/, '').split('?')[0]) || inicio();
  // Flujo obligatorio: contraseña nueva y aceptación de documentos
  if (estado.sinConexion) ruta = 'checar';
  else if (estado.usuario.debe_cambiar_pw) ruta = 'cuenta';
  else if (estado.documentosPendientes.length && ruta !== 'documentos') ruta = 'documentos';
  if (!permitida(ruta)) ruta = inicio();

  if (!marco || !document.body.contains(marco)) construirMarco();
  marco.classList.remove('menu-abierto');
  marco.querySelectorAll('[data-ruta]').forEach((a) => a.classList.toggle('activo', a.dataset.ruta === ruta));
  $('#titulo-vista').textContent = titulo(ruta);
  // Sin conexión la pantalla de registro debe quedar libre: la guía no se abre sola
  mostrarGuia(ruta, { automatica: !estado.sinConexion });
  if (typeof limpiezaVista === 'function') { try { limpiezaVista(); } catch { /* */ } }
  limpiezaVista = null;
  const turno = ++navegacion;
  // Contenedor nuevo en cada navegación: así no se acumulan los eventos de vistas anteriores
  const viejo = $('#vista');
  const cont = viejo.cloneNode(false);
  viejo.replaceWith(cont);
  cont.className = `vista-${ruta}`;
  montar(cont, html`<div class="cargando" aria-busy="true"></div>`);
  try {
    const limpieza = await RUTAS[ruta].vista.mostrar(cont, { estado, ir, recargarSesion: cargarSesion, enrutar });
    // Si mientras cargaba ya se fue a otra pantalla, esta vista se limpia de inmediato (temporizadores, mapas)
    if (turno !== navegacion) { if (typeof limpieza === 'function') try { limpieza(); } catch { /* */ } return; }
    limpiezaVista = limpieza;
  } catch (e) {
    if (e.codigo === 'CAMBIAR_PASSWORD') { estado.usuario.debe_cambiar_pw = 1; return enrutar(); }
    if (e.status === 401) return;
    montar(cont, html`<div class="error-carga">${ico('alerta')}<p>${e.message}</p><button class="btn secundario" data-recargar>Reintentar</button></div>`);
    cont.querySelector('[data-recargar]').addEventListener('click', enrutar);
  }
}

window.addEventListener('hashchange', enrutar);
arrancar();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
