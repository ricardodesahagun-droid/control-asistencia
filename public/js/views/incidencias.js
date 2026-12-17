import { api } from '../api.js';
import { html, montar, $, ico, aviso, dialogo, vacio, fechaLarga, hoyISO, TIPOS_JUSTIFICACION as TIPOS } from '../ui.js';

export async function mostrar(raiz, { estado }) {
  const puedeCancelar = ['admin', 'rrhh'].includes(estado.usuario.rol);
  let desde = hoyISO(-60);
  let hasta = hoyISO(60);

  async function cargar() {
    const lista = await api('/incidencias', { consulta: { desde, hasta } });
    montar(raiz, html`
      <section class="pagina estrecha">
        <div class="barra-herramientas">
          <form class="filtros" id="filtros">
            <label>Desde <input type="date" name="desde" value="${desde}"></label>
            <label>Hasta <input type="date" name="hasta" value="${hasta}"></label>
            <button class="btn secundario">Ver</button>
          </form>
          <button class="btn primario" data-nueva>${ico('mas')}Registrar permiso o incidencia</button>
        </div>
        <p class="nota">Los días cubiertos aquí no cuentan como falta en los reportes; aparecen como justificados.
          Use "Comisión de trabajo" cuando la persona trabajó fuera (visita a cliente, capacitación) y "Falla técnica" cuando el sistema, el celular o la luz impidieron registrar.</p>
        ${lista.length ? html`<div class="tabla-cont"><table class="tabla">
          <thead><tr><th>Trabajador</th><th>Tipo</th><th>Periodo</th><th>Motivo</th><th>Registró</th><th></th></tr></thead>
          <tbody>${lista.map((i) => html`<tr class="${i.cancelada ? 'inactivo' : ''}">
            <td><b>${i.empleado_nombre}</b><small>${i.empleado_numero}</small></td>
            <td>${TIPOS[i.tipo]}${i.cancelada ? html` <span class="chip gris">cancelada</span>` : ''}</td>
            <td>${fechaLarga(i.fecha_inicio)}${i.fecha_fin !== i.fecha_inicio ? html`<small>al ${fechaLarga(i.fecha_fin)}</small>` : ''}</td>
            <td>${i.motivo}</td><td>${i.creado_por_nombre}</td>
            <td>${puedeCancelar && !i.cancelada ? html`<button class="btn-texto peligro" data-cancelar="${i.id}">Cancelar</button>` : ''}</td>
          </tr>`)}</tbody></table></div>` : vacio('No hay permisos ni incidencias en este periodo.')}
      </section>`);
    $('#filtros', raiz).addEventListener('submit', (e) => { e.preventDefault(); desde = e.target.desde.value; hasta = e.target.hasta.value; cargar(); });
    $('[data-nueva]', raiz).addEventListener('click', nueva);
    raiz.querySelectorAll('[data-cancelar]').forEach((b) => b.addEventListener('click', () => cancelar(Number(b.dataset.cancelar))));
  }

  async function nueva() {
    const empleados = (await api('/empleados')).filter((e) => e.activo);
    const r = await dialogo({
      titulo: 'Registrar permiso o incidencia',
      cuerpo: html`
        <label>Trabajador <select name="empleado_id" required><option value="">Seleccione…</option>
          ${empleados.map((e) => html`<option value="${e.id}">${e.nombre} (${e.numero})</option>`)}</select></label>
        <label>Tipo <select name="tipo" required>${Object.entries(TIPOS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label>
        <div class="fila-campos">
          <label>Desde <input type="date" name="fecha_inicio" required value="${hoyISO()}"></label>
          <label>Hasta <input type="date" name="fecha_fin" required value="${hoyISO()}"></label>
        </div>
        <label>Motivo o referencia <textarea name="motivo" required maxlength="500" rows="2" placeholder="Folio de incapacidad IMSS, autorización del jefe, etc."></textarea></label>`,
      acciones: [{ texto: 'Cancelar', valor: 'null', clase: 'secundario' }, {
        texto: 'Registrar', valor: 'ok', clase: 'primario', enviar: true,
        alEnviar: async (d) => {
          try { await api('/incidencias', { metodo: 'POST', datos: d }); aviso('Registrado.'); return true; } catch (e) { aviso(e.message, 'error'); return false; }
        },
      }],
    });
    if (r) cargar();
  }

  async function cancelar(id) {
    const r = await dialogo({
      titulo: 'Cancelar incidencia',
      cuerpo: html`<p>La incidencia no se borra: queda marcada como cancelada en la bitácora.</p>
        <label>Motivo <textarea name="motivo" required maxlength="300" rows="2"></textarea></label>`,
      acciones: [{ texto: 'Volver', valor: 'null', clase: 'secundario' }, { texto: 'Cancelar incidencia', valor: 'ok', clase: 'peligro', enviar: true }],
    });
    if (!r) return;
    try { await api(`/incidencias/${id}/cancelar`, { metodo: 'POST', datos: r.datos }); aviso('Incidencia cancelada.'); cargar(); } catch (e) { aviso(e.message, 'error'); }
  }

  await cargar();
}
