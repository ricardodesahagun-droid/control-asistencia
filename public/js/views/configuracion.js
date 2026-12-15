import { api } from '../api.js';
import { html, montar, $, aviso, confirmar } from '../ui.js';

export async function mostrar(raiz, { recargarSesion, enrutar }) {
  const e = await api('/empresa');
  montar(raiz, html`
    <section class="pagina estrecha">
      <form id="form-config" class="formulario" novalidate>
        <fieldset class="tarjeta">
          <legend>Empresa</legend>
          <label>Nombre o razón social <input name="nombre" required maxlength="150" value="${e.nombre}"></label>
          <div class="fila-campos">
            <label>RFC <input name="rfc" maxlength="13" value="${e.rfc || ''}"></label>
            <label>Giro <input name="industria" maxlength="40" value="${e.industria}"></label>
          </div>
          <label>Domicilio <input name="domicilio" maxlength="300" value="${e.domicilio || ''}"><small>Aparece en el aviso de privacidad.</small></label>
          <div class="fila-campos">
            <label>Cómo llaman a sus lugares de trabajo <input name="etiqueta_centro" required maxlength="40" value="${e.etiqueta_centro}">
              <small>Por ejemplo Servicio, Sucursal, Obra, Planta.</small></label>
            <label>Color principal <input type="color" name="color_primario" value="${e.color_primario}"></label>
          </div>
          <label>Logotipo <input type="file" id="logo" accept="image/png,image/jpeg,image/webp"><small>PNG, JPG o WEBP de hasta 300 KB.</small></label>
          <div class="logo-actual">${e.logo ? html`<img src="${e.logo}" alt="Logotipo actual"><button type="button" class="btn-texto peligro" id="quitar-logo">Quitar logotipo</button>` : ''}</div>
        </fieldset>

        <fieldset class="tarjeta">
          <legend>Reglas de jornada</legend>
          <div class="fila-campos">
            <label>Zona horaria <input name="zona_horaria" required maxlength="60" value="${e.zona_horaria}"></label>
            <label>Tolerancia de retardo (minutos) <input type="number" name="tolerancia_min" min="0" max="120" required value="${e.tolerancia_min}"></label>
          </div>
          <label>Duración máxima de una jornada antes de marcarla como excedida (horas)
            <input type="number" name="limite_jornada_h" min="1" max="48" step="0.5" required value="${e.limite_jornada_h}">
            <small>Para turnos de 24 horas use 24 o más.</small></label>
        </fieldset>

        <fieldset class="tarjeta">
          <legend>Ubicación al checar</legend>
          <label class="casilla"><input type="checkbox" name="exigir_geocerca" ${e.exigir_geocerca ? 'checked' : ''}>
            Impedir el registro fuera de la zona del centro de trabajo</label>
          <p class="nota">Desactivado: el registro se guarda y queda marcado como fuera de zona (útil en rondines o coberturas). Activado: el trabajador debe estar dentro de la zona.</p>
          <label>Precisión mínima del GPS (metros) <input type="number" name="precision_max_m" min="10" max="5000" required value="${e.precision_max_m}"></label>
        </fieldset>

        <fieldset class="tarjeta">
          <legend>Documentos legales</legend>
          <p class="nota">Revíselos con su asesor legal. Si cambia cualquiera de los dos, todo el personal deberá aceptarlos de nuevo antes de checar. Versión vigente: ${e.version_documentos}.</p>
          <label>Aviso de privacidad <textarea name="aviso_privacidad" rows="10" required maxlength="30000">${e.aviso_privacidad}</textarea></label>
          <label>Acuerdo sobre el mecanismo de registro <textarea name="acuerdo_registro" rows="10" required maxlength="30000">${e.acuerdo_registro}</textarea></label>
        </fieldset>
        <div class="pie-fijo"><button class="btn primario">Guardar configuración</button></div>
      </form>
    </section>`);

  const form = $('#form-config', raiz);
  let logo; // undefined = sin cambios
  $('#logo', raiz).addEventListener('change', (ev) => {
    const archivo = ev.target.files[0];
    if (!archivo) return;
    if (archivo.size > 300 * 1024) { aviso('El logotipo debe pesar máximo 300 KB.', 'error'); ev.target.value = ''; return; }
    const lector = new FileReader();
    lector.onload = () => { logo = lector.result; };
    lector.readAsDataURL(archivo);
  });
  $('#quitar-logo', raiz)?.addEventListener('click', (ev) => { logo = ''; ev.target.parentElement.textContent = 'Se quitará al guardar.'; });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!form.reportValidity()) return;
    const d = Object.fromEntries(new FormData(form));
    d.exigir_geocerca = form.exigir_geocerca.checked;
    if (logo !== undefined) d.logo = logo;
    const docsCambian = d.aviso_privacidad.trim() !== e.aviso_privacidad || d.acuerdo_registro.trim() !== e.acuerdo_registro;
    if (docsCambian && !(await confirmar('Documentos modificados', 'Todo el personal deberá aceptar la nueva versión antes de volver a checar. ¿Continuar?', 'Guardar'))) return;
    try {
      await api('/empresa', { metodo: 'PUT', datos: d });
      aviso('Configuración guardada.');
      await recargarSesion();
      document.querySelector('.marco')?.remove();
      enrutar();
    } catch (ex) { aviso(ex.message, 'error'); }
  });
}
