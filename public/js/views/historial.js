import { api } from '../api.js';
import { html, montar, $, horas, fechaCorta, etiquetaInc, etiquetaEstado, celdaHora, hoyISO, vacio, ico } from '../ui.js';
import { dialogoCorreccion, elegirCorreccion, ESTATUS_CORR, TIPO_CORR } from './comun.js';
import { detalleExtra } from './reportes.js';

// Cada entrada y salida de la jornada (puede haber varias: salida a comer y regreso, turno partido)
const checadasDe = (f) => (f.tramos?.length ? f.tramos : [{ entrada: f.entrada, salida: f.salida }]);

export async function mostrar(raiz) {
  let desde = hoyISO(-30);
  let hasta = hoyISO();

  async function cargar() {
    const d = await api('/mis-jornadas', { consulta: { desde, hasta } });
    const total = d.filas.reduce((s, f) => s + (f.minutos || 0), 0);
    const retardos = d.filas.filter((f) => f.incidencias.includes('retardo')).length;
    const dobles = d.filas.reduce((s, f) => s + (f.extra_dobles_min || 0), 0);
    const triples = d.filas.reduce((s, f) => s + (f.extra_triples_min || 0), 0);
    montar(raiz, html`
      <section class="pagina estrecha">
        <form class="filtros" id="filtros">
          <label>Desde <input type="date" name="desde" value="${desde}" max="${hoyISO()}"></label>
          <label>Hasta <input type="date" name="hasta" value="${hasta}" max="${hoyISO()}"></label>
          <button class="btn secundario">Ver</button>
        </form>
        <div class="resumen-mini">
          <div><b class="num">${horas(total)}</b><small>registradas</small></div>
          ${dobles ? html`<div><b class="num">${horas(dobles)}</b><small>extra dobles</small></div>` : ''}
          ${triples ? html`<div><b class="num">${horas(triples)}</b><small>extra triples</small></div>` : ''}
          <div><b class="num">${new Set(d.filas.filter((f) => f.tramos?.length).map((f) => f.fecha)).size}</b><small>días trabajados</small></div>
          <div><b class="num">${retardos}</b><small>retardos</small></div>
        </div>
        <div class="acciones-linea"><button class="btn secundario" data-agregar>${ico('mas')}Avisar de un registro que faltó</button></div>
        ${d.filas.length ? html`<ul class="tarjetas-dia">${d.filas.map((f, i) => html`
          <li class="dia">
            <div class="dia-cab"><b>${fechaCorta(f.fecha)}</b>${f.horario ? html`<small>${f.horario}</small>` : ''}${etiquetaEstado(f.estado)}</div>
            ${checadasDe(f).map((t, k, todos) => html`<div class="dia-horas">
              <div><small>${k ? 'Regreso' : 'Entrada'}</small>${celdaHora(t.entrada)}</div>
              <div><small>${k < todos.length - 1 ? 'Salida a descanso' : 'Salida'}</small>${celdaHora(t.salida)}</div>
              ${k === todos.length - 1 ? html`<div><small>Trabajado</small><b class="num">${horas(f.minutos)}</b>
                ${f.descanso_min ? html`<small class="tenue">${f.descanso_programado ? 'comida según horario' : 'descanso'}: ${horas(f.descanso_min)}</small>` : ''}
                <span class="tenue">${detalleExtra(f)}</span></div>` : html`<div></div>`}
            </div>`)}
            ${f.incidencias.length ? html`<div class="chips">${f.incidencias.map(etiquetaInc)}</div>` : ''}
            ${f.tramos?.length || f.entrada || f.salida ? html`<div class="acciones-linea"><button class="btn-texto" data-corregir="${i}">${ico('editar')}Corregir este día</button></div>` : ''}
          </li>`)}</ul>` : vacio('No hay jornadas en este periodo.')}
        ${d.correcciones.length ? html`
          <h2 class="subtitulo">Mis solicitudes de corrección</h2>
          <ul class="lista-simple">${d.correcciones.map((c) => html`
            <li><div><b>${TIPO_CORR[c.tipo]}</b> ${c.tipo_checada || ''}
              <small>${c.valor_original_local || ''}${c.valor_nuevo_local ? ` → ${c.valor_nuevo_local}` : ''}</small>
              <small class="tenue">${c.motivo}</small>${c.comentario ? html`<small>Respuesta: ${c.comentario}</small>` : ''}</div>
              <span class="chip ${ESTATUS_CORR[c.estatus][1]}">${ESTATUS_CORR[c.estatus][0]}</span></li>`)}</ul>` : ''}
      </section>`);

    $('#filtros', raiz).addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      desde = f.desde.value; hasta = f.hasta.value;
      cargar();
    });
    $('[data-agregar]', raiz).addEventListener('click', async () => { if (await dialogoCorreccion({ fecha: hoyISO() })) cargar(); });
    raiz.querySelectorAll('[data-corregir]').forEach((b) => b.addEventListener('click', async () => {
      if (await elegirCorreccion(d.filas[Number(b.dataset.corregir)])) cargar();
    }));
  }
  await cargar();
}
