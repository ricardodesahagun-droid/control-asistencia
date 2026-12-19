import { api, urlApi } from '../api.js';
import {
  html, montar, $, ico, aviso, dialogo, horas, metros, fechaCorta, fechaLarga, etiquetaInc, etiquetaEstado, celdaHora, hoyISO, vacio, descargar, NOMBRES_INC,
  nombreJustificacion,
} from '../ui.js';
import { elegirCorreccion, TIPO_CORR } from './comun.js';

const TIPOS = {
  jornadas: 'Jornadas por día',
  resumen: 'Resumen por trabajador',
  ficha: 'Ficha individual para la autoridad',
  checadas: 'Registros originales con ubicación',
  modificaciones: 'Correcciones realizadas',
};

function periodo(p) {
  const hoy = new Date();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (p === 'hoy') return [iso(hoy), iso(hoy)];
  if (p === 'semana') { const d = new Date(hoy); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return [iso(d), iso(hoy)]; }
  if (p === 'quincena') { const d = new Date(hoy); d.setDate(hoy.getDate() <= 15 ? 1 : 16); return [iso(d), iso(hoy)]; }
  if (p === 'mes') return [iso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), iso(hoy)];
  if (p === 'mes_anterior') return [iso(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)), iso(new Date(hoy.getFullYear(), hoy.getMonth(), 0))];
  return null;
}

/** Horas extra (dobles y triples) y tiempo trabajado en día de descanso de una jornada */
export function detalleExtra(x) {
  return html`${x.descanso_laborado_min ? html`<small>día de descanso ${horas(x.descanso_laborado_min)}</small>` : ''}${x.extra_min
    ? html`<small>extra ${horas(x.extra_min)}${x.extra_triples_min ? `, triples ${horas(x.extra_triples_min)}` : ''}</small>` : ''}${x.extra_fuera_ley_min
    ? html`<small class="rojo-txt">sobre el máximo legal ${horas(x.extra_fuera_ley_min)}</small>` : ''}`;
}

/** Tramos de una jornada con varias entradas y salidas (comida, turno partido) */
export function detalleTramos(x, { conDescanso = true } = {}) {
  if (!x.tramos || x.tramos.length < 2) return x.descanso_programado ? html`<small class="tenue">comida según horario${conDescanso ? `: ${x.descanso_min} min` : ''}</small>` : '';
  return html`<small class="tenue">${x.tramos.map((t) => `${t.entrada?.hora ?? '¿?'} a ${t.salida?.hora ?? '¿?'}`).join(', ')}${conDescanso && x.descanso_min ? `; descanso ${horas(x.descanso_min)}` : ''}</small>`;
}

export async function mostrar(raiz, { estado }) {
  const etiqueta = estado.empresa.etiqueta_centro;
  const veFotos = ['admin', 'rrhh'].includes(estado.usuario.rol);
  const [empleados, centros] = await Promise.all([api('/empleados'), api('/centros')]);
  const preEmpleado = sessionStorage.getItem('reporte-empleado');
  sessionStorage.removeItem('reporte-empleado');
  const f = { tipo: preEmpleado ? 'ficha' : 'jornadas', desde: hoyISO(-6), hasta: hoyISO(), empleado_id: preEmpleado || '', centro_id: '', incidencia: '', incluir_bajas: '' };
  if (preEmpleado) [f.desde, f.hasta] = periodo('mes');

  montar(raiz, html`
    <section class="pagina reportes">
      <form class="panel filtros-reporte no-imprimir" id="filtros">
        <label class="tipo-reporte">Reporte <select name="tipo">${Object.entries(TIPOS).map(([k, v]) => html`<option value="${k}" ${k === f.tipo ? 'selected' : ''}>${v}</option>`)}</select></label>
        <div class="periodos">${[['hoy', 'Hoy'], ['semana', 'Esta semana'], ['quincena', 'Quincena'], ['mes', 'Este mes'], ['mes_anterior', 'Mes anterior']]
          .map(([k, t]) => html`<button type="button" class="chip-boton" data-periodo="${k}">${t}</button>`)}</div>
        <label>Desde <input type="date" name="desde" value="${f.desde}" required></label>
        <label>Hasta <input type="date" name="hasta" value="${f.hasta}" required></label>
        <label>Trabajador <select name="empleado_id"><option value="">Todos</option>
          ${empleados.map((e) => html`<option value="${e.id}" ${String(e.id) === f.empleado_id ? 'selected' : ''}>${e.nombre} (${e.numero})${e.activo ? '' : ', baja'}</option>`)}</select></label>
        <label>${etiqueta} <select name="centro_id"><option value="">Todos</option>${centros.map((c) => html`<option value="${c.id}">${c.nombre}</option>`)}</select></label>
        <label data-solo="jornadas">Incidencia <select name="incidencia"><option value="">Todas</option>
          ${['retardo', 'falta', 'omision_entrada', 'omision_salida', 'horas_extra', 'jornada_excedida', 'fuera_geocerca', 'sin_ubicacion', 'corregida', 'contingencia', 'justificada']
            .map((k) => html`<option value="${k}">${NOMBRES_INC[k] || 'Justificada'}</option>`)}</select></label>
        <label class="casilla"><input type="checkbox" name="incluir_bajas" value="1"> Incluir bajas</label>
        <div class="acciones-reporte">
          <button class="btn primario">Generar</button>
          <button type="button" class="btn secundario" data-csv>${ico('descarga')}Excel (CSV)</button>
          <button type="button" class="btn secundario" data-json title="Formato JSON, para entregar a la autoridad o a otro sistema">${ico('descarga')}JSON</button>
          <button type="button" class="btn secundario" data-imprimir>${ico('imprimir')}Imprimir o PDF</button>
        </div>
      </form>
      <div id="resultado"></div>
    </section>`);

  const form = $('#filtros', raiz);
  const res = $('#resultado', raiz);
  const leer = () => {
    const d = Object.fromEntries(new FormData(form));
    Object.assign(f, { ...d, incluir_bajas: d.incluir_bajas ? '1' : '' });
    form.querySelectorAll('[data-solo]').forEach((x) => { x.hidden = x.dataset.solo !== f.tipo; });
  };
  const consulta = () => ({ desde: f.desde, hasta: f.hasta, empleado_id: f.empleado_id, centro_id: f.centro_id, incluir_bajas: f.incluir_bajas, incidencia: f.tipo === 'jornadas' ? f.incidencia : '' });
  const rutaApi = () => ({ jornadas: '/reportes/jornadas', ficha: '/reportes/jornadas', resumen: '/reportes/resumen', checadas: '/reportes/checadas', modificaciones: '/reportes/modificaciones' })[f.tipo];

  async function generar() {
    leer();
    if (f.tipo === 'ficha' && !f.empleado_id) {
      montar(res, vacio('Elija un trabajador para generar su ficha individual.'));
      return;
    }
    montar(res, html`<div class="cargando"></div>`);
    try {
      const d = await api(rutaApi(), { consulta: consulta() });
      ({ jornadas: pintarJornadas, ficha: pintarFicha, resumen: pintarResumen, checadas: pintarChecadas, modificaciones: pintarModificaciones })[f.tipo](d);
    } catch (e) {
      montar(res, html`<div class="error-carga">${ico('alerta')}<p>${e.message}</p></div>`);
    }
  }

  const encabezadoImpresion = (titulo) => html`
    <header class="solo-impresion encabezado-reporte">
      <div><b>${estado.empresa.nombre}</b><span>${titulo}</span></div>
      <div><span>Periodo: ${fechaLarga(f.desde)} al ${fechaLarga(f.hasta)}</span><span>Zona horaria: ${estado.empresa.zona_horaria}</span>
        <span>Generado: ${new Date().toLocaleString('es-MX')} por ${estado.usuario.nombre}</span></div>
    </header>`;

  function pintarJornadas(d) {
    montar(res, html`${encabezadoImpresion(TIPOS.jornadas)}
      <p class="tenue contador">${d.filas.length} registros diarios</p>
      ${d.filas.length ? html`<div class="tabla-cont"><table class="tabla compacta">
        <thead><tr><th>Fecha</th><th>Trabajador</th><th>Horario</th><th>Entrada</th><th>Salida</th><th>Tiempo</th><th>Estado</th><th>Incidencias</th><th class="no-imprimir"></th></tr></thead>
        <tbody>${d.filas.map((x, i) => html`<tr>
          <td>${fechaCorta(x.fecha)}</td>
          <td class="col-nombre"><b>${x.empleado_nombre}</b><small>${x.empleado_numero}</small></td>
          <td>${x.horario || html`<span class="tenue">—</span>`}</td>
          <td>${celdaHora(x.entrada)}${x.entrada?.centro ? html`<small>${x.entrada.centro}</small>` : ''}</td>
          <td>${celdaHora(x.salida)}${x.salida?.fecha && x.salida.fecha !== x.fecha ? html`<small>${fechaCorta(x.salida.fecha)}</small>` : ''}</td>
          <td class="num">${horas(x.minutos)}${detalleExtra(x)}${detalleTramos(x)}</td>
          <td>${etiquetaEstado(x.estado)}</td>
          <td><div class="chips">${x.incidencias.map(etiquetaInc)}</div></td>
          <td class="no-imprimir"><button class="btn-texto" data-corregir="${i}">Corregir</button></td>
        </tr>`)}</tbody></table></div>` : vacio('No hay jornadas con estos filtros.')}`);
    res.querySelectorAll('[data-corregir]').forEach((b) => b.addEventListener('click', () => corregir(d.filas[Number(b.dataset.corregir)])));
  }

  async function corregir(fila) {
    if (await elegirCorreccion(fila, { empleadoId: fila.empleado_id, titulo: `${fila.empleado_nombre}, ${fechaCorta(fila.fecha)}`, staff: true })) generar();
  }

  function pintarFicha(d) {
    const emp = empleados.find((e) => String(e.id) === f.empleado_id);
    const filas = d.filas.filter((x) => x.empleado_id === emp.id);
    const total = filas.reduce((s, x) => s + (x.minutos || 0), 0);
    const suma = (campo) => filas.reduce((s, x) => s + (x[campo] || 0), 0);
    const ordinarias = suma('ordinarias_min');
    const dobles = suma('extra_dobles_min');
    const triples = suma('extra_triples_min');
    const descansoTrab = suma('descanso_laborado_min');
    const domingos = new Set(filas.filter((x) => x.prima_dominical).map((x) => x.fecha)).size;
    const fueraLey = suma('extra_fuera_ley_min');
    const mas12 = new Set(filas.filter((x) => x.incidencias.includes('mas_12h')).map((x) => x.fecha)).size;
    const p = d.patron || {};
    const cuenta = (i) => filas.filter((x) => x.incidencias.includes(i)).length;
    montar(res, html`
      <article class="ficha hoja">
        <header class="ficha-cab">
          <div>${estado.empresa.logo ? html`<img src="${estado.empresa.logo}" alt="">` : ''}<div><b>${p.nombre || estado.empresa.nombre}</b>
            ${p.rfc ? html`<span>RFC ${p.rfc}</span>` : ''}${p.registro_patronal ? html`<span>Registro patronal ${p.registro_patronal}</span>` : ''}
            <span>Registro electrónico de jornada, artículo 132 fracción XXXIV de la Ley Federal del Trabajo</span></div></div>
          <div class="ficha-meta"><span>Generado el ${new Date().toLocaleString('es-MX')}</span><span>Zona horaria ${estado.empresa.zona_horaria}</span></div>
        </header>
        <dl class="ficha-datos">
          <div><dt>Trabajador</dt><dd>${emp.nombre}</dd></div>
          <div><dt>Número</dt><dd>${emp.numero}</dd></div>
          ${'curp' in emp ? html`<div><dt>CURP</dt><dd>${emp.curp || '—'}</dd></div>` : ''}
          <div><dt>Puesto</dt><dd>${emp.puesto || '—'}</dd></div>
          <div><dt>${etiqueta}</dt><dd>${emp.centro_nombre || '—'}</dd></div>
          <div><dt>Turno</dt><dd>${emp.turno_nombre || '—'}</dd></div>
          <div><dt>Periodo</dt><dd>${fechaLarga(f.desde)} al ${fechaLarga(f.hasta)}</dd></div>
        </dl>
        <div class="ficha-totales">
          <div><b class="num">${horas(total)}</b><span>tiempo trabajado</span></div>
          <div><b class="num">${horas(ordinarias)}</b><span>horas ordinarias</span></div>
          <div><b class="num">${horas(dobles)}</b><span>horas extra dobles</span></div>
          <div><b class="num">${horas(triples)}</b><span>horas extra triples</span></div>
          ${descansoTrab ? html`<div><b class="num">${horas(descansoTrab)}</b><span>en días de descanso</span></div>` : ''}
          ${domingos ? html`<div><b class="num">${domingos}</b><span>domingos con prima dominical</span></div>` : ''}
          ${fueraLey ? html`<div><b class="num">${horas(fueraLey)}</b><span>extra sobre el máximo legal</span></div>` : ''}
          ${mas12 ? html`<div><b class="num">${mas12}</b><span>días de más de 12 h</span></div>` : ''}
          <div><b class="num">${new Set(filas.filter((x) => x.tramos?.length).map((x) => x.fecha)).size}</b><span>días trabajados</span></div>
          <div><b class="num">${cuenta('retardo')}</b><span>retardos</span></div>
          <div><b class="num">${cuenta('falta')}</b><span>faltas</span></div>
        </div>
        ${filas.length ? html`<div class="tabla-cont"><table class="tabla compacta ficha-tabla">
          <thead><tr><th>Fecha</th><th>Horario asignado</th><th>Inicio registrado</th><th>Fin registrado</th><th>Descanso</th><th>Ordinarias</th><th>Descanso trabajado</th><th>Extra dobles</th><th>Extra triples</th><th>Incidencias</th></tr></thead>
          <tbody>${filas.map((x) => html`<tr>
            <td>${fechaLarga(x.fecha)}</td><td>${x.horario || 'Sin programación'}</td>
            <td>${celdaHora(x.entrada)}</td>
            <td>${celdaHora(x.salida)}${x.salida?.fecha && x.salida.fecha !== x.fecha ? html`<small>${fechaCorta(x.salida.fecha)}</small>` : ''}</td>
            <td class="num">${x.descanso_min ? horas(x.descanso_min) : '—'}${detalleTramos(x, { conDescanso: false })}</td>
            <td class="num">${horas(x.ordinarias_min)}</td>
            <td class="num">${x.descanso_laborado_min ? horas(x.descanso_laborado_min) : '—'}</td>
            <td class="num">${x.extra_dobles_min ? horas(x.extra_dobles_min) : '—'}</td>
            <td class="num">${x.extra_triples_min ? horas(x.extra_triples_min) : '—'}</td>
            <td>${x.incidencias.length ? x.incidencias.map((i) => (i.startsWith('justificada:') ? `Justificada (${nombreJustificacion(i.split(':')[1])})` : NOMBRES_INC[i])).join(', ') : 'Ninguna'}</td>
          </tr>`)}</tbody></table></div>` : vacio('Sin registros en el periodo.')}
        <p class="ficha-nota">Horas ordinarias y extra según el horario asignado; el descanso (comida) no cuenta como jornada. Por semana (lunes a domingo): las horas ordinarias que pasan de la jornada máxima del año (48 h en 2026, 46 en 2027, 44 en 2028, 42 en 2029 y 40 desde 2030) cuentan como extra; de las horas extra, las primeras se pagan dobles (9 en 2026 y 2027, 10 en 2028, 11 en 2029 y 12 desde 2030) y hasta 4 más, triples; lo que pasa de ahí excede el máximo legal (arts. 59, 66 y 68 LFT y transitorios del decreto del 1 de mayo de 2026). La jornada ordinaria más la extra no puede pasar de 12 h en un día. Las horas trabajadas en un día de descanso, hasta la duración de la jornada normal, se pagan al doble, además del salario que corresponde por el descanso (art. 73), y lo que pasa de ahí cuenta como extra. El domingo trabajado como día normal genera prima dominical de al menos 25 % (art. 71); si el domingo era su día de descanso, se paga como descanso trabajado y no se marca la prima, aunque la empresa puede pagarla también si así lo decide. Las horas tachadas son el valor original de un registro corregido. El detalle de cada corrección (quién la pidió, quién la autorizó y el motivo) está en el reporte de correcciones realizadas. Los registros originales no pueden borrarse ni modificarse.</p>
        <footer class="firmas"><div><span></span>Firma del trabajador</div><div><span></span>Firma de Recursos Humanos</div></footer>
      </article>`);
  }

  function pintarResumen(d) {
    montar(res, html`${encabezadoImpresion(TIPOS.resumen)}
      ${d.resumen.length ? html`<div class="tabla-cont"><table class="tabla compacta">
        <thead><tr><th>Trabajador</th><th>${etiqueta}</th><th>Días prog.</th><th>Días trab.</th><th>Trabajado</th><th>Ordinarias</th><th>Extra dobles</th><th>Extra triples</th><th>Sobre el máximo legal</th><th>Días de más de 12 h</th><th>Días de descanso trab.</th><th>Domingos con prima</th><th>Retardos</th><th>Faltas</th><th>Justif.</th><th>Omisiones</th><th>Fuera de zona</th><th>Excedidas</th></tr></thead>
        <tbody>${d.resumen.map((x) => html`<tr>
          <td><b>${x.nombre}</b><small>${x.numero}${x.puesto ? `, ${x.puesto}` : ''}</small></td><td>${x.centro || '—'}</td>
          <td class="num">${x.dias_programados}</td><td class="num">${x.dias_trabajados}</td><td class="num">${horas(x.minutos)}</td><td class="num">${horas(x.minutos_ordinarios)}</td>
          <td class="num ${x.minutos_extra_dobles ? 'resalta' : ''}">${horas(x.minutos_extra_dobles)}</td>
          <td class="num ${x.minutos_extra_triples ? 'resalta' : ''}">${horas(x.minutos_extra_triples)}</td>
          <td class="num ${x.minutos_extra_sobre_maximo ? 'rojo-txt' : ''}">${horas(x.minutos_extra_sobre_maximo)}</td>
          <td class="num ${x.dias_mas_12h ? 'rojo-txt' : ''}">${x.dias_mas_12h}</td>
          <td class="num">${x.dias_descanso_trabajados}${x.minutos_descanso_trabajado ? html`<small>${horas(x.minutos_descanso_trabajado)}</small>` : ''}</td>
          <td class="num">${x.domingos_prima}</td>
          <td class="num ${x.retardos ? 'ambar-txt' : ''}">${x.retardos}</td><td class="num ${x.faltas ? 'rojo-txt' : ''}">${x.faltas}</td>
          <td class="num">${x.justificadas}</td><td class="num ${x.omisiones ? 'rojo-txt' : ''}">${x.omisiones}</td>
          <td class="num ${x.fuera_zona ? 'ambar-txt' : ''}">${x.fuera_zona}</td><td class="num ${x.excedidas ? 'rojo-txt' : ''}">${x.excedidas}</td>
        </tr>`)}</tbody></table></div>` : vacio('Sin datos.')}`);
  }

  function pintarChecadas(d) {
    montar(res, html`${encabezadoImpresion(TIPOS.checadas)}
      <p class="tenue contador">${d.filas.length} registros. Cada uno tiene un sello (hash) encadenado que permite comprobar que no fue alterado.</p>
      ${d.filas.length ? html`<div class="tabla-cont"><table class="tabla compacta">
        <thead><tr><th>Folio</th><th>Fecha y hora</th><th>Trabajador</th><th>Tipo</th><th>Lugar</th><th>Ubicación</th><th>Precisión</th><th>Origen</th><th>Identidad</th><th>Sello</th></tr></thead>
        <tbody>${d.filas.map((c) => html`<tr>
          <td class="num">${c.id}</td><td class="num">${c.local}</td><td><b>${c.nombre}</b><small>${c.numero}</small></td><td>${c.tipo}</td>
          <td>${c.centro || '—'}${c.dentro_geocerca === 0 ? html`<small class="ambar-txt">fuera, a ${metros(c.distancia_m)}</small>` : ''}</td>
          <td>${c.lat != null ? html`<a class="enlace" href="https://www.openstreetmap.org/?mlat=${c.lat}&mlon=${c.lng}#map=18/${c.lat}/${c.lng}" target="_blank" rel="noopener noreferrer">${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}</a>` : c.lugar === 'domicilio' ? html`<span class="tenue">Domicilio (reservado)</span>` : '—'}</td>
          <td class="num">${c.precision_m != null ? `±${Math.round(c.precision_m)} m` : '—'}</td>
          <td>${c.origen === 'correccion' ? html`<span class="chip violeta">manual</span><small>${c.registrado_por_nombre}</small>` : 'celular'}
            ${c.contingencia ? html`<span class="chip gris" title="Guardado en el celular sin conexión">sin conexión</span><small>celular: ${c.dispositivo_local?.slice(11) || '—'}; llegó ${c.recibido_local || '—'}</small>` : ''}
            ${c.lat == null && c.origen !== 'correccion' && c.lugar !== 'domicilio' ? html`<small class="tenue">sin ubicación</small>` : ''}${c.correccion ? html`<small>${c.correccion.replace('aprobada:', 'corrección ')}</small>` : ''}</td>
          <td>${c.verificacion?.includes('llave') ? html`<span class="chip verde" title="Confirmado con la huella, el rostro o el PIN del celular">${ico('llave')} llave</span>` : ''}
            ${c.verificacion?.includes('selfie') ? (c.tiene_selfie && veFotos ? html`<button type="button" class="btn-texto" data-selfie="${c.id}">${ico('camara')} foto</button>`
              : html`<small class="tenue">${c.tiene_selfie ? 'con foto' : 'foto borrada'}</small>`) : ''}
            ${!c.verificacion ? html`<span class="tenue">—</span>` : ''}</td>
          <td class="hash" title="${c.hash}">${c.hash.slice(0, 12)}</td>
        </tr>`)}</tbody></table></div>` : vacio('Sin registros en el periodo.')}`);
    res.querySelectorAll('[data-selfie]').forEach((b) => b.addEventListener('click', () => {
      const c = d.filas.find((x) => String(x.id) === b.dataset.selfie);
      dialogo({
        titulo: `Fotografía del folio ${c.id}`,
        cuerpo: html`<img class="selfie-grande" src="/api/checadas/${c.id}/selfie" alt="Fotografía del registro de ${c.nombre}">
          <p><b>${c.nombre}</b> · ${c.tipo} · ${c.local}</p>
          <p class="nota">Esta consulta queda registrada en la bitácora.</p>`,
        acciones: [{ texto: 'Cerrar', valor: 'null', clase: 'secundario' }],
      });
    }));
  }

  function pintarModificaciones(d) {
    montar(res, html`${encabezadoImpresion(TIPOS.modificaciones)}
      ${d.filas.length ? html`<div class="tabla-cont"><table class="tabla compacta">
        <thead><tr><th>Folio</th><th>Trabajador</th><th>Tipo</th><th>Original</th><th>Nuevo</th><th>Motivo</th><th>Solicitó</th><th>Resolvió</th><th>Estatus</th></tr></thead>
        <tbody>${d.filas.map((r) => html`<tr>
          <td class="num">${r.id}</td><td><b>${r.nombre}</b><small>${r.numero}</small></td><td>${TIPO_CORR[r.tipo]} ${r.tipo_checada || ''}</td>
          <td class="num">${r.original_local || '—'}</td><td class="num">${r.nuevo_local || '—'}</td><td>${r.motivo}</td>
          <td>${r.solicitante}<small>${r.solicitado_local}</small></td><td>${r.autorizo || '—'}<small>${r.resuelto_local || ''}</small>${r.comentario ? html`<small>${r.comentario}</small>` : ''}</td>
          <td>${r.estatus}</td></tr>`)}</tbody></table></div>` : vacio('No hubo correcciones en el periodo.')}`);
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); if (form.reportValidity()) generar(); });
  form.addEventListener('change', (e) => { if (e.target.name === 'tipo') generar(); });
  form.querySelectorAll('[data-periodo]').forEach((b) => b.addEventListener('click', () => {
    const [a, z] = periodo(b.dataset.periodo);
    form.desde.value = a; form.hasta.value = z;
    generar();
  }));
  $('[data-csv]', raiz).addEventListener('click', () => {
    leer();
    descargar(urlApi(rutaApi(), { ...consulta(), formato: 'csv' }));
  });
  $('[data-json]', raiz).addEventListener('click', () => {
    leer();
    const ruta = ['jornadas', 'ficha'].includes(f.tipo) ? '/reportes/jornadas' : f.tipo === 'checadas' ? '/reportes/checadas' : null;
    if (!ruta) return aviso('El formato JSON está disponible para las jornadas, la ficha individual y los registros originales.', 'info');
    descargar(urlApi(ruta, { ...consulta(), formato: 'json' }));
  });
  $('[data-imprimir]', raiz).addEventListener('click', () => window.print());

  await generar();
}
