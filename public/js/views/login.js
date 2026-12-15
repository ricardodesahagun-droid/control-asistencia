import { api } from '../api.js';
import { html, montar, $ } from '../ui.js';

export function mostrar(raiz, empresa, demo, alEntrar) {
  const formulario = html`
    <form id="form-login" class="formulario" novalidate>
      ${demo ? '' : html`<h1>Ingresar</h1>`}
      <label>Número de empleado
        <input name="numero" autocomplete="username" autocapitalize="off" spellcheck="false" required maxlength="30" inputmode="text">
      </label>
      <label>Contraseña
        <input name="password" type="password" autocomplete="current-password" required maxlength="128">
      </label>
      <p class="error-form" role="alert" hidden></p>
      <button class="btn primario ancho" type="submit">Ingresar</button>
      <p class="nota">${demo ? html`Todas las cuentas de la demostración usan la contraseña <b>${demo.password}</b>.`
        : '¿Olvidó su contraseña? Pida a Recursos Humanos que la restablezca.'}</p>
    </form>`;
  montar(raiz, html`
    <div class="acceso">
      <div class="acceso-panel ${demo ? 'ancho' : ''}">
        <div class="acceso-marca">
          ${empresa?.logo ? html`<img src="${empresa.logo}" alt="">` : html`<span class="sello grande">${(empresa?.nombre || 'A').slice(0, 1)}</span>`}
          <div><b>${empresa?.nombre || 'Control de asistencia'}</b><small>Registro electrónico de jornada</small></div>
        </div>
        ${demo ? html`
          <div class="formulario demo-acceso">
            <h1>Pruebe el sistema</h1>
            <p class="nota">Empresa ficticia con oficina, almacén, choferes en ruta y personal en home office. Elija con quién entrar:</p>
            <div class="demo-cuentas">
              ${demo.usuarios.map((u) => html`
                <button type="button" class="demo-cuenta" data-numero="${u.numero}">
                  <b>${u.titulo}</b><small>${u.detalle}</small>
                </button>`)}
            </div>
            <p class="error-form" id="error-demo" role="alert" hidden></p>
            <p class="nota">Los datos se reinician cada día a las ${demo.reinicio} (hora del centro de México). Desde su celular puede registrar entradas y salidas con el GPS real.
              <a href="${demo.proyecto}" target="_blank" rel="noopener">Código e instrucciones para instalarlo gratis</a>.</p>
            <details class="demo-manual">
              <summary>Entrar con número de empleado y contraseña</summary>
              ${formulario}
            </details>
          </div>` : formulario}
      </div>
    </div>`);
  const form = $('#form-login', raiz);
  const err = $('.error-form', form);
  if (!demo) form.numero.focus();

  const entrar = async (numero, password, boton, alFallar) => {
    const texto = boton.innerHTML;
    boton.disabled = true;
    if (!demo || boton.type === 'submit') boton.textContent = 'Verificando…';
    else boton.classList.add('cargando-cuenta');
    try {
      await api('/auth/login', { metodo: 'POST', datos: { numero, password } });
      await alEntrar();
    } catch (ex) {
      alFallar(ex.message);
    } finally {
      boton.disabled = false;
      boton.innerHTML = texto;
      boton.classList.remove('cargando-cuenta');
    }
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    if (!form.numero.value.trim() || !form.password.value) {
      err.textContent = 'Escriba su número de empleado y su contraseña.';
      err.hidden = false;
      return;
    }
    await entrar(form.numero.value.trim(), form.password.value, form.querySelector('button'), (msg) => {
      err.textContent = msg;
      err.hidden = false;
      form.password.value = '';
      form.password.focus();
    });
  });

  if (demo) {
    const errDemo = $('#error-demo', raiz);
    raiz.querySelectorAll('.demo-cuenta').forEach((b) => b.addEventListener('click', () => {
      errDemo.hidden = true;
      entrar(b.dataset.numero, demo.password, b, (msg) => { errDemo.textContent = msg; errDemo.hidden = false; });
    }));
  }
}
