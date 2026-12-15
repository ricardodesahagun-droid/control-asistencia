// Verificación de identidad al checar: llave de acceso del celular y selfie.
import { api } from './api.js';
import { html, montar, raw, icono } from './ui.js';

const aBytes = (b64) => {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
const aB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const llavesDisponibles = () => Boolean(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);

/** Traduce los errores del navegador a algo que el trabajador entienda. */
function mensajeLlave(e) {
  if (e?.name === 'NotAllowedError') return 'Se canceló o se agotó el tiempo. Intente de nuevo y confirme con su huella, rostro o PIN.';
  if (e?.name === 'InvalidStateError') return 'Este celular ya tiene una llave para este sistema.';
  if (e?.name === 'SecurityError') {
    return window.isSecureContext
      ? 'La llave no corresponde a esta dirección del sistema. Pida a RR. HH. que la quite y regístrela de nuevo.'
      : 'La llave requiere abrir el sistema desde su dirección segura (https).';
  }
  if (e?.name === 'NotSupportedError') return 'Este celular no permite llaves de acceso. Avise a RR. HH.';
  return e?.message || 'No fue posible usar la llave del celular.';
}

/** Registra la llave de este celular para el trabajador con sesión. */
export async function registrarLlave() {
  if (!llavesDisponibles()) throw new Error('Este navegador no permite llaves de acceso. Use el navegador principal de su celular (Chrome o Safari) actualizado.');
  const o = await api('/llaves/opciones', { metodo: 'POST' });
  let cred;
  try {
    cred = await navigator.credentials.create({ publicKey: {
      ...o, challenge: aBytes(o.challenge), user: { ...o.user, id: aBytes(o.user.id) },
    } });
  } catch (e) { throw new Error(mensajeLlave(e)); }
  await api('/llaves', { metodo: 'POST', datos: {
    id: cred.id,
    clientDataJSON: aB64(cred.response.clientDataJSON),
    attestationObject: aB64(cred.response.attestationObject),
  } });
}

/** Pide al celular que firme el registro de entrada o salida. Devuelve lo que se envía con la checada. */
export async function firmarRegistro() {
  if (!llavesDisponibles()) throw new Error('Este navegador no permite llaves de acceso. Use el navegador principal de su celular.');
  const o = await api('/checar/reto', { metodo: 'POST' });
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: {
      ...o, challenge: aBytes(o.challenge), allowCredentials: o.allowCredentials.map((c) => ({ ...c, id: aBytes(c.id) })),
    } });
  } catch (e) { throw new Error(mensajeLlave(e)); }
  return {
    id: cred.id,
    clientDataJSON: aB64(cred.response.clientDataJSON),
    authenticatorData: aB64(cred.response.authenticatorData),
    signature: aB64(cred.response.signature),
  };
}

/**
 * Toma una fotografía en vivo con la cámara frontal. No permite elegir una foto guardada.
 * Devuelve un data URL JPEG (máximo 480 px de ancho) o null si la persona cancela.
 */
export function tomarSelfie() {
  return new Promise((resolver) => {
    const capa = document.createElement('div');
    capa.className = 'confirmacion camara';
    capa.setAttribute('role', 'dialog');
    capa.setAttribute('aria-label', 'Fotografía del registro');
    montar(capa, html`
      <div class="confirmacion-caja camara-caja">
        <h2>Fotografía del registro</h2>
        <p class="tenue">Mire a la cámara. La foto solo la ven Administración y RR. HH.</p>
        <div class="camara-marco"><video playsinline muted autoplay></video><img alt="Fotografía tomada" hidden></div>
        <p class="error-form" role="alert" hidden></p>
        <div class="camara-botones">
          <button type="button" class="btn secundario" data-cancelar>Cancelar</button>
          <button type="button" class="btn secundario" data-repetir hidden>Repetir</button>
          <button type="button" class="btn primario" data-tomar disabled>${raw(icono('camara'))} Tomar foto</button>
          <button type="button" class="btn primario" data-usar hidden>Usar esta foto</button>
        </div>
      </div>`);
    document.body.append(capa);
    const video = capa.querySelector('video');
    const img = capa.querySelector('img');
    const err = capa.querySelector('.error-form');
    const b = (n) => capa.querySelector(`[data-${n}]`);
    let flujo = null;
    let foto = null;
    let cerrado = false;

    const terminar = (valor) => {
      if (cerrado) return;
      cerrado = true;
      flujo?.getTracks().forEach((t) => t.stop());
      window.removeEventListener('hashchange', alSalir);
      capa.remove();
      resolver(valor);
    };
    // Si la persona cambia de pantalla con la cámara abierta, se apaga.
    const alSalir = () => terminar(null);
    window.addEventListener('hashchange', alSalir);
    const mostrarError = (txt) => { err.textContent = txt; err.hidden = false; };

    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } }, audio: false })
      .then((s) => {
        // Si ya cerró la ventana mientras el navegador pedía permiso, apaga la cámara de inmediato.
        if (cerrado) { s.getTracks().forEach((t) => t.stop()); return; }
        flujo = s;
        video.srcObject = s;
      })
      .catch((e) => mostrarError(e?.name === 'NotAllowedError'
        ? 'Permita el acceso a la cámara en el navegador para tomar la fotografía.'
        : 'No fue posible abrir la cámara de este dispositivo.'));
    if (!navigator.mediaDevices) mostrarError('Este navegador no permite usar la cámara. Use el navegador principal de su celular.');

    // Solo se puede tomar la foto cuando ya hay imagen; antes saldría negra.
    video.addEventListener('loadeddata', () => { b('tomar').disabled = false; });

    b('tomar').addEventListener('click', () => {
      if (!video.videoWidth) return;
      const ancho = Math.min(480, video.videoWidth || 480);
      const alto = Math.round(ancho * ((video.videoHeight || 480) / (video.videoWidth || 480)));
      const lienzo = document.createElement('canvas');
      lienzo.width = ancho;
      lienzo.height = alto;
      lienzo.getContext('2d').drawImage(video, 0, 0, ancho, alto);
      foto = lienzo.toDataURL('image/jpeg', 0.72);
      img.src = foto;
      img.hidden = false; video.hidden = true;
      b('tomar').hidden = true; b('usar').hidden = false; b('repetir').hidden = false;
      b('usar').focus();
    });
    b('repetir').addEventListener('click', () => {
      foto = null;
      img.hidden = true; video.hidden = false;
      b('tomar').hidden = false; b('usar').hidden = true; b('repetir').hidden = true;
    });
    b('usar').addEventListener('click', () => terminar(foto));
    b('cancelar').addEventListener('click', () => terminar(null));
  });
}
