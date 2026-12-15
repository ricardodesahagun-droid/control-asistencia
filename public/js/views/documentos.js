import { api } from '../api.js';
import { html, montar, $, aviso, fechaLarga } from '../ui.js';

const NOMBRES = { aviso_privacidad: 'Aviso de privacidad', acuerdo_registro: 'Acuerdo sobre el registro de jornada' };

export async function mostrar(raiz, { estado, enrutar, ir }) {
  const d = await api('/documentos');
  const pendientes = d.pendientes;
  montar(raiz, html`
    <section class="pagina estrecha documentos">
      ${pendientes.length ? html`
        <div class="banda-info">
          <p>Antes de registrar su asistencia lea y acepte estos documentos. Su aceptación queda guardada con fecha y hora como constancia de que usted y la empresa acordaron este mecanismo de registro.</p>
        </div>` : html`<p class="nota">Ya aceptó la versión ${d.version} de ambos documentos.</p>`}
      ${['aviso_privacidad', 'acuerdo_registro'].map((doc) => html`
        <article class="documento">
          <h2>${NOMBRES[doc]}</h2>
          <div class="documento-texto" tabindex="0">${d[doc]}</div>
          ${pendientes.includes(doc) ? html`
            <label class="casilla"><input type="checkbox" name="${doc}"> He leído y acepto el ${NOMBRES[doc].toLowerCase()}.</label>`
            : html`<p class="chip verde bloque">Aceptado${(() => { const a = d.aceptados.find((x) => x.documento === doc && x.version === d.version); return a ? ` el ${fechaLarga(a.fecha.slice(0, 10))}` : ''; })()}</p>`}
        </article>`)}
      ${pendientes.length ? html`<button class="btn primario ancho" id="aceptar" disabled>Aceptar y continuar</button>` : ''}
    </section>`);

  const boton = $('#aceptar', raiz);
  if (!boton) return;
  const casillas = [...raiz.querySelectorAll('input[type=checkbox]')];
  raiz.addEventListener('change', () => { boton.disabled = !casillas.every((c) => c.checked); });
  boton.addEventListener('click', async () => {
    boton.disabled = true;
    try {
      const r = await api('/consentimientos', { metodo: 'POST', datos: { documentos: pendientes } });
      estado.documentosPendientes = r.pendientes;
      aviso('Gracias. Ya puede registrar su asistencia.');
      ir(estado.usuario.rol === 'empleado' ? 'checar' : 'tablero');
      enrutar();
    } catch (e) {
      aviso(e.message, 'error');
      boton.disabled = false;
    }
  });
}
