import { api } from '../api.js';
import { html, montar, $, ico, aviso, dialogo, vacio } from '../ui.js';
import { ESTATUS_CORR, TIPO_CORR, dialogoCorreccion } from './comun.js';

export async function mostrar(raiz, { estado }) {
  let estatus = 'pendiente';
  let empleados = null;

  async function cargar() {
    const lista = await api('/correcciones', { consulta: { estatus } });
    montar(raiz, html`
      <section class="pagina estrecha">
        <div class="barra-herramientas">
          <div class="pestanas-seg" role="tablist">${Object.entries(ESTATUS_CORR).map(([k, [t]]) => html`
            <button role="tab" aria-selected="${k === estatus}" class="${k === estatus ? 'activo' : ''}" data-estatus="${k}">${t}s</button>`)}</div>
          <button class="btn secundario" data-nueva>${ico('mas')}Registro omitido de un trabajador</button>
        </div>
        <p class="nota">Ninguna corrección borra el registro original: el reporte para la autoridad muestra ambos valores, quién lo pidió y quién lo autorizó.</p>
        ${lista.length ? html`<ul class="lista-correcciones">${lista.map((c) => html`
          <li class="correccion">
            <div class="correccion-cab">
              <div><b>${c.empleado_nombre}</b><small>No. ${c.empleado_numero}${c.centro_nombre ? `, ${c.centro_nombre}` : ''}</small></div>
              <span class="chip ${ESTATUS_CORR[c.estatus][1]}">${ESTATUS_CORR[c.estatus][0]}</span>
            </div>
            <div class="cambio">
              <span class="tenue">${TIPO_CORR[c.tipo]} de ${c.tipo_checada || 'registro'}</span>
              ${c.tipo === 'agregar' ? html`<b class="num">${c.valor_nuevo_local}</b>`
                : c.tipo === 'anular' ? html`<s class="num">${c.valor_original_local}</s>`
                : html`<s class="num">${c.valor_original_local}</s><span aria-label="cambia a">a</span><b class="num">${c.valor_nuevo_local}</b>`}
            </div>
            <p class="motivo">${c.motivo}</p>
            <p class="tenue pequeno">Solicitó ${c.solicitado_por_nombre} el ${c.solicitado_local}${c.resuelto_por_nombre ? `. Resolvió ${c.resuelto_por_nombre} el ${c.resuelto_local}` : ''}${c.comentario ? `: ${c.comentario}` : ''}</p>
            ${c.estatus === 'pendiente' && c.empleado_id !== estado.usuario.id && c.solicitado_por !== estado.usuario.id ? html`
              <div class="acciones-linea">
                <button class="btn secundario" data-resolver="${c.id}" data-aprobar="0">Rechazar</button>
                <button class="btn primario" data-resolver="${c.id}" data-aprobar="1">Aprobar</button>
              </div>` : ''}
            ${c.estatus === 'pendiente' && (c.empleado_id === estado.usuario.id || c.solicitado_por === estado.usuario.id) ? html`<p class="tenue pequeno">Otra persona autorizada debe resolver esta solicitud.</p>` : ''}
          </li>`)}</ul>` : vacio(estatus === 'pendiente' ? 'No hay correcciones por revisar.' : 'No hay solicitudes en esta lista.')}
      </section>`);

    raiz.querySelectorAll('[data-estatus]').forEach((b) => b.addEventListener('click', () => { estatus = b.dataset.estatus; cargar(); }));
    raiz.querySelectorAll('[data-resolver]').forEach((b) => b.addEventListener('click', () => resolver(Number(b.dataset.resolver), b.dataset.aprobar === '1')));
    $('[data-nueva]', raiz).addEventListener('click', nuevaParaTrabajador);
  }

  async function resolver(id, aprobar) {
    const r = await dialogo({
      titulo: aprobar ? 'Aprobar corrección' : 'Rechazar corrección',
      cuerpo: html`<label>Comentario ${aprobar ? '(opcional)' : ''}<textarea name="comentario" rows="3" maxlength="500" ${aprobar ? '' : 'required'}
        placeholder="${aprobar ? 'Por ejemplo: confirmado con el supervisor de turno.' : 'Explique al trabajador por qué se rechaza.'}"></textarea></label>`,
      acciones: [{ texto: 'Cancelar', valor: 'null', clase: 'secundario' }, { texto: aprobar ? 'Aprobar' : 'Rechazar', valor: 'ok', clase: aprobar ? 'primario' : 'peligro', enviar: true }],
    });
    if (!r) return;
    try {
      await api(`/correcciones/${id}/resolver`, { metodo: 'POST', datos: { aprobar, comentario: r.datos.comentario } });
      aviso(aprobar ? 'Corrección aprobada.' : 'Corrección rechazada.');
      cargar();
    } catch (e) { aviso(e.message, 'error'); }
  }

  async function nuevaParaTrabajador() {
    empleados = empleados || (await api('/empleados')).filter((e) => e.activo);
    const r = await dialogo({
      titulo: 'Elegir trabajador',
      cuerpo: html`<label>Trabajador <select name="empleado" required><option value="">Seleccione…</option>
        ${empleados.map((e) => html`<option value="${e.id}">${e.nombre} (${e.numero})</option>`)}</select></label>`,
      acciones: [{ texto: 'Cancelar', valor: 'null', clase: 'secundario' }, { texto: 'Continuar', valor: 'ok', clase: 'primario', enviar: true }],
    });
    if (!r) return;
    if (await dialogoCorreccion({ empleadoId: Number(r.datos.empleado), staff: true })) { estatus = 'pendiente'; cargar(); }
  }

  await cargar();
}
