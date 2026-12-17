import { api, urlApi } from '../api.js';
import { html, montar, $, ico, aviso, vacio, descargar, fechaLarga } from '../ui.js';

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
  envia_respaldo: 'Respaldo enviado fuera del servidor', falla_envio_respaldo: 'Falló el envío del respaldo',
};

const ENTIDADES = {
  centro: 'Centro', checada: 'Registro', consentimiento: 'Documento', correccion: 'Corrección', empleado: 'Trabajador',
  empresa: 'Empresa', incidencia: 'Incidencia', llave: 'Llave de acceso', reporte: 'Reporte', turno: 'Turno',
};

/** "2026-12-17 15:02:24" → "17 dic 2026, 15:02:24" */
const fechaHora = (local) => { const [f, h] = String(local).split(' '); return `${fechaLarga(f)}, ${h}`; };

/** Detalle guardado como JSON → "archivo: x; bytes: 123". El JSON original queda en el título para quien lo necesite. */
function detalleLegible(json) {
  let d;
  try { d = JSON.parse(json); } catch { return json; }
  const valor = (v) => (v && typeof v === 'object'
    ? (Array.isArray(v) ? v.map(valor).join(', ') : Object.entries(v).map(([k, x]) => `${k.replaceAll('_', ' ')} ${valor(x)}`).join(', '))
    : v === true ? 'sí' : v === false ? 'no' : String(v ?? '—'));
  if (!d || typeof d !== 'object') return valor(d);
  return Object.entries(d).map(([k, v]) => `${k.replaceAll('_', ' ')}: ${valor(v)}`).join('; ');
}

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
          <p class="nota">Se crea un respaldo automático cada día en este servidor. Los que descarga aquí
            <b>no están cifrados</b> y contienen datos personales del personal: guárdelos en un lugar protegido
            y no los envíe por correo ni mensajería.</p>
          <div id="remoto"></div>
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
          <td class="num">${b.id}</td><td class="num">${fechaHora(b.local)}</td><td>${b.actor}</td>
          <td>${ACCIONES[b.accion] || b.accion}${b.entidad_id ? html`<small>${ENTIDADES[b.entidad] || b.entidad} #${b.entidad_id}</small>` : ''}</td>
          <td class="detalle">${b.detalle ? (({ t }) => html`<small title="${b.detalle}">${t.length > 220 ? `${t.slice(0, 220)}…` : t}</small>`)({ t: detalleLegible(b.detalle) }) : ''}</td>
          <td class="num">${b.ip || ''}</td></tr>`)}</tbody></table></div>
      <div class="paginacion">
        <button class="btn secundario" data-pag="-1" ${d.pagina <= 1 ? 'disabled' : ''}>Anterior</button>
        <span class="tenue">Página ${d.pagina} de ${d.paginas}, ${d.total} movimientos</span>
        <button class="btn secundario" data-pag="1" ${d.pagina >= d.paginas ? 'disabled' : ''}>Siguiente</button>
      </div>` : vacio('Sin movimientos con esos filtros.'));
    $('#lista', raiz).querySelectorAll('[data-pag]').forEach((b) => b.addEventListener('click', () => { filtros.pagina += Number(b.dataset.pag); cargarLista(); }));
  }

  async function cargarRemoto() {
    const r = await api('/respaldos/remoto');
    const fecha = (iso) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
    const guia = html`<a href="https://github.com/ricardodesahagun-droid/control-asistencia/blob/main/docs/INSTALACION.md#respaldo-fuera-del-servidor" target="_blank" rel="noopener">Cómo configurarla</a>`;
    montar($('#remoto', raiz), r.configurado ? html`
      <div class="resultado-integridad ${r.error ? 'mal' : 'ok'}">${ico(r.error ? 'alerta' : 'escudo')}<div>
        <b>${r.error ? 'Falló el último envío fuera del servidor' : 'Copia cifrada fuera del servidor: activa'}</b>
        ${r.error ? html`<small>${r.error}</small>` : ''}
        <small>${r.ultimo_ok ? `Última copia enviada: ${fecha(r.ultimo_ok)}, ${(r.ultimo_bytes / 1024).toFixed(0)} KB` : 'Aún no se ha enviado ninguna copia: se enviará con el próximo respaldo.'}</small>
        <small>Destino: ${r.destino} (se conservan las ${r.conservar} más recientes)</small></div></div>` : html`
      <div class="banda-info rechazo"><p>${ico('alerta')} <b>Los respaldos solo están en este servidor.</b>
        Si el servidor se daña o se cancela, se pierden todos los registros. Configure la copia cifrada fuera del servidor. ${guia}</p>
        ${r.error_configuracion ? html`<p><b>Configuración incompleta:</b> ${r.error_configuracion}</p>` : ''}</div>`);
  }

  async function cargarRespaldos() {
    if (!esAdmin) return;
    cargarRemoto().catch(() => {});
    const lista = await api('/respaldos');
    montar($('#respaldos', raiz), html`
      <button class="btn secundario" data-respaldar>${ico('mas')}Crear respaldo ahora</button>
      ${lista.length ? html`<ul class="lista-simple compacta">${lista.slice(0, 8).map((r) => html`
        <li><div><b class="num">${r.fecha ? `${fechaLarga(r.fecha)}, ${r.hora}` : r.archivo}</b><small>${r.antes_de_actualizar ? 'Antes de actualizar, ' : ''}${(r.bytes / 1024).toFixed(0)} KB</small></div>
          <button class="btn-texto" data-bajar="${r.archivo}">${ico('descarga')}Descargar</button></li>`)}</ul>` : html`<p class="tenue">Aún no hay respaldos.</p>`}`);
    $('[data-respaldar]', raiz).addEventListener('click', async () => {
      const boton = $('[data-respaldar]', raiz);
      boton.disabled = true;
      try {
        const r = await api('/respaldos', { metodo: 'POST' });
        if (r.remoto && !r.remoto.enviado) aviso(`Respaldo creado en el servidor, pero no se pudo enviar fuera: ${r.remoto.error}`, 'error');
        else aviso(r.remoto ? 'Respaldo creado y enviado fuera del servidor.' : 'Respaldo creado.');
        cargarRespaldos();
      } catch (e) { aviso(e.message, 'error'); boton.disabled = false; }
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
