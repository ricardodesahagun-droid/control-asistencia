import { api } from '../api.js';
import { html, montar, $, ico, aviso, dialogo, vacio, esc } from '../ui.js';
import { crearMapa, marcador, editorUbicacion, quitarMapa } from './mapa.js';

export async function mostrar(raiz, { estado }) {
  const etiqueta = estado.empresa.etiqueta_centro;
  let centros = [];
  let mapa = null;

  async function cargar() {
    centros = await api('/centros');
    if (!raiz.isConnected) return;
    quitarMapa(mapa);
    mapa = null;
    montar(raiz, html`
      <section class="pagina">
        <div class="barra-herramientas">
          <p class="tenue">Cada ${etiqueta.toLowerCase()} tiene una zona circular. Los registros hechos fuera de ella quedan marcados.</p>
          <button class="btn primario" data-nuevo>${ico('mas')}Agregar ${etiqueta.toLowerCase()}</button>
        </div>
        <div class="rejilla-centros">
          <div class="mapa alto" id="mapa-centros"></div>
          <div>${centros.length ? html`<ul class="lista-simple seleccionable">${centros.map((c) => html`
            <li class="${c.activo ? '' : 'inactivo'}">
              <div><b>${c.nombre}</b><small>${c.cliente || ''}${c.cliente && c.direccion ? ', ' : ''}${c.direccion || ''}</small>
                <small class="tenue">Radio ${c.radio_m} m, ${c.empleados} ${c.empleados === 1 ? 'asignado' : 'asignados'}${c.activo ? '' : ', inactivo'}</small></div>
              <button class="btn-texto" data-editar="${c.id}">Editar</button></li>`)}</ul>`
            : vacio(`Agregue su primer ${etiqueta.toLowerCase()} para que el personal pueda checar.`)}</div>
        </div>
      </section>`);
    mapa = crearMapa($('#mapa-centros', raiz));
    if (mapa && centros.length) {
      const g = L.featureGroup().addTo(mapa);
      for (const c of centros.filter((x) => x.activo)) {
        L.circle([c.lat, c.lng], { radius: c.radio_m, color: '#2f5d8a', weight: 1.5, fillOpacity: 0.12 }).addTo(g);
        marcador(c.lat, c.lng, String(c.empleados)).bindPopup(`<b>${esc(c.nombre)}</b><br>${esc(c.cliente || '')}`).addTo(g);
      }
      if (g.getLayers().length) mapa.fitBounds(g.getBounds().pad(0.3), { maxZoom: 15, animate: false });
    }
    $('[data-nuevo]', raiz).addEventListener('click', () => editar());
    raiz.querySelectorAll('[data-editar]').forEach((b) => b.addEventListener('click', () => editar(centros.find((c) => c.id === Number(b.dataset.editar)))));
  }

  async function editar(c = null) {
    let editor = null;
    const promesa = dialogo({
      titulo: c ? `Editar ${c.nombre}` : `Nuevo ${etiqueta.toLowerCase()}`,
      ancho: 'ancho',
      cuerpo: html`
        <div class="fila-campos">
          <label>Nombre <input name="nombre" required maxlength="120" value="${c?.nombre || ''}" placeholder="Oficinas centrales, Sucursal Norte"></label>
          <label>Cliente (opcional) <input name="cliente" maxlength="120" value="${c?.cliente || ''}"></label>
        </div>
        <label>Dirección <input name="direccion" maxlength="250" value="${c?.direccion || ''}"></label>
        <div class="buscador-mapa">
          <input type="search" id="buscar-dir" placeholder="Buscar dirección en el mapa" aria-label="Buscar dirección">
          <button type="button" class="btn secundario" id="btn-buscar">Buscar</button>
          <button type="button" class="btn secundario" id="btn-aqui">${ico('gps')}Estoy aquí</button>
        </div>
        <div class="mapa medio" id="mapa-editor"></div>
        <p class="nota">Toque el mapa para colocar el punto exacto de la entrada.</p>
        <div class="fila-campos">
          <label>Radio permitido (metros) <input type="number" name="radio_m" min="20" max="5000" step="10" value="${c?.radio_m || 150}" required>
            <small>Entre 100 y 200 m funciona bien con el GPS de un celular.</small></label>
          <label>Estatus <select name="activo"><option value="1" ${c?.activo === 0 ? '' : 'selected'}>Activo</option><option value="0" ${c?.activo === 0 ? 'selected' : ''}>Inactivo</option></select></label>
        </div>
        <input type="hidden" name="lat" value="${c?.lat ?? ''}"><input type="hidden" name="lng" value="${c?.lng ?? ''}">`,
      acciones: [
        { texto: 'Cancelar', valor: 'null', clase: 'secundario' },
        {
          texto: 'Guardar', valor: 'ok', clase: 'primario', enviar: true,
          alEnviar: async (d) => {
            const punto = editor.punto();
            if (!punto) { aviso('Marque la ubicación en el mapa.', 'error'); return false; }
            const datos = { ...d, lat: punto[0], lng: punto[1], activo: d.activo === '1' };
            try {
              if (c) await api(`/centros/${c.id}`, { metodo: 'PUT', datos });
              else await api('/centros', { metodo: 'POST', datos });
              aviso('Guardado.');
              return true;
            } catch (e) { aviso(e.message, 'error'); return false; }
          },
        }],
    });

    const dlg = document.querySelector('dialog.dialogo:last-of-type');
    editor = editorUbicacion(dlg, {
      punto: c ? [c.lat, c.lng] : null,
      avisar: (m) => aviso(m, 'error'),
      alEncontrar: (dir) => { const campo = dlg.querySelector('[name=direccion]'); if (!campo.value) campo.value = dir; },
    });

    const r = await promesa;
    editor.destruir();
    if (r) cargar();
  }

  await cargar();
  return () => { quitarMapa(mapa); mapa = null; };
}
