import { api } from '../api.js';
import { html, montar, $ } from '../ui.js';

export function mostrar(raiz, alTerminar) {
  const zona = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Mexico_City';
  montar(raiz, html`
    <div class="acceso">
      <div class="acceso-panel ancho">
        <form id="form-setup" class="formulario" novalidate>
          <h1>Configurar el sistema</h1>
          <p class="nota">Este paso se hace una sola vez. Después podrá cambiar todo en Configuración.</p>
          <fieldset>
            <legend>Código de instalación</legend>
            <label>Código <input name="codigo" required maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX">
              <small>Aparece en el registro del servidor, junto a la dirección del sistema. En Hostinger: Administrador de Docker → Proyectos → tres puntos (⋮) de su proyecto → Ver registros. Con terminal: <code>docker compose logs app</code>. Así solo quien instaló el sistema puede crear la cuenta de administrador.</small></label>
          </fieldset>
          <fieldset>
            <legend>Empresa</legend>
            <label>Nombre o razón social <input name="empresa" required maxlength="150"></label>
            <div class="fila-campos">
              <label>Giro
                <select name="industria">
                  <option value="servicios" selected>Servicios / oficinas</option>
                  <option value="logistica">Transporte y logística</option>
                  <option value="comercio">Comercio</option>
                  <option value="manufactura">Manufactura</option>
                  <option value="seguridad">Seguridad privada</option>
                  <option value="construccion">Construcción</option>
                  <option value="salud">Salud</option>
                  <option value="general">Otro</option>
                </select>
              </label>
              <label>Zona horaria <input name="zona_horaria" value="${zona}" required maxlength="60"></label>
            </div>
          </fieldset>
          <fieldset>
            <legend>Cuenta del administrador</legend>
            <div class="fila-campos">
              <label>Número de empleado <input name="numero" required maxlength="30" autocomplete="username" value="admin"></label>
              <label>Nombre completo <input name="nombre" required maxlength="120"></label>
            </div>
            <label>Contraseña <input name="password" type="password" required minlength="8" autocomplete="new-password">
              <small>Al menos 8 caracteres, con letras y números.</small></label>
            <label>Repita la contraseña <input name="password2" type="password" required autocomplete="new-password"></label>
          </fieldset>
          <p class="error-form" role="alert" hidden></p>
          <button class="btn primario ancho" type="submit">Crear y entrar</button>
        </form>
      </div>
    </div>`);
  const form = $('#form-setup', raiz);
  const err = $('.error-form', form);
  form.codigo.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    const d = Object.fromEntries(new FormData(form));
    if (d.password !== d.password2) { err.textContent = 'Las contraseñas no coinciden.'; err.hidden = false; return; }
    if (!form.reportValidity()) return;
    try {
      await api('/setup', { metodo: 'POST', datos: d });
      await alTerminar();
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    }
  });
}
