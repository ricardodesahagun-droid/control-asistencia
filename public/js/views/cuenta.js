import { api } from '../api.js';
import { html, montar, $, aviso, ROLES, ico } from '../ui.js';
import { registrarLlave, llavesDisponibles } from '../identidad.js';
import { salir } from '../app.js';

export async function mostrar(raiz, { estado, recargarSesion, enrutar, ir }) {
  const u = estado.usuario;
  const forzado = Boolean(u.debe_cambiar_pw);
  montar(raiz, html`
    <section class="pagina estrecha">
      ${forzado ? html`<div class="banda-info"><p>Es su primer ingreso o su contraseña fue restablecida. Elija una contraseña personal para continuar.</p></div>` : html`
        <dl class="datos-cuenta">
          <div><dt>Nombre</dt><dd>${u.nombre}</dd></div>
          <div><dt>Número de empleado</dt><dd>${u.numero}</dd></div>
          <div><dt>Puesto</dt><dd>${u.puesto || '—'}</dd></div>
          <div><dt>Perfil</dt><dd>${ROLES[u.rol]}</dd></div>
          ${u.centro ? html`<div><dt>${estado.empresa.etiqueta_centro}</dt><dd>${u.centro.nombre}</dd></div>` : ''}
        </dl>`}
      <form id="form-pw" class="formulario tarjeta" novalidate>
        <h2>Cambiar contraseña</h2>
        ${forzado ? '' : html`<label>Contraseña actual <input type="password" name="actual" required autocomplete="current-password"></label>`}
        <label>Nueva contraseña <input type="password" name="nueva" required minlength="8" autocomplete="new-password">
          <small>Al menos 8 caracteres, con letras y números. No la comparta con nadie.</small></label>
        <label>Repita la nueva contraseña <input type="password" name="nueva2" required autocomplete="new-password"></label>
        <p class="error-form" role="alert" hidden></p>
        <button class="btn primario">Guardar contraseña</button>
      </form>
      ${!forzado ? html`<section class="tarjeta formulario" id="llave"></section>` : ''}
      ${!forzado ? html`<p><a href="#/documentos" class="enlace">Ver aviso de privacidad y acuerdo de registro</a></p>` : ''}
      <button class="btn secundario solo-movil-empleado" id="salir">Cerrar sesión</button>
    </section>`);
  const form = $('#form-pw', raiz);
  const err = $('.error-form', form);
  $('#salir', raiz).addEventListener('click', salir);
  if (!forzado) pintarLlave();

  async function pintarLlave() {
    const caja = $('#llave', raiz);
    let l;
    try { l = await api('/llaves/mia'); } catch { return; }
    montar(caja, html`
      <h2>${ico('llave')} Llave de acceso del celular</h2>
      ${l.tiene ? html`
        <p>Registrada el ${new Date(l.creada_en).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })}${l.dispositivo ? html` en <b>${l.dispositivo}</b>` : ''}.</p>
        <p class="nota">Con ella confirma sus registros usando la huella, el rostro o el PIN de su celular. Esa información nunca sale del celular. Si cambia de celular, pida a RR. HH. que quite esta llave para registrar la nueva.</p>` : html`
        <p class="nota">Si su empresa lo pide, confirmará cada registro con la huella, el rostro o el PIN de su celular. Esa información nunca sale del celular: el sistema solo recibe una firma que prueba que usted lo desbloqueó.</p>
        ${llavesDisponibles() ? html`<button type="button" class="btn primario" id="registrar-llave">Registrar la llave de este celular</button>`
          : html`<p class="chip ambar bloque">Este navegador no permite llaves de acceso. Use Chrome o Safari actualizado.</p>`}`}`);
    $('#registrar-llave', caja)?.addEventListener('click', async (ev) => {
      ev.target.disabled = true;
      try { await registrarLlave(); aviso('Llave registrada.'); pintarLlave(); } catch (e) { aviso(e.message, 'error', 7000); ev.target.disabled = false; }
    });
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    if (form.nueva.value !== form.nueva2.value) { err.textContent = 'Las contraseñas nuevas no coinciden.'; err.hidden = false; return; }
    try {
      await api('/auth/cambiar-password', { metodo: 'POST', datos: { actual: form.actual?.value, nueva: form.nueva.value } });
      aviso('Contraseña actualizada.');
      form.reset();
      if (forzado) { await recargarSesion(); ir(''); enrutar(); }
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });
}
