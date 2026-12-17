import { api } from '../api.js';
import { html, dialogo, aviso, fechaCorta } from '../ui.js';

/**
 * Diálogo para solicitar una corrección.
 * checada: { id, tipo, fecha, hora } para modificar/anular; si no hay checada se agrega un registro omitido.
 */
export async function dialogoCorreccion({ empleadoId = null, checada = null, tipoChecada = 'entrada', fecha = '', staff = false }) {
  const modo = checada ? 'modificar' : 'agregar';
  const r = await dialogo({
    titulo: checada ? `Corregir ${checada.tipo} del ${fechaCorta(checada.fecha)}` : 'Agregar registro omitido',
    cuerpo: html`
      ${checada ? html`
        <p class="nota">Hora registrada: <b>${checada.hora}</b>. El registro original se conserva siempre; la corrección queda en la bitácora con su motivo.</p>
        <fieldset class="opciones">
          <label class="opcion"><input type="radio" name="tipo" value="modificar" checked> Cambiar la hora</label>
          <label class="opcion"><input type="radio" name="tipo" value="anular"> Anular (registro duplicado o por error)</label>
        </fieldset>` : html`
        <input type="hidden" name="tipo" value="agregar">
        <p class="nota">Use esto cuando no se pudo registrar la entrada o la salida (sin señal, batería, falla).</p>
        <label>Registro faltante
          <select name="tipo_checada"><option value="entrada" ${tipoChecada === 'entrada' ? 'selected' : ''}>Entrada</option>
          <option value="salida" ${tipoChecada === 'salida' ? 'selected' : ''}>Salida</option></select></label>`}
      <div class="fila-campos" data-hora>
        <label>Fecha <input type="date" name="fecha" value="${checada?.fecha || fecha}" required></label>
        <label>Hora real <input type="time" name="hora" value="${checada?.hora || ''}" required></label>
      </div>
      <label>Motivo <textarea name="motivo" required minlength="10" maxlength="500" rows="3"
        placeholder="Explique qué pasó, por ejemplo: no tenía señal, registré al llegar a la oficina."></textarea></label>
      ${staff ? html`<p class="nota">La solicitud quedará pendiente hasta que otra persona autorizada la apruebe.</p>` : ''}`,
    acciones: [
      { texto: 'Cancelar', valor: 'null', clase: 'secundario' },
      {
        texto: 'Enviar solicitud', valor: 'ok', clase: 'primario', enviar: true,
        alEnviar: async (d) => {
          const datos = { tipo: d.tipo || modo, motivo: d.motivo, empleado_id: empleadoId, checada_id: checada?.id, tipo_checada: d.tipo_checada };
          if (datos.tipo !== 'anular') { datos.fecha = d.fecha; datos.hora = d.hora; }
          try {
            await api('/correcciones', { metodo: 'POST', datos });
            aviso('Solicitud enviada. Le avisaremos cuando se resuelva.');
            return true;
          } catch (e) { aviso(e.message, 'error'); return false; }
        },
      },
    ],
  });
  return Boolean(r);
}

/**
 * Un solo "Corregir" por día: pregunta qué registro de la jornada corregir (o cuál falta) y abre el diálogo de corrección.
 * fila: jornada con entrada/salida o tramos. Devuelve true si se envió una solicitud.
 */
export async function elegirCorreccion(fila, { empleadoId = null, titulo, staff = false } = {}) {
  // Cada entrada y salida de la jornada (puede haber varias: salida a comer y regreso)
  const checadas = (fila.tramos?.length ? fila.tramos : [{ entrada: fila.entrada, salida: fila.salida }])
    .flatMap((t) => [t.entrada && { ...t.entrada, cual: 'entrada' }, t.salida && { ...t.salida, cual: 'salida' }]).filter(Boolean);
  const ops = [
    ...checadas.map((c) => ({ v: `c${c.id}`, t: `Corregir la ${c.cual} de las ${c.hora}`, c })),
    !fila.entrada && { v: 'agregar-entrada', t: 'Agregar la entrada que faltó' },
    { v: 'agregar-salida', t: fila.salida ? 'Agregar una salida que faltó (por ejemplo, la de comida)' : 'Agregar la salida que faltó' },
    fila.entrada && { v: 'agregar-entrada', t: 'Agregar una entrada que faltó (por ejemplo, el regreso de comida)' },
  ].filter(Boolean);
  const r = await dialogo({
    titulo: titulo || `Corregir el ${fechaCorta(fila.fecha)}`,
    cuerpo: html`<fieldset class="opciones">${ops.map((o, i) => html`
      <label class="opcion"><input type="radio" name="op" value="${o.v}" ${i === 0 ? 'checked' : ''}> ${o.t}</label>`)}</fieldset>`,
    acciones: [{ texto: 'Cancelar', valor: 'null', clase: 'secundario' }, { texto: 'Continuar', valor: 'ok', clase: 'primario', enviar: true }],
  });
  if (!r) return false;
  const op = r.datos.op;
  if (op.startsWith('agregar-')) {
    const cual = op.slice(8);
    return dialogoCorreccion({ empleadoId, fecha: cual === 'salida' && fila.entrada ? fila.entrada.fecha : fila.fecha, tipoChecada: cual, staff });
  }
  const { c } = ops.find((o) => o.v === op);
  return dialogoCorreccion({ empleadoId, checada: { id: c.id, tipo: c.cual, fecha: c.fecha, hora: c.hora }, staff });
}

// Oculta los campos de hora cuando se elige "anular"
document.addEventListener('change', (e) => {
  if (e.target.name === 'tipo' && e.target.type === 'radio') {
    const f = e.target.form;
    const filas = f?.querySelector('[data-hora]');
    if (!filas) return;
    const anular = e.target.value === 'anular';
    filas.hidden = anular;
    filas.querySelectorAll('input').forEach((i) => { i.required = !anular; });
  }
});

export const ESTATUS_CORR = { pendiente: ['Pendiente', 'ambar'], aprobada: ['Aprobada', 'verde'], rechazada: ['Rechazada', 'rojo'] };
export const TIPO_CORR = { modificar: 'Cambio de hora', agregar: 'Registro omitido', anular: 'Anulación' };
