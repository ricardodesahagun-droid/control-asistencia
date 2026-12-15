import { api, urlApi } from '../api.js';
import { html, montar, $, ico, aviso, vacio, descargar } from '../ui.js';

const ACCIONES = {
  login: 'Inicio de sesión', logout: 'Cierre de sesión', login_fallido: 'Intento de acceso fallido', cuenta_bloqueada: 'Cuenta bloqueada',
  checada_entrada: 'Registro de entrada', checada_salida: 'Registro de salida', solicita_correccion: 'Solicitud de corrección',
  aprueba_correccion: 'Corrección aprobada', rechaza_correccion: 'Corrección rechazada', alta_empleado: 'Alta de trabajador',
  edicion_empleado: 'Edición de trabajador', baja_empleado: 'Baja de trabajador', reactivacion_empleado: 'Reactivación de trabajador',
  restablece_password: 'Contraseña restablecida', cambio_password: 'Cambio de contraseña', alta_centro: 'Alta de centro',
  edicion_centro: 'Edición de centro', alta_turno: 'Alta de turno', edicion_turno: 'Edición de turno', alta_incidencia: 'Alta de incidencia',
  cancela_incidencia: 'Incidencia cancelada', acepta_documento: 'Aceptación de documento', configuracion_empresa: 'Cambio de configuración',
  configuracion_inicial: 'Configuración inicial', exporta_reporte: 'Exportación de reporte', verifica_integridad: 'Verificación de integridad',
  crea_respaldo: 'Respaldo creado', descarga_respaldo: 'Respaldo descargado',
};

export async function mostrar(raiz, { estado }) {
  const esAdmin = estado.usuario.rol === 'admin';
  const filtros = { q: '', desde: '', hasta: '', pagina: 1 };

  montar(raiz, html`
    <section class="pagina">
      <div class="rejilla-dos">
        <article class="panel">
          <header><h2>Integridad de los registros</h2></header>
          <p class="nota">Cada registro y cada movimiento lleva un sello encadenado con el anterior. Si alguien altera o borra un dato directamente en la base de datos, la verificación lo detecta.</p>
          <div id="integridad"><button class="btn primario" data-verificar>${ico('escudo')}Verificar ahora</button></div>
        </article>
        ${esAdmin ? html`<article class="panel">
          <header><h2>Respaldos</h2></header>
          <p class="nota">Se crea un respaldo automático cada día. Guarde copias fuera de este equipo.
            Los respaldos <b>no están cifrados</b> y contienen datos personales del personal: guárdelos en un lugar
            protegido (por ejemplo, una carpeta o unidad cifrada) y no los envíe por correo ni mensajería.</p>
          <div id="respaldos"></div>
        </article>` : ''}
      </div>
      <article class="panel">
        <header><h2>Bitácora de movimientos</h2></header>
        <form class="filtros" id="filtros">
          <input type="search" name="q" placeholder="Buscar persona, acción o dato" aria-label="Buscar">
          <label>Desde <input type="date" name="desde"></label>
          <label>Hasta <input type="date" name="hasta"></label>
          <button class="btn secundario">Buscar</button>
        </form>
        <div id="lista"></div>
      </article>
    </section>`);

  async function cargarLista() {
    const d = await api('/bitacora', { consulta: filtros });
    montar($('#lista', raiz), d.filas.length ? html`
      <div class="tabla-cont"><table class="tabla compacta">
        <thead><tr><th>Folio</th><th>Fecha y hora</th><th>Quién</th><th>Acción</th><th>Detalle</th><th>IP</th></tr></thead>
        <tbody>${d.filas.map((b) => html`<tr>
          <td class="num">${b.id}</td><td class="num">${b.local}</td><td>${b.actor}</td>
          <td>${ACCIONES[b.accion] || b.accion}${b.entidad_id ? html`<small>${b.entidad} ${b.entidad_id}</small>` : ''}</td>
          <td class="detalle">${b.detalle ? html`<code>${b.detalle.length > 220 ? `${b.detalle.slice(0, 220)}…` : b.detalle}</code>` : ''}</td>
          <td class="num">${b.ip || ''}</td></tr>`)}</tbody></table></div>
      <div class="paginacion">
        <button class="btn secundario" data-pag="-1" ${d.pagina <= 1 ? 'disabled' : ''}>Anterior</button>
        <span class="tenue">Página ${d.pagina} de ${d.paginas}, ${d.total} movimientos</span>
        <button class="btn secundario" data-pag="1" ${d.pagina >= d.paginas ? 'disabled' : ''}>Siguiente</button>
      </div>` : vacio('Sin movimientos con esos filtros.'));
    $('#lista', raiz).querySelectorAll('[data-pag]').forEach((b) => b.addEventListener('click', () => { filtros.pagina += Number(b.dataset.pag); cargarLista(); }));
  }

  async function cargarRespaldos() {
    if (!esAdmin) return;
    const lista = await api('/respaldos');
    montar($('#respaldos', raiz), html`
      <button class="btn secundario" data-respaldar>${ico('mas')}Crear respaldo ahora</button>
      ${lista.length ? html`<ul class="lista-simple compacta">${lista.slice(0, 8).map((r) => html`
        <li><div><b class="num">${r.archivo.replace('asistencia_', '').replace('.db', '')}</b><small>${(r.bytes / 1024).toFixed(0)} KB</small></div>
          <button class="btn-texto" data-bajar="${r.archivo}">${ico('descarga')}Descargar</button></li>`)}</ul>` : html`<p class="tenue">Aún no hay respaldos.</p>`}`);
    $('[data-respaldar]', raiz).addEventListener('click', async () => {
      try { await api('/respaldos', { metodo: 'POST' }); aviso('Respaldo creado.'); cargarRespaldos(); } catch (e) { aviso(e.message, 'error'); }
    });
    $('#respaldos', raiz).querySelectorAll('[data-bajar]').forEach((b) => b.addEventListener('click', () => descargar(urlApi(`/respaldos/${encodeURIComponent(b.dataset.bajar)}`))));
  }

  $('[data-verificar]', raiz).addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      const r = await api('/integridad');
      const bloque = (titulo, x) => html`<div class="resultado-integridad ${x.ok ? 'ok' : 'mal'}">
        ${ico(x.ok ? 'escudo' : 'alerta')}<div><b>${titulo}: ${x.ok ? 'íntegros' : 'se detectaron alteraciones'}</b>
        <small>${x.total} registros verificados</small>
        ${x.errores.map((er) => html`<small class="rojo-txt">Folio ${er.id}: ${er.motivo}</small>`)}</div></div>`;
      montar($('#integridad', raiz), html`${bloque('Registros de asistencia', r.checadas)}${bloque('Bitácora', r.bitacora)}
        <p class="tenue pequeno">Verificado ${new Date(r.verificado_en).toLocaleString('es-MX')}</p>`);
      cargarLista();
    } catch (ex) { aviso(ex.message, 'error'); e.target.disabled = false; }
  });

  $('#filtros', raiz).addEventListener('submit', (e) => {
    e.preventDefault();
    Object.assign(filtros, Object.fromEntries(new FormData(e.target)), { pagina: 1 });
    cargarLista();
  });

  await Promise.all([cargarLista(), cargarRespaldos()]);
}
