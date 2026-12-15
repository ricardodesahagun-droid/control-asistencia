import { api } from '../api.js';
import { html, montar, $ } from '../ui.js';

export function mostrar(raiz, empresa, alEntrar) {
  montar(raiz, html`
    <div class="acceso">
      <div class="acceso-panel">
        <div class="acceso-marca">
          ${empresa?.logo ? html`<img src="${empresa.logo}" alt="">` : html`<span class="sello grande">${(empresa?.nombre || 'A').slice(0, 1)}</span>`}
          <div><b>${empresa?.nombre || 'Control de asistencia'}</b><small>Registro electrónico de jornada</small></div>
        </div>
        <form id="form-login" class="formulario" novalidate>
          <h1>Ingresar</h1>
          <label>Número de empleado
            <input name="numero" autocomplete="username" autocapitalize="off" spellcheck="false" required maxlength="30" inputmode="text">
          </label>
          <label>Contraseña
            <input name="password" type="password" autocomplete="current-password" required maxlength="128">
          </label>
          <p class="error-form" role="alert" hidden></p>
          <button class="btn primario ancho" type="submit">Ingresar</button>
          <p class="nota">¿Olvidó su contraseña? Pida a Recursos Humanos que la restablezca.</p>
        </form>
      </div>
    </div>`);
  const form = $('#form-login', raiz);
  const err = $('.error-form', form);
  form.numero.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    if (!form.numero.value.trim() || !form.password.value) {
      err.textContent = 'Escriba su número de empleado y su contraseña.';
      err.hidden = false;
      return;
    }
    const boton = form.querySelector('button');
    boton.disabled = true;
    boton.textContent = 'Verificando…';
    try {
      await api('/auth/login', { metodo: 'POST', datos: { numero: form.numero.value.trim(), password: form.password.value } });
      await alEntrar();
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      form.password.value = '';
      form.password.focus();
    } finally {
      boton.disabled = false;
      boton.textContent = 'Ingresar';
    }
  });
}
