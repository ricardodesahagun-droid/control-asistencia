import { api } from '../api.js';
import { html, montar, $, ico, aviso, confirmar, fechaLarga, fechaCorta } from '../ui.js';

const R = 6371000;
const rad = (g) => (g * Math.PI) / 180;
function distancia(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export async function mostrar(raiz, { estado }) {
  let info = await api('/checar/estado');
  let desfase = Date.parse(info.hora_servidor) - Date.now();
  let tipo = info.siguiente;
  let pos = null;
  let errorGps = null;
  let enviando = false;
  const etiqueta = estado.empresa?.etiqueta_centro || 'Centro';
  const tz = estado.empresa?.zona_horaria;

  montar(raiz, html`
    <section class="checado">
      <div class="checado-contexto" id="contexto"></div>
      <div class="selector-tipo" role="radiogroup" aria-label="Tipo de registro">
        <button type="button" role="radio" data-tipo="entrada">Entrada</button>
        <button type="button" role="radio" data-tipo="salida">Salida</button>
      </div>
      <button type="button" class="dial" id="dial" data-geo="buscando">
        <svg class="dial-anillo" viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="94"/></svg>
        <span class="dial-hora" id="reloj">--:--</span>
        <span class="dial-seg" id="segundos"></span>
        <span class="dial-accion" id="accion"></span>
      </button>
      <p class="dial-fecha" id="fecha-hoy"></p>
      <div class="estado-gps" id="estado-gps" aria-live="polite"></div>
      <div class="ultimos" id="ultimos"></div>
    </section>`);

  const dial = $('#dial', raiz);
  const fmtHora = new Intl.DateTimeFormat('es-MX', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const fmtSeg = new Intl.DateTimeFormat('es-MX', { timeZone: tz, second: '2-digit' });
  const fmtFecha = new Intl.DateTimeFormat('es-MX', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' });

  function tic() {
    const ahora = new Date(Date.now() + desfase);
    $('#reloj', raiz).textContent = fmtHora.format(ahora);
    $('#segundos', raiz).textContent = fmtSeg.format(ahora).padStart(2, '0');
    $('#fecha-hoy', raiz).textContent = fmtFecha.format(ahora);
  }

  function pintarContexto() {
    const c = info.centro;
    const lugar = info.modalidad === 'ruta'
      ? html`<b>En ruta</b><small>${c ? `Base: ${c.nombre}` : 'Se guarda la ubicación de cada registro'}</small>`
      : info.modalidad === 'remoto'
        ? html`<b>Home office</b><small>${info.zona ? 'Desde su domicilio registrado' : 'Se guarda la ubicación de cada registro'}</small>`
        : c ? html`<b>${c.nombre}</b>${c.cliente ? html`<small>${c.cliente}</small>` : ''}` : html`<span class="tenue">Sin ${etiqueta.toLowerCase()} asignado</span>`;
    montar($('#contexto', raiz), html`
      <div>${ico('pin')}<span>${lugar}</span></div>
      ${info.turno ? html`<div>${ico('calendario')}<span><b>${info.turno.nombre}</b><small>Inicia ${info.turno.hora_inicio}, ${info.turno.horas} h</small></span></div>` : ''}`);
    raiz.querySelectorAll('[data-tipo]').forEach((b) => {
      b.setAttribute('aria-checked', String(b.dataset.tipo === tipo));
      b.classList.toggle('activo', b.dataset.tipo === tipo);
    });
    $('#accion', raiz).textContent = enviando ? 'Registrando…' : `Registrar ${tipo}`;
    dial.classList.toggle('es-salida', tipo === 'salida');
  }

  function evaluarGeo() {
    if (errorGps) return { estado: 'error', texto: errorGps };
    if (!pos) return { estado: 'buscando', texto: 'Obteniendo su ubicación…' };
    const precision = Math.round(pos.precision);
    const baja = precision > info.precision_max_m;
    // Choferes y home office: si están en alguna oficina, cuenta como registro en sitio
    const enSitio = (info.centros_activos || []).find((x) => distancia(pos, x) <= x.radio_m);
    if (enSitio) return { estado: 'dentro', d: Math.round(distancia(pos, enSitio)), dentro: true, precision, baja, c: enSitio };
    const c = info.zona;
    if (!c) {
      const texto = info.modalidad === 'ruta' ? `En ruta. Se guardará su ubicación (±${precision} m).` : `Ubicación lista (±${precision} m).`;
      return { estado: 'sin-centro', texto, precision, baja };
    }
    const d = Math.round(distancia(pos, c));
    const dentro = d <= c.radio_m;
    return { estado: dentro ? 'dentro' : 'fuera', d, dentro, precision, baja, c };
  }

  function pintarGps() {
    const g = evaluarGeo();
    dial.dataset.geo = g.estado === 'sin-centro' ? 'dentro' : g.estado;
    // Igual que el servidor: la zona obligatoria (y la precisión mínima) no aplica a choferes en ruta ni a quien no tiene zona.
    const zonaObligatoria = info.exigir_geocerca && info.modalidad !== 'ruta' && g.estado !== 'sin-centro';
    const bloqueado = (info.exigir_geocerca && (g.estado === 'error' || g.estado === 'buscando'))
      || (zonaObligatoria && (g.estado === 'fuera' || g.baja));
    dial.disabled = enviando || g.estado === 'error' || (info.exigir_geocerca && bloqueado);
    let cuerpo;
    if (g.estado === 'error') cuerpo = html`<p class="gps-msg rojo">${ico('alerta')}${g.texto}</p>
      <button class="btn secundario" data-reintentar>Volver a intentar</button>`;
    else if (g.estado === 'buscando') cuerpo = html`<p class="gps-msg">${ico('gps', 'girando')}${g.texto}</p>`;
    else if (g.estado === 'sin-centro') cuerpo = html`<p class="gps-msg">${ico('gps')}${g.texto}</p>`;
    else cuerpo = html`
      <p class="gps-msg ${g.dentro ? 'verde' : 'ambar'}">${ico(g.dentro ? 'escudo' : 'alerta')}
        ${g.dentro ? (g.c.es_domicilio ? 'Está en su domicilio de home office' : `Está dentro de la zona de ${g.c.nombre}`) : `Está a ${g.d} m de ${g.c.nombre}`}</p>
      <p class="gps-detalle">Precisión del GPS ±${g.precision} m${g.baja ? ', baja: busque cielo abierto' : ''}.
        ${!g.dentro ? (info.exigir_geocerca ? ' Acérquese para poder registrar.' : ' Si registra aquí, quedará marcado como fuera de zona.') : ''}</p>`;
    montar($('#estado-gps', raiz), cuerpo);
    $('[data-reintentar]', raiz)?.addEventListener('click', iniciarGps);
  }

  function pintarUltimos() {
    const u = info.ultima;
    montar($('#ultimos', raiz), html`
      ${u ? html`<p class="ultimo-registro">Último registro: <b>${u.tipo}</b> el ${fechaCorta(u.fecha)} a las <b>${u.hora}</b>${u.centro === 'En ruta' ? ' en ruta' : u.centro === 'Home office' ? ' desde home office' : u.centro ? ` en ${u.centro}` : ''}.</p>` : html`<p class="ultimo-registro">Aún no tiene registros.</p>`}
      ${info.recientes.length ? html`<ol class="lista-recientes">${info.recientes.map((c) => html`
        <li><span class="punto ${c.tipo}"></span><span>${c.tipo === 'entrada' ? 'Entrada' : 'Salida'}</span>
          <span class="tenue">${fechaCorta(c.fecha)}</span><b class="num">${c.hora}</b>
          ${c.dentro_geocerca === 0 ? html`<span class="chip ambar">fuera de zona</span>` : ''}
          ${c.lugar === 'ruta' ? html`<span class="chip azul">en ruta</span>` : c.lugar === 'domicilio' ? html`<span class="chip violeta">home office</span>` : ''}
          ${c.origen === 'correccion' ? html`<span class="chip violeta">manual</span>` : ''}</li>`)}</ol>` : ''}`);
  }

  // ---------- GPS ----------
  let watchId = null;
  function iniciarGps() {
    errorGps = null;
    if (!('geolocation' in navigator)) { errorGps = 'Este dispositivo no permite obtener la ubicación.'; return pintarGps(); }
    if (!window.isSecureContext) { errorGps = 'La ubicación requiere una conexión segura (https). Avise al administrador.'; return pintarGps(); }
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    pintarGps();
    watchId = navigator.geolocation.watchPosition(
      (p) => { pos = { lat: p.coords.latitude, lng: p.coords.longitude, precision: p.coords.accuracy, t: Date.now() }; errorGps = null; pintarGps(); },
      (e) => {
        errorGps = e.code === 1
          ? 'Permita el acceso a su ubicación en el navegador para registrar su asistencia.'
          : e.code === 3 ? 'No fue posible obtener la ubicación a tiempo.' : 'No fue posible obtener su ubicación. Active el GPS.';
        pintarGps();
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  }

  async function registrar() {
    if (enviando) return;
    const g = evaluarGeo();
    if (!pos || Date.now() - pos.t > 60000) { aviso('Esperando una ubicación actualizada…', 'info'); return; }
    if (g.estado === 'fuera' && !info.exigir_geocerca) {
      const ok = await confirmar('Registro fuera de zona', `Está a ${g.d} m de ${g.c.nombre}. El registro se guardará marcado como fuera de zona y su supervisor lo verá. ¿Desea registrar su ${tipo}?`, `Registrar ${tipo}`, 'ambar');
      if (!ok) return;
    }
    enviando = true;
    pintarContexto(); pintarGps();
    try {
      const r = await api('/checar', { metodo: 'POST', datos: { tipo, lat: pos.lat, lng: pos.lng, precision: pos.precision } });
      mostrarExito(r);
      info = await api('/checar/estado');
      desfase = Date.parse(info.hora_servidor) - Date.now();
      tipo = info.siguiente;
    } catch (e) {
      aviso(e.message, 'error', 6000);
    } finally {
      enviando = false;
      pintarContexto(); pintarGps(); pintarUltimos();
    }
  }

  function mostrarExito(r) {
    const capa = document.createElement('div');
    capa.className = `confirmacion ${r.dentro_geocerca === false ? 'con-aviso' : ''}`;
    const dondeTxt = r.centro || (r.lugar === 'ruta' ? 'En ruta' : r.lugar === 'domicilio' ? 'Home office' : '');
    capa.setAttribute('role', 'alertdialog');
    montar(capa, html`
      <div class="confirmacion-caja">
        <svg class="palomita" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg>
        <h2>${r.tipo === 'entrada' ? 'Entrada registrada' : 'Salida registrada'}</h2>
        <p class="confirmacion-hora">${r.hora}<small>:${r.segundos}</small></p>
        <p>${fechaLarga(r.fecha)}${dondeTxt ? html`<br>${dondeTxt}` : ''}</p>
        ${r.avisos.map((a) => html`<p class="chip ambar bloque">${a}</p>`)}
        <p class="folio">Folio ${r.id}</p>
        <button class="btn primario ancho" type="button">Listo</button>
      </div>`);
    document.body.append(capa);
    const cerrar = () => capa.remove();
    capa.querySelector('button').addEventListener('click', cerrar);
    capa.querySelector('button').focus();
    setTimeout(cerrar, 12000);
    if (navigator.vibrate) navigator.vibrate(80);
  }

  raiz.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tipo]');
    if (t) { tipo = t.dataset.tipo; pintarContexto(); }
  });
  dial.addEventListener('click', registrar);

  tic();
  const reloj = setInterval(tic, 1000);
  // Re-sincroniza la hora con el servidor cada 5 minutos
  const sync = setInterval(async () => {
    try { info = { ...info, ...(await api('/checar/estado')) }; desfase = Date.parse(info.hora_servidor) - Date.now(); } catch { /* */ }
  }, 300000);
  pintarContexto();
  pintarUltimos();
  iniciarGps();

  return () => {
    clearInterval(reloj);
    clearInterval(sync);
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
  };
}
