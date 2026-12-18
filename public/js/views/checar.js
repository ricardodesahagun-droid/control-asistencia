import { api } from '../api.js';
import { html, montar, $, ico, aviso, confirmar, fechaLarga, fechaCorta, metros } from '../ui.js';
import { registrarLlave, firmarRegistro, tomarSelfie, llavesDisponibles } from '../identidad.js';
import {
  guardarSinConexion, enviarPendientes, pendientesDe, nuevoId, rechazadosDe, olvidarRechazo, sincronizarReloj, horaEstimada,
  guardarCopiaSesion, leerCopiaSesion,
} from '../pendientes.js';

const R = 6371000;
const rad = (g) => (g * Math.PI) / 180;
function distancia(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export async function mostrar(raiz, { estado }) {
  const yo = estado.usuario.id;
  // Sin conexión se usa la última copia guardada de esta pantalla, para poder registrar de todos modos.
  let sinConexion = false;
  let info;
  try {
    info = await api('/checar/estado');
    sincronizarReloj(info.hora_servidor);
    guardarCopiaSesion(estado, info);
  } catch (e) {
    const copia = leerCopiaSesion();
    if (e.status !== 0 || !copia?.checar || copia.usuario.id !== yo) throw e;
    info = copia.checar;
    sinConexion = true;
  }
  // Lo siguiente que toca registrar considera también lo guardado sin conexión
  const siguienteTipo = () => {
    const p = pendientesDe(yo);
    return p.length ? (p[p.length - 1].tipo === 'entrada' ? 'salida' : 'entrada') : info.siguiente;
  };
  let tipo = siguienteTipo();
  let pos = null;
  let errorGps = null;
  let enviando = false;
  const etiqueta = estado.empresa?.etiqueta_centro || 'Centro';
  const tz = estado.empresa?.zona_horaria;

  montar(raiz, html`
    <section class="checado">
      <div id="conexion" aria-live="polite"></div>
      <div class="checado-contexto" id="contexto"></div>
      <div id="identidad"></div>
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

  const fmtPartes = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const partes = (iso) => {
    const p = Object.fromEntries(fmtPartes.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    return { fecha: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}`, segundos: p.second };
  };

  function tic() {
    const ahora = new Date(horaEstimada());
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
      ${info.turno ? html`<div>${ico('calendario')}<span><b>${info.turno.nombre}</b><small>${info.turno.flexible ? 'Horario flexible' : `Inicia ${info.turno.hora_inicio}`}, ${info.turno.horas} h</small></span></div>` : ''}`);
    raiz.querySelectorAll('[data-tipo]').forEach((b) => {
      b.setAttribute('aria-checked', String(b.dataset.tipo === tipo));
      b.classList.toggle('activo', b.dataset.tipo === tipo);
    });
    $('#accion', raiz).textContent = enviando ? 'Registrando…' : `Registrar ${tipo}`;
    dial.classList.toggle('es-salida', tipo === 'salida');
    pintarIdentidad();
  }

  // Verificación de identidad que pide la empresa: llave del celular y/o fotografía
  function pintarIdentidad() {
    const ex = info.exige || {};
    const falta = ex.llave && !info.tiene_llave && !sinConexion;
    montar($('#identidad', raiz), falta ? html`
      <div class="banda-info llave-pendiente">
        <p>${ico('llave')} Su empresa pide confirmar cada registro con la llave de su celular (huella, rostro o PIN). Regístrela una sola vez.</p>
        ${llavesDisponibles() ? html`<button type="button" class="btn primario" data-registrar-llave>Registrar la llave de este celular</button>`
          : html`<p class="chip ambar bloque">Este navegador no permite llaves de acceso. Abra el sistema en Chrome o Safari actualizado.</p>`}
      </div>` : ex.llave || ex.selfie ? html`
      <p class="identidad-nota">${ex.llave ? html`${ico('llave')} Confirmará con su huella, rostro o PIN` : ''}${ex.llave && ex.selfie ? ' y ' : ''}${ex.selfie ? html`${ex.llave ? '' : ico('camara')} se tomará una fotografía` : ''}.</p>` : '');
    $('[data-registrar-llave]', raiz)?.addEventListener('click', async (ev) => {
      ev.target.disabled = true;
      try {
        await registrarLlave();
        aviso('Llave registrada. Desde ahora confirmará sus registros con ella.');
        info = await api('/checar/estado');
      } catch (e) { aviso(e.message, 'error', 7000); }
      ev.target.disabled = false;
      pintarContexto(); pintarGps();
    });
  }

  // Aviso de conexión y registros guardados en el celular
  function pintarConexion() {
    const pend = pendientesDe(yo);
    const rech = rechazadosDe(yo);
    montar($('#conexion', raiz), html`
      ${sinConexion ? html`<div class="banda-info sin-conexion">${ico('alerta')}
        ${info.permitir_contingencia
          ? html`<p><b>Sin conexión.</b> Puede registrar: se guardará en este celular con la hora y se enviará solo en cuanto vuelva la señal.${info.exige?.llave ? ' Sin conexión no se pide la llave del celular; el registro quedará marcado.' : ''}</p>`
          : html`<p><b>Sin conexión.</b> Su empresa no permite guardar registros sin señal. Cuando pueda, avise a su supervisor para que se documente.</p>`}</div>` : ''}
      ${pend.length ? html`<div class="banda-info"><p>${ico('reloj')} ${pend.length === 1 ? '1 registro guardado sin conexión' : `${pend.length} registros guardados sin conexión`}, por enviar.
        No cierre sesión hasta que se envíen.</p>${!sinConexion ? html`<button type="button" class="btn secundario" data-enviar>Enviar ahora</button>` : ''}</div>` : ''}
      ${rech.map((r) => html`<div class="banda-info rechazo"><p>${ico('alerta')} Su ${r.tipo} guardada sin conexión del ${fechaCorta(partes(r.hora_registro).fecha)} a las
        ${partes(r.hora_registro).hora} no se pudo guardar: ${r.motivo}</p>
        <button type="button" class="btn secundario" data-olvidar="${r.id_cliente}">Entendido</button></div>`)}`);
    $('[data-enviar]', raiz)?.addEventListener('click', () => sincronizar(true));
    raiz.querySelectorAll('[data-olvidar]').forEach((b) => b.addEventListener('click', () => { olvidarRechazo(b.dataset.olvidar); pintarConexion(); }));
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
    // Igual que el servidor: la ubicación solo es obligatoria si la empresa exige la zona permitida y el trabajador
    // tiene una (no aplica a choferes en ruta). Si no es obligatoria, puede registrar aunque el GPS no responda.
    const obligatoria = info.ubicacion_obligatoria ?? (info.exigir_geocerca && info.modalidad !== 'ruta');
    const zonaObligatoria = obligatoria && g.estado !== 'sin-centro';
    const bloqueado = (obligatoria && (g.estado === 'error' || g.estado === 'buscando'))
      || (zonaObligatoria && (g.estado === 'fuera' || g.baja));
    const sinPermiso = sinConexion && !info.permitir_contingencia;
    dial.disabled = enviando || bloqueado || sinPermiso || Boolean(!sinConexion && info.exige?.llave && !info.tiene_llave);
    let cuerpo;
    if (g.estado === 'error') cuerpo = html`<p class="gps-msg ${obligatoria ? 'rojo' : 'ambar'}">${ico('alerta')}${g.texto}</p>
      ${!obligatoria ? html`<p class="gps-detalle">Puede registrar sin ubicación; quedará marcado así en el reporte.</p>` : ''}
      <button class="btn secundario" data-reintentar>Volver a intentar</button>`;
    else if (g.estado === 'buscando') cuerpo = html`<p class="gps-msg">${ico('gps', 'girando')}${g.texto}</p>`;
    else if (g.estado === 'sin-centro') cuerpo = html`<p class="gps-msg">${ico('gps')}${g.texto}</p>`;
    else cuerpo = html`
      <p class="gps-msg ${g.dentro ? 'verde' : 'ambar'}">${ico(g.dentro ? 'escudo' : 'alerta')}
        ${g.dentro ? (g.c.es_domicilio ? 'Está en su domicilio de home office' : `Está dentro de la zona de ${g.c.nombre}`) : `Está a ${metros(g.d)} de ${g.c.nombre}`}</p>
      <p class="gps-detalle">Precisión del GPS ±${g.precision} m${g.baja ? ', baja: busque cielo abierto' : ''}.
        ${!g.dentro ? (info.exigir_geocerca ? ' Acérquese para poder registrar.' : ' Si registra aquí, quedará marcado como fuera de zona.') : ''}</p>`;
    montar($('#estado-gps', raiz), cuerpo);
    $('[data-reintentar]', raiz)?.addEventListener('click', iniciarGps);
  }

  function pintarUltimos() {
    const u = info.ultima;
    const pend = pendientesDe(yo).slice().reverse();
    montar($('#ultimos', raiz), html`
      ${pend.length ? html`<ol class="lista-recientes">${pend.map((p) => html`
        <li><span class="punto ${p.tipo}"></span><span>${p.tipo === 'entrada' ? 'Entrada' : 'Salida'}</span>
          <span class="tenue">${fechaCorta(partes(p.hora_registro).fecha)}</span><b class="num">${partes(p.hora_registro).hora}</b>
          <span class="chip ambar">por enviar</span></li>`)}</ol>` : ''}
      ${u ? html`<p class="ultimo-registro">Último registro: <b>${u.tipo}</b> el ${fechaCorta(u.fecha)} a las <b>${u.hora}</b>${u.centro === 'En ruta' ? ' en ruta' : u.centro === 'Home office' ? ' desde home office' : u.centro ? ` en ${u.centro}` : ''}.</p>` : html`<p class="ultimo-registro">Aún no tiene registros.</p>`}
      ${info.recientes.length ? html`<ol class="lista-recientes">${info.recientes.map((c) => html`
        <li><span class="punto ${c.tipo}"></span><span>${c.tipo === 'entrada' ? 'Entrada' : 'Salida'}</span>
          <span class="tenue">${fechaCorta(c.fecha)}</span><b class="num">${c.hora}</b>
          ${c.dentro_geocerca === 0 ? html`<span class="chip ambar">fuera de zona</span>` : ''}
          ${c.lugar === 'ruta' ? html`<span class="chip azul">en ruta</span>` : c.lugar === 'domicilio' ? html`<span class="chip violeta">home office</span>` : ''}
          ${c.origen === 'correccion' ? html`<span class="chip violeta">manual</span>` : ''}
          ${c.contingencia ? html`<span class="chip gris">sin conexión</span>` : ''}</li>`)}</ol>` : ''}`);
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
    const obligatoria = info.ubicacion_obligatoria ?? (info.exigir_geocerca && info.modalidad !== 'ruta');
    const sinGps = !pos || Date.now() - pos.t > 60000;
    if (sinGps) {
      if (obligatoria || g.estado === 'buscando') { aviso('Esperando una ubicación actualizada…', 'info'); return; }
      const ok = await confirmar('Registrar sin ubicación',
        'No fue posible obtener su ubicación. Su empresa no la exige para usted, así que puede registrar sin ella; el registro quedará marcado como "sin ubicación". ¿Continuar?',
        `Registrar ${tipo}`, 'ambar');
      if (!ok) return;
    }
    if (sinConexion && !info.permitir_contingencia) { aviso('Sin conexión no es posible registrar. Avise a su supervisor.', 'error', 6000); return; }
    // Dos entradas (o dos salidas) seguidas casi siempre son un error: se avisa antes de enviar nada.
    const pend = pendientesDe(yo);
    const u = pend.length ? { tipo: pend[pend.length - 1].tipo, ...partes(pend[pend.length - 1].hora_registro) } : info.ultima;
    if (u && u.tipo === tipo) {
      const otro = tipo === 'entrada' ? 'salida' : 'entrada';
      const ok = await confirmar(
        tipo === 'entrada' ? 'Ya tiene una entrada sin salida' : 'Ya registró su salida',
        `Su último registro fue una ${tipo} el ${fechaCorta(u.fecha)} a las ${u.hora}. `
          + (tipo === 'entrada'
            ? 'Si registra otra entrada, la anterior quedará como "omisión de salida" y tendrá que pedir la corrección.'
            : 'Si registra otra salida, esta quedará sin entrada y tendrá que pedir la corrección.'),
        `Registrar ${tipo} de todos modos`, 'peligro', { alerta: true });
      if (!ok) { tipo = otro; pintarContexto(); return; }
    }
    if (!sinGps && g.estado === 'fuera' && !info.exigir_geocerca) {
      const ok = await confirmar('Registro fuera de zona', `Está a ${metros(g.d)} de ${g.c.nombre}. El registro se guardará marcado como fuera de zona y su supervisor lo verá. ¿Desea registrar su ${tipo}?`, `Registrar ${tipo}`, 'ambar');
      if (!ok) return;
    }
    if (!sinConexion && info.exige?.llave && !info.tiene_llave) { aviso('Primero registre la llave de su celular.', 'info'); return; }
    let selfie;
    if (info.exige?.selfie) {
      selfie = await tomarSelfie();
      if (!selfie) return;
    }
    const ubicacion = sinGps ? null : { lat: pos.lat, lng: pos.lng, precision: pos.precision };
    if (sinConexion) { guardarLocal(ubicacion, selfie); return; }
    enviando = true;
    pintarContexto(); pintarGps();
    // El mismo identificador y la misma hora se usan si el envío falla y el registro se guarda en el celular
    const idCliente = nuevoId();
    let hora = null;
    try {
      const llave = info.exige?.llave ? await firmarRegistro() : undefined;
      hora = horaEstimada();
      const r = await api('/checar', { metodo: 'POST', datos: { tipo, ...(ubicacion || {}), selfie, llave, id_cliente: idCliente } });
      mostrarExito(r);
      info = await api('/checar/estado');
      sincronizarReloj(info.hora_servidor);
      guardarCopiaSesion(estado, info);
      tipo = siguienteTipo();
    } catch (e) {
      // Se cayó la conexión al enviar: se guarda en el celular (si llegó al servidor, el envío posterior no lo duplica)
      if (e.status === 0 && info.permitir_contingencia) { sinConexion = true; guardarLocal(ubicacion, selfie, { idCliente, hora: hora ?? undefined }); }
      else aviso(e.message, 'error', 6000);
    } finally {
      enviando = false;
      pintarConexion(); pintarContexto(); pintarGps(); pintarUltimos();
    }
  }

  /** Registro alternativo: guarda en el celular y se envía cuando vuelva la conexión */
  function guardarLocal(ubicacion, selfie, { idCliente, hora } = {}) {
    try {
      const reg = guardarSinConexion({ empleadoId: yo, tipo, pos: ubicacion, selfie, idCliente, hora });
      mostrarExito({ tipo, ...partes(reg.hora_registro), sin_conexion: true, avisos: ubicacion ? [] : ['Registro sin ubicación.'] });
      tipo = siguienteTipo();
    } catch (e) {
      aviso(e.message, 'error', 8000);
    }
    pintarConexion(); pintarContexto(); pintarGps(); pintarUltimos();
  }

  /** Intenta enviar lo guardado sin conexión. Si el servidor responde, sale del modo sin conexión. */
  async function sincronizar(manual = false) {
    try {
      const nuevo = await api('/checar/estado');
      info = nuevo;
      sincronizarReloj(info.hora_servidor);
      sinConexion = false;
    } catch (e) {
      if (manual && e.status === 0) aviso('Sigue sin conexión. Se enviará automáticamente.', 'info');
      if (e.status === 0) sinConexion = true;
      pintarConexion(); pintarGps();
      return;
    }
    if (pendientesDe(yo).length) {
      await enviarPendientes(yo);
      try { info = await api('/checar/estado'); sincronizarReloj(info.hora_servidor); } catch { /* */ }
    }
    guardarCopiaSesion(estado, info);
    if (!enviando) tipo = siguienteTipo();
    pintarConexion(); pintarContexto(); pintarGps(); pintarUltimos();
  }

  function mostrarExito(r) {
    const capa = document.createElement('div');
    capa.className = `confirmacion ${r.dentro_geocerca === false ? 'con-aviso' : ''}`;
    const dondeTxt = r.centro || (r.lugar === 'ruta' ? 'En ruta' : r.lugar === 'domicilio' ? 'Home office' : '');
    capa.setAttribute('role', 'alertdialog');
    montar(capa, html`
      <div class="confirmacion-caja">
        <svg class="palomita" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg>
        <h2>${r.sin_conexion ? (r.tipo === 'entrada' ? 'Entrada guardada sin conexión' : 'Salida guardada sin conexión') : (r.tipo === 'entrada' ? 'Entrada registrada' : 'Salida registrada')}</h2>
        <p class="confirmacion-hora">${r.hora}<small>:${r.segundos}</small></p>
        <p>${fechaLarga(r.fecha)}${dondeTxt ? html`<br>${dondeTxt}` : ''}</p>
        ${r.avisos.map((a) => html`<p class="chip ambar bloque">${a}</p>`)}
        ${r.verificacion ? html`<p class="tenue">${r.verificacion === 'llave' ? 'Confirmado con la llave del celular' : r.verificacion === 'selfie' ? 'Con fotografía' : 'Confirmado con la llave del celular y fotografía'}</p>` : ''}
        ${r.sin_conexion ? html`<p class="chip ambar bloque">Se enviará automáticamente en cuanto haya señal, con esta hora. No cierre sesión hasta que se envíe.</p>`
          : html`<p class="folio">Folio ${r.id}</p>`}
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
  // Re-sincroniza la hora con el servidor cada 5 minutos; si hay registros por enviar o no hay conexión, cada 30 segundos
  let vueltas = 0;
  const sync = setInterval(() => {
    vueltas++;
    if (enviando) return;
    if (sinConexion || pendientesDe(yo).length || vueltas % 10 === 0) sincronizar();
  }, 30000);
  const alVolverConexion = () => sincronizar();
  window.addEventListener('online', alVolverConexion);
  pintarConexion();
  pintarContexto();
  pintarUltimos();
  iniciarGps();
  if (!sinConexion && pendientesDe(yo).length) sincronizar();

  return () => {
    clearInterval(reloj);
    clearInterval(sync);
    window.removeEventListener('online', alVolverConexion);
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
  };
}
