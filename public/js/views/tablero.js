import { api } from '../api.js';
import { html, montar, $, etiquetaInc, fechaLarga, horas, celdaHora, vacio, esc, plural, metros, cuenta } from '../ui.js';
import { crearMapa, marcador, quitarMapa } from './mapa.js';

export async function mostrar(raiz, { estado }) {
  let mapa = null;
  let capa = null;
  const etiqueta = estado.empresa.etiqueta_centro;

  async function cargar() {
    const d = await api('/dashboard');
    // Si ya se salió del tablero mientras cargaba, no se dibuja nada (ni el mapa) en una pantalla que ya no existe
    if (!raiz.isConnected) return;
    const k = d.indicadores;
    const faltanDatos = d.datos_faltantes && (d.datos_faltantes.patron || d.datos_faltantes.sin_curp || d.datos_faltantes.sin_puesto);
    const transcurrido = (utc) => horas(Math.max(0, Math.round((Date.now() - Date.parse(utc)) / 60000)));
    const scroll = raiz.scrollTop;
    // El mapa anterior se quita antes de borrar su contenedor
    quitarMapa(mapa);
    mapa = null;
    montar(raiz, html`
      <section class="pagina tablero">
        <div class="tablero-cab">
          <p class="fecha-grande">${fechaLarga(d.hoy)}</p>
          <p class="tenue">Se actualiza cada minuto.</p>
        </div>
        <ul class="franja-estado">
          <li class="azul"><b class="num">${k.en_servicio}</b><span>trabajando ahora</span></li>
          <li><b class="num">${k.programados}</b><span>programados hoy</span></li>
          <li class="${k.retardos ? 'ambar' : ''}"><b class="num">${k.retardos}</b><span>${cuenta(k.retardos, 'retardo', 'retardos')}</span></li>
          <li class="${k.faltas ? 'rojo' : ''}"><b class="num">${k.faltas}</b><span>${cuenta(k.faltas, 'falta', 'faltas')}</span></li>
          <li class="${k.fuera_zona ? 'ambar' : ''}"><b class="num">${k.fuera_zona}</b><span>fuera de zona</span></li>
          <li class="${k.correcciones_pendientes ? 'violeta' : ''}"><a href="#/correcciones"><b class="num">${k.correcciones_pendientes}</b><span>${cuenta(k.correcciones_pendientes, 'corrección por revisar', 'correcciones por revisar')}</span></a></li>
        </ul>
        ${faltanDatos || k.sin_documentos ? html`<div class="banda-info" role="note">
        ${faltanDatos ? html`<p>
          Faltan datos que piden las disposiciones de la STPS para cada registro:
          ${[d.datos_faltantes.patron && html`el RFC o el registro patronal de la empresa (en <a class="enlace" href="#/configuracion">Configuración</a>)`,
            d.datos_faltantes.sin_curp && `la CURP de ${d.datos_faltantes.sin_curp === 1 ? '1 trabajador' : `${d.datos_faltantes.sin_curp} trabajadores`}`,
            d.datos_faltantes.sin_puesto && `el puesto de ${d.datos_faltantes.sin_puesto === 1 ? '1 trabajador' : `${d.datos_faltantes.sin_puesto} trabajadores`}`]
            .filter(Boolean).map((x, i, l) => html`${i ? (i === l.length - 1 ? ' y ' : ', ') : ''}${x}`)}.
          ${d.datos_faltantes.sin_curp || d.datos_faltantes.sin_puesto ? html`Complételos en <a class="enlace" href="#/empleados">Personal</a>.` : ''}</p>` : ''}
        ${k.sin_documentos ? html`<p>${k.sin_documentos === 1 ? '1 trabajador no ha aceptado el aviso de privacidad y el acuerdo de registro. Mientras no los acepte, no podrá registrar asistencia' : `${k.sin_documentos} trabajadores no han aceptado el aviso de privacidad y el acuerdo de registro. Mientras no los acepten, no podrán registrar asistencia`}: la aceptación es lo que da valor probatorio al registro.</p>` : ''}</div>` : ''}

        <div class="rejilla-tablero">
          <article class="panel">
            <header><h2>Trabajando ahora</h2></header>
            ${d.en_servicio.length ? html`<table class="tabla">
              <thead><tr><th>Trabajador</th><th>${etiqueta}</th><th>Entrada</th><th>Tiempo</th></tr></thead>
              <tbody>${d.en_servicio.map((f) => html`<tr>
                <td><b>${f.empleado_nombre}</b><small>${f.puesto || ''}</small></td>
                <td>${f.entrada?.centro || '—'}${f.entrada?.dentro_geocerca === 0 ? html` <span class="chip ambar">fuera</span>` : ''}</td>
                <td>${celdaHora(f.entrada)}</td>
                <td class="num">${transcurrido(f.entrada.utc)}</td></tr>`)}</tbody></table>`
              : vacio('Nadie tiene una jornada abierta en este momento.')}
          </article>

          <article class="panel">
            <header><h2>${plural(etiqueta)}</h2></header>
            <div class="mapa" id="mapa-tablero"></div>
          </article>

          <article class="panel">
            <header><h2>Requiere atención</h2></header>
            ${d.incidencias.length ? html`<ul class="lista-simple">${d.incidencias.map((f) => html`
              <li><div><b>${f.empleado_nombre}</b><small>${f.horario ? `Turno ${f.horario}` : 'Sin turno programado'}${f.entrada ? `, entró ${f.entrada.hora}` : ''}</small></div>
                <div class="chips">${f.incidencias.filter((i) => i !== 'corregida').map(etiquetaInc)}</div></li>`)}</ul>`
              : vacio('Sin incidencias por ahora.')}
            ${d.pendientes_hoy.length ? html`<h3 class="subtitulo">Turnos por iniciar</h3>
              <ul class="lista-simple">${d.pendientes_hoy.map((f) => html`<li><div><b>${f.empleado_nombre}</b><small>${f.horario}</small></div></li>`)}</ul>` : ''}
          </article>

          <article class="panel">
            <header><h2>Últimos registros</h2></header>
            ${d.ultimas.length ? html`<ol class="lista-recientes">${d.ultimas.map((c) => html`
              <li><span class="punto ${c.tipo}"></span><span><b>${c.nombre}</b> <span class="tenue">${c.tipo}</span></span>
                <span class="tenue">${c.centro || ''}</span><b class="num">${c.hora}</b>
                ${c.dentro_geocerca === 0 ? html`<span class="chip ambar">a ${metros(c.distancia_m)}</span>` : ''}</li>`)}</ol>`
              : vacio('Todavía no hay registros.')}
          </article>
        </div>
      </section>`);
    raiz.scrollTop = scroll;

    const el = $('#mapa-tablero', raiz);
    mapa = crearMapa(el);
    if (mapa && d.centros.length) {
      capa = L.featureGroup().addTo(mapa);
      for (const c of d.centros) {
        L.circle([c.lat, c.lng], { radius: c.radio_m, color: c.en_servicio ? '#18774e' : '#8592a0', weight: 1.5, fillOpacity: 0.12 }).addTo(capa);
        marcador(c.lat, c.lng, String(c.en_servicio), c.en_servicio ? 'activo' : '')
          .bindPopup(`<b>${esc(c.nombre)}</b><br>${esc(c.cliente || '')}<br>${c.en_servicio} trabajando de ${c.asignados} ${c.asignados === 1 ? 'asignado' : 'asignados'}`)
          .addTo(capa);
      }
      mapa.fitBounds(capa.getBounds().pad(0.3), { maxZoom: 15, animate: false });
    }
  }

  await cargar();
  const t = setInterval(() => cargar().catch(() => {}), 60000);
  return () => { clearInterval(t); quitarMapa(mapa); mapa = null; };
}
