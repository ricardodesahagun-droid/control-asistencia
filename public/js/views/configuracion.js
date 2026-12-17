import { api } from '../api.js';
import { html, montar, $, aviso, confirmar } from '../ui.js';

const MODALIDADES = [['presencial', 'Presencial'], ['ruta', 'En ruta'], ['remoto', 'Home office']];

export async function mostrar(raiz, { recargarSesion, enrutar }) {
  const e = await api('/empresa');
  const lista = (txt) => String(txt || '').split(',');
  const casillas = (nombre, activas) => html`<div class="casillas-modalidad">${MODALIDADES.map(([v, t]) => html`
    <label class="casilla"><input type="checkbox" name="${nombre}" value="${v}" ${lista(activas).includes(v) ? 'checked' : ''}> ${t}</label>`)}</div>`;
  montar(raiz, html`
    <section class="pagina estrecha">
      <form id="form-config" class="formulario" novalidate>
        <fieldset class="tarjeta">
          <legend>Empresa</legend>
          <label>Nombre o razón social <input name="nombre" required maxlength="150" value="${e.nombre}"></label>
          <div class="fila-campos">
            <label>RFC <input name="rfc" maxlength="13" value="${e.rfc || ''}" autocapitalize="characters"></label>
            <label>Registro patronal (IMSS) <input name="registro_patronal" maxlength="20" value="${e.registro_patronal || ''}" autocapitalize="characters"></label>
          </div>
          <p class="nota">Las disposiciones de la STPS piden que cada registro identifique al patrón con su nombre o razón social y su RFC o registro patronal: capture al menos uno. Aparecen en los reportes.</p>
          <label>Giro <input name="industria" maxlength="40" value="${e.industria}"></label>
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
          <p class="nota">Si la zona no es obligatoria, también se puede registrar cuando el GPS no responde (por ejemplo, desde una computadora de escritorio); el registro queda marcado como "sin ubicación".</p>
        </fieldset>

        <fieldset class="tarjeta">
          <legend>Registro sin conexión</legend>
          <label class="casilla"><input type="checkbox" name="permitir_contingencia" ${e.permitir_contingencia ? 'checked' : ''}>
            Si el celular no tiene señal, guardar el registro en el celular y enviarlo al recuperar la conexión</label>
          <p class="nota">Es el registro alternativo que piden las disposiciones de la STPS para fallas de conexión. El registro conserva la hora en que se hizo
            (la del celular, ajustada con su diferencia contra el servidor), la hora sin ajustar del celular y la hora en que llegó, y aparece marcado como
            "sin conexión" en los reportes para que RR. HH. lo revise. Sin conexión no se puede confirmar con la llave del celular ni impedir el registro fuera de la zona permitida: si el registro
            se hizo fuera de la zona o sin ubicación, también queda marcado así. Si necesita que cada registro se confirme con la llave, desactive esta opción. Debe enviarse en máximo 7 días;
            si no, se documenta con una corrección.</p>
        </fieldset>

        <fieldset class="tarjeta">
          <legend>Verificación de identidad al checar</legend>
          <p class="nota">Opcional. Sirve para confirmar que quien registra es el trabajador y no otra persona con su contraseña. Elija para qué modalidades se pide.</p>
          <p><b>Llave de acceso del celular</b></p>
          ${casillas('llave_modalidades', e.llave_modalidades)}
          <p class="nota">Cada registro se confirma con la huella, el rostro o el PIN del celular del trabajador. Esa información nunca sale del celular: el sistema solo recibe una firma. Cada trabajador registra su celular una vez, desde Mi cuenta o desde la pantalla de checar; si cambia de celular, RR. HH. quita la llave anterior en Personal.</p>
          <p><b>Fotografía al registrar</b></p>
          ${casillas('selfie_modalidades', e.selfie_modalidades)}
          <p class="nota">Se toma en vivo con la cámara frontal; no se puede elegir una foto guardada. Solo la ven Administración y RR. HH., cada consulta queda en la bitácora y no se procesa con reconocimiento facial. Si la activa, agregue la fotografía a su aviso de privacidad (abajo) y revíselo con su asesor legal.</p>
          <label>Borrar las fotografías después de (días) <input type="number" name="selfie_dias" min="1" max="365" required value="${e.selfie_dias}">
            <small>Del registro queda siempre su huella digital (SHA-256), que permite comprobar que una foto conservada no se alteró.</small></label>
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
    d.permitir_contingencia = form.permitir_contingencia.checked;
    d.llave_modalidades = [...form.querySelectorAll('[name=llave_modalidades]:checked')].map((x) => x.value);
    d.selfie_modalidades = [...form.querySelectorAll('[name=selfie_modalidades]:checked')].map((x) => x.value);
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
