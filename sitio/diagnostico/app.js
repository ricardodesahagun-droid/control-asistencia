// Interfaz del diagnóstico. Los cálculos están en calculos.js; aquí solo se captura y se muestra.
import {
  ANIOS, DIAS, PRIMA_DOMINICAL, JORNADA_SEMANAL_H, EXTRA_TRIPLE_H, RANGO_EXENTO,
  limitesDelAnio, hoyMexico, diagnosticarCentro, calcularPuesto, extraPorAnio, totales, enlaceKit,
} from './calculos.js';

const $ = (s, raiz = document) => raiz.querySelector(s);
const CLAVE = 'jl-diagnostico';
const INICIALES = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pesos = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const numero = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 2 });
const dinero = (x) => pesos.format(x);
const horas = (min) => `${numero.format(min / 60)} h`;
const fechaLarga = (iso) => new Intl.DateTimeFormat('es-MX', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(iso + 'T12:00:00Z'));
const diasTexto = (n) => (n === 1 ? '1 día' : `${numero.format(n)} días`);
const listaDias = (idx) => {
  const n = idx.map((i) => DIAS[i].toLowerCase());
  return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} y ${n.at(-1)}`;
};

let siguienteId = 1;
const nuevoCentro = () => ({ id: siguienteId++, nombre: '', personas: '' });
const nuevoPuesto = () => ({
  id: siguienteId++, nombre: '', personas: '', salario: '', porDia: false,
  trabaja: [true, true, true, true, true, false, false],
  comun: { entrada: '09:00', salida: '18:00', comida: 60 },
  detalle: Array.from({ length: 7 }, () => ({ entrada: '09:00', salida: '18:00', comida: 60 })),
});

const hoy = hoyMexico();
const anioActual = Number(hoy.slice(0, 4));
let estado = cargar() || {
  paso: 1,
  anio: Math.min(2030, Math.max(2027, anioActual)),
  centros: [nuevoCentro()],
  puestos: [nuevoPuesto()],
};

function cargar() {
  try {
    const e = JSON.parse(sessionStorage.getItem(CLAVE));
    if (!e || !Array.isArray(e.centros) || !Array.isArray(e.puestos)) return null;
    siguienteId = Math.max(0, ...e.centros.map((c) => c.id), ...e.puestos.map((p) => p.id)) + 1;
    return e;
  } catch { return null; }
}
function guardar() {
  try { sessionStorage.setItem(CLAVE, JSON.stringify(estado)); } catch { /* modo privado: no pasa nada */ }
}

const entero = (v) => (/^\d+$/.test(String(v).trim()) ? Number(v) : NaN);
/** El puesto como lo espera calculos.js */
function aCalculo(p) {
  return {
    personas: entero(p.personas),
    salarioDiario: Number(String(p.salario).replace(/,/g, '')) || 0,
    dias: p.trabaja.map((t, i) => ({ trabaja: t, ...(p.porDia ? p.detalle[i] : p.comun) })),
  };
}

/* ---------- Paso 1: centros ---------- */

function htmlCentro(c, i) {
  return `<div class="ficha" data-centro="${c.id}">
    <div class="ficha-cabeza"><h3>Centro ${i + 1}</h3>
      ${estado.centros.length > 1 ? `<button type="button" class="boton-texto" data-accion="quitar-centro">Quitar</button>` : ''}</div>
    <div class="campos dos">
      <label class="campo">Nombre <small>(opcional)</small>
        <input type="text" data-campo="nombre" value="${esc(c.nombre)}" placeholder="Ej. Planta Querétaro" maxlength="80"></label>
      <label class="campo">Personas que trabajan ahí
        <input type="number" data-campo="personas" value="${esc(c.personas)}" inputmode="numeric" min="1" step="1" placeholder="Ej. 35"></label>
    </div>
    <p class="veredicto" data-salida aria-live="polite"></p>
  </div>`;
}

function veredictoCentro(c) {
  const d = diagnosticarCentro(entero(c.personas), hoy);
  if (!d.valido) return { clase: 'neutro', html: 'Escribe cuántas personas trabajan en este centro (un número entero de 1 o más).' };
  if (!d.obligado) return { clase: 'info', html: `<strong>No está obligado</strong> (${RANGO_EXENTO} personas). Puede llevar el registro electrónico de forma voluntaria.` };
  if (d.vigente) return { clase: 'alerta', html: `<strong>Obligado desde el ${fechaLarga(d.fecha)}.</strong> La obligación ya está en vigor.` };
  return { clase: 'alerta', html: `<strong>Obligado desde el ${fechaLarga(d.fecha)}.</strong> Faltan ${diasTexto(d.dias)}.` };
}

function pintarCentros() {
  $('#centros').innerHTML = estado.centros.map(htmlCentro).join('');
  estado.centros.forEach(actualizarCentro);
}
function actualizarCentro(c) {
  const ficha = $(`[data-centro="${c.id}"]`);
  if (!ficha) return;
  const v = veredictoCentro(c);
  const salida = $('[data-salida]', ficha);
  salida.className = `veredicto ${v.clase}`;
  salida.innerHTML = v.html;
  const campo = $('[data-campo="personas"]', ficha);
  const n = entero(c.personas);
  campo.setAttribute('aria-invalid', String(c.personas !== '' && (Number.isNaN(n) || n === 0)));
}

function pintarAclaracion() {
  const lista = ANIOS.map((a) => `${JORNADA_SEMANAL_H[a]} h en ${a}`);
  $('#aclaracion-limite').innerHTML = `<p><strong>El tamaño solo cambia la fecha del registro electrónico.</strong>
    La reducción gradual del límite semanal aplica a todos los centros sin importar su tamaño: ${lista.slice(0, -1).join(', ')} y ${lista.at(-1)}.
    Por eso el paso 2 sirve aunque tu centro no esté obligado al registro.</p>`;
}

/* ---------- Paso 2: puestos ---------- */

function htmlHorario(p) {
  if (!p.porDia) {
    return `<div class="horario">
      <label class="campo">Entrada<input type="time" data-comun="entrada" value="${esc(p.comun.entrada)}"></label>
      <label class="campo">Salida<input type="time" data-comun="salida" value="${esc(p.comun.salida)}"></label>
      <label class="campo">Comida <small>(min)</small><input type="number" data-comun="comida" value="${esc(p.comun.comida)}" inputmode="numeric" min="0" step="5"></label>
    </div>`;
  }
  const filas = p.trabaja.map((t, i) => (!t ? '' : `<div class="fila">
      <span>${DIAS[i]}</span>
      <label class="campo">Entrada<input type="time" data-dia="${i}" data-campo-dia="entrada" value="${esc(p.detalle[i].entrada)}"></label>
      <label class="campo">Salida<input type="time" data-dia="${i}" data-campo-dia="salida" value="${esc(p.detalle[i].salida)}"></label>
      <label class="campo">Comida (min)<input type="number" data-dia="${i}" data-campo-dia="comida" value="${esc(p.detalle[i].comida)}" inputmode="numeric" min="0" step="5"></label>
    </div>`)).join('');
  return `<div class="por-dia">${filas || '<p class="nota">Marca los días que trabaja.</p>'}</div>`;
}

function htmlPuesto(p, i) {
  const chips = p.trabaja.map((t, d) => `<label class="chip"><input type="checkbox" data-trabaja="${d}" ${t ? 'checked' : ''} aria-label="${DIAS[d]}"><span aria-hidden="true">${INICIALES[d]}</span></label>`).join('');
  return `<div class="ficha" data-puesto="${p.id}">
    <div class="ficha-cabeza"><h3>Puesto ${i + 1}</h3>
      ${estado.puestos.length > 1 ? `<button type="button" class="boton-texto" data-accion="quitar-puesto">Quitar</button>` : ''}</div>
    <div class="campos tres">
      <label class="campo">Puesto<input type="text" data-campo="nombre" value="${esc(p.nombre)}" placeholder="Ej. Operador de producción" maxlength="80"></label>
      <label class="campo">Personas<input type="number" data-campo="personas" value="${esc(p.personas)}" inputmode="numeric" min="1" step="1" placeholder="1"></label>
      <label class="campo">Salario diario
        <span class="con-signo"><span aria-hidden="true">$</span><input type="number" data-campo="salario" value="${esc(p.salario)}" inputmode="decimal" min="0" step="0.01" placeholder="Ej. 450"></span></label>
    </div>
    <fieldset style="margin-top: .9rem"><legend>Días que trabaja</legend><div class="dias">${chips}</div></fieldset>
    <label class="casilla"><input type="checkbox" data-accion="por-dia" ${p.porDia ? 'checked' : ''}> Cada día tiene un horario distinto</label>
    <div data-horario>${htmlHorario(p)}</div>
    <p class="veredicto" data-salida aria-live="polite"></p>
  </div>`;
}

function pintarPuestos() {
  $('#puestos').innerHTML = estado.puestos.map(htmlPuesto).join('');
  estado.puestos.forEach(actualizarPuesto);
}

function veredictoPuesto(p) {
  const r = calcularPuesto(aCalculo(p), estado.anio);
  const lim = r.limites.jornada_semanal_h;
  if (r.errores.length) return { clase: 'neutro', html: `Revisa el horario de ${listaDias(r.errores)}: la salida debe dar una jornada mayor que la comida.` };
  if (!r.dias_trabajados) return { clase: 'neutro', html: 'Marca los días que trabaja y su horario.' };
  const base = `${horas(r.semana_min)} a la semana. En ${estado.anio} el límite es de ${lim} h.`;
  if (!r.extra_min) {
    return { clase: 'ok', html: `<strong>No pasa del límite.</strong> ${base}${r.trabaja_domingo && r.costo ? ` Prima dominical: ${dinero(r.costo.persona.prima)} por persona a la semana.` : ''}` };
  }
  let html = `<strong>Pasa del límite por ${horas(r.extra_min)}</strong>: ${horas(r.dobles_min)} dobles${r.triples_min ? ` y ${horas(r.triples_min)} triples` : ''}. ${base}`;
  if (r.fuera_de_ley_min) html += ` <strong>${horas(r.fuera_de_ley_min)} pasan del máximo legal de horas extra.</strong>`;
  if (r.costo) html += ` Costo estimado: ${dinero(r.costo.persona.total)} por persona a la semana.`;
  else html += ' Escribe el salario diario para estimar el costo.';
  return { clase: 'alerta', html };
}

function actualizarPuesto(p) {
  const ficha = $(`[data-puesto="${p.id}"]`);
  if (!ficha) return;
  const v = veredictoPuesto(p);
  const salida = $('[data-salida]', ficha);
  salida.className = `veredicto ${v.clase}`;
  salida.innerHTML = v.html;
}

function pintarAnios() {
  $('#anio').innerHTML = ANIOS.map((a) => `<option value="${a}" ${a === estado.anio ? 'selected' : ''}>${a}: ${JORNADA_SEMANAL_H[a]} horas a la semana</option>`).join('');
}

/* ---------- Paso 3: resultado ---------- */

function resumenHorario(p) {
  const c = aCalculo(p);
  const grupos = new Map();
  c.dias.forEach((d, i) => {
    if (!d.trabaja) return;
    const clave = `${d.entrada} a ${d.salida}${Number(d.comida) ? `, ${numero.format(Number(d.comida))} min de comida` : ''}`;
    grupos.set(clave, [...(grupos.get(clave) || []), i]);
  });
  return [...grupos].map(([h, dias]) => `${listaDias(dias)}: ${h}`).map((t) => t.charAt(0).toUpperCase() + t.slice(1)).join('. ');
}

function htmlCentrosResultado() {
  const filas = estado.centros
    .map((c, i) => ({ c, i, d: diagnosticarCentro(entero(c.personas), hoy) }))
    .filter((x) => x.d.valido)
    .sort((a, b) => (a.d.fecha || '9999').localeCompare(b.d.fecha || '9999'));
  if (!filas.length) return '<p class="vacio">No capturaste centros de trabajo.</p>';
  const cuerpo = filas.map(({ c, i, d }) => `<tr>
      <td>${esc(c.nombre.trim() || `Centro ${i + 1}`)}</td>
      <td class="num" data-col="Personas">${numero.format(entero(c.personas))}</td>
      <td data-col="Obligado desde">${d.obligado ? fechaLarga(d.fecha) : 'No obligado'}</td>
      <td class="num" data-col="Faltan">${!d.obligado ? '—' : d.vigente ? 'Ya en vigor' : diasTexto(d.dias)}</td>
    </tr>`).join('');
  return `<table class="tabla centros">
      <thead><tr><th>Centro</th><th class="num">Personas</th><th>Obligado desde</th><th class="num">Faltan</th></tr></thead>
      <tbody>${cuerpo}</tbody></table>
    <p class="nota" style="margin-top: .75rem">Días contados desde el ${fechaLarga(hoy)}. Los centros de ${RANGO_EXENTO} personas no están obligados, pero pueden llevar el registro de forma voluntaria.
    Algunas actividades y puestos quedan exceptuados del registro electrónico (por ejemplo, autotransporte, vendedores fuera del establecimiento y personal de confianza); los límites de jornada sí les aplican.</p>`;
}

function htmlAlertas(r) {
  const a = [];
  if (r.alertas.fuera_de_ley) a.push(`${horas(r.fuera_de_ley_min)} pasan del máximo legal de horas extra a la semana (${r.limites.extra_doble_h} dobles y ${EXTRA_TRIPLE_H} triples). Se calculan al triple, pero no están permitidas.`);
  if (r.alertas.dias_mas_12h.length) a.push(`Más de 12 horas el ${listaDias(r.alertas.dias_mas_12h)}: la jornada ordinaria más la extra no puede pasar de 12 horas en un día.`);
  if (r.alertas.dias_extra_mas_4h.length) a.push(`Más de 4 horas extra el ${listaDias(r.alertas.dias_extra_mas_4h)}: el máximo es de 4 horas extra al día.`);
  if (r.alertas.extra_mas_4_dias) a.push('Horas extra en más de 4 días de la semana: el máximo es de 4 días.');
  if (r.alertas.sin_descanso) a.push('No tiene día de descanso: corresponde al menos un día de descanso por cada seis de trabajo.');
  return a.length ? `<ul class="alertas">${a.map((t) => `<li>${t}</li>`).join('')}</ul>` : '';
}

function htmlCosto(r, p) {
  if (!r.costo) return '<p class="nota">Sin salario diario no se calcula el costo.</p>';
  const c = r.costo;
  const personas = r.personas === 1 ? '1 persona' : `${numero.format(r.personas)} personas`;
  const fila = (t, k, clase = '') => `<tr class="${clase}"><td>${t}</td><td class="num" data-col="Por persona a la semana">${dinero(c.persona[k])}</td><td class="num" data-col="${personas} a la semana">${dinero(c.puesto[k])}</td><td class="num" data-col="${personas} al año">${dinero(c.puesto_anual[k])}</td></tr>`;
  return `<table class="tabla costos">
      <thead><tr><th>Costo estimado</th><th class="num">Por persona a la semana</th><th class="num">${personas} a la semana</th><th class="num">${personas} al año</th></tr></thead>
      <tbody>
        ${fila(`Horas extra dobles (${horas(r.dobles_min)})`, 'dobles')}
        ${r.triples_min ? fila(`Horas extra triples (${horas(r.triples_min)})`, 'triples') : ''}
        ${fila('Prima dominical', 'prima')}
        ${fila('Total', 'total', 'total')}
      </tbody></table>
    <p class="nota" style="margin-top: .5rem">Salario por hora: ${dinero(Number(aCalculo(p).salarioDiario))} ÷ ${numero.format(r.horas_diarias)} h de jornada diaria${r.misma_duracion ? '' : ' (promedio de los días que trabaja)'} = ${dinero(c.salario_hora)}.</p>`;
}

function htmlPuestoResultado(p, i) {
  const r = calcularPuesto(aCalculo(p), estado.anio);
  if (!r.dias_trabajados) return '';
  const nombre = esc(p.nombre.trim() || `Puesto ${i + 1}`);
  const otros = extraPorAnio(aCalculo(p)).map((x) => `${x.anio}: ${x.extra_min ? horas(x.extra_min) : 'sin extra'}`).join(' · ');
  const cifra = (valor, texto, roja) => `<div class="cifra${roja ? ' roja' : ''}"><b>${valor}</b><span>${texto}</span></div>`;
  return `<div class="bloque-puesto">
      <h4>${nombre}</h4>
      <p class="detalle">${r.personas === 1 ? '1 persona' : `${numero.format(r.personas)} personas`}. ${esc(resumenHorario(p))}.${r.errores.length ? ` Se omitió ${listaDias(r.errores)} porque el horario no es válido.` : ''}</p>
      <div class="cifras">
        ${cifra(horas(r.semana_min), 'a la semana')}
        ${cifra(r.extra_min ? horas(r.extra_min) : '0 h', `pasan de ${r.limites.jornada_semanal_h} h`, r.extra_min > 0)}
        ${cifra(horas(r.dobles_min), 'extra dobles')}
        ${cifra(horas(r.triples_min), 'extra triples', r.triples_min > 0)}
      </div>
      ${htmlAlertas(r)}
      ${htmlCosto(r, p)}
      <p class="por-anio">Horas extra por semana con el mismo horario: ${otros}.</p>
    </div>`;
}

function htmlTotales() {
  const resultados = estado.puestos.map((p) => calcularPuesto(aCalculo(p), estado.anio)).filter((r) => r.dias_trabajados);
  const conCosto = resultados.filter((r) => r.costo);
  if (conCosto.length < 2) return '';
  const t = totales(resultados);
  return `<h3>Total de los puestos</h3>
    <table class="tabla costos">
      <thead><tr><th>Costo estimado</th><th class="num">A la semana</th><th class="num">Al año</th></tr></thead>
      <tbody>
        <tr><td>Horas extra</td><td class="num" data-col="A la semana">${dinero(t.semana.extra)}</td><td class="num" data-col="Al año">${dinero(t.anio.extra)}</td></tr>
        <tr><td>Prima dominical</td><td class="num" data-col="A la semana">${dinero(t.semana.prima)}</td><td class="num" data-col="Al año">${dinero(t.anio.prima)}</td></tr>
        <tr class="total"><td>Total</td><td class="num" data-col="A la semana">${dinero(t.semana.total)}</td><td class="num" data-col="Al año">${dinero(t.anio.total)}</td></tr>
      </tbody></table>
    ${t.sin_salario ? `<p class="nota" style="margin-top: .5rem">No incluye ${t.sin_salario === 1 ? 'un puesto' : `${t.sin_salario} puestos`} sin salario diario.</p>` : ''}`;
}

function pintarResultado() {
  const lim = limitesDelAnio(estado.anio);
  const puestos = estado.puestos.map(htmlPuestoResultado).join('');
  $('#resultado').innerHTML = `
    <div class="encabezado-impreso">
      <strong>Diagnóstico de la reforma de jornada laboral</strong>
      <p>Jornada Libre · jornadalibre.tech/diagnostico · ${fechaLarga(hoy)}</p>
    </div>
    <p class="aviso-resultado">Herramienta de apoyo, no sustituye asesoría legal.</p>
    <h3>Registro electrónico por centro de trabajo</h3>
    ${htmlCentrosResultado()}
    <h3>Horarios con el límite de ${estado.anio}: ${lim.jornada_semanal_h} horas a la semana</h3>
    ${puestos || '<p class="vacio">No capturaste horarios.</p>'}
    ${htmlTotales()}
    <h3>Supuestos del cálculo</h3>
    <ul class="supuestos">
      <li><strong>Salario por hora:</strong> salario diario entre las horas de la jornada diaria ordinaria del puesto. Si los días duran distinto, se usa el promedio de los días que trabaja.</li>
      <li>La semana va de lunes a domingo. Las horas que pasan del límite semanal del año son extra y se cuentan en los últimos días de la semana. La comida no cuenta como jornada.</li>
      <li>En ${estado.anio}, las primeras ${lim.extra_doble_h} horas extra de la semana se pagan dobles y hasta ${EXTRA_TRIPLE_H} más, triples. Lo que pasa de ahí excede el máximo legal; aquí se calcula al triple.</li>
      <li>Prima dominical: ${PRIMA_DOMINICAL * 100} % del salario diario por domingo trabajado, en una línea aparte de las horas extra. Es el mínimo legal.</li>
      <li>El costo al año supone 52 semanas con el mismo horario. No incluye impuestos, cuotas, días festivos ni descanso trabajado.</li>
      <li>No se revisan los máximos diarios de la jornada nocturna y de la mixta.</li>
      <li>Límites de jornada: reforma a la Ley Federal del Trabajo (DOF, 1 de mayo de 2026; arts. 59, 66, 68 y 71). Fechas del registro electrónico: disposiciones de la STPS (DOF, 16 de diciembre de 2026).</li>
    </ul>
    <p class="aviso-resultado" style="margin-top: 1.5rem">Herramienta de apoyo, no sustituye asesoría legal.</p>`;
}

/* ---------- Navegación ---------- */

function irA(paso, enfocar = true) {
  estado.paso = paso;
  guardar();
  for (const n of [1, 2, 3]) $(`#paso-${n}`).hidden = n !== paso;
  document.querySelectorAll('#pasos-barra li').forEach((li) => {
    const n = Number(li.dataset.paso);
    if (n === paso) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    li.classList.toggle('hecho', n < paso);
  });
  if (paso === 3) pintarResultado();
  if (enfocar) {
    $(`#titulo-${paso}`).focus({ preventScroll: true });
    $('#pasos-barra').scrollIntoView({ block: 'start' });
  }
}

function actualizarKit() {
  $('#kit-boton').href = enlaceKit({ nombre: $('#kit-nombre').value, empresa: $('#kit-empresa').value });
}

/* ---------- Eventos ---------- */

document.addEventListener('click', (ev) => {
  const ir = ev.target.closest('[data-ir]');
  if (ir) { irA(Number(ir.dataset.ir)); return; }
  const accion = ev.target.closest('[data-accion]')?.dataset.accion;
  if (!accion) return;
  if (accion === 'agregar-centro') {
    estado.centros.push(nuevoCentro()); pintarCentros(); guardar();
    $('#centros .ficha:last-child input[data-campo="nombre"]').focus();
  } else if (accion === 'quitar-centro') {
    const id = Number(ev.target.closest('[data-centro]').dataset.centro);
    estado.centros = estado.centros.filter((c) => c.id !== id); pintarCentros(); guardar();
  } else if (accion === 'agregar-puesto') {
    estado.puestos.push(nuevoPuesto()); pintarPuestos(); guardar();
    $('#puestos .ficha:last-child input[data-campo="nombre"]').focus();
  } else if (accion === 'quitar-puesto') {
    const id = Number(ev.target.closest('[data-puesto]').dataset.puesto);
    estado.puestos = estado.puestos.filter((p) => p.id !== id); pintarPuestos(); guardar();
  } else if (accion === 'pdf') {
    window.print();
  }
});

document.addEventListener('input', (ev) => {
  const t = ev.target;
  const fc = t.closest('[data-centro]');
  if (fc) {
    const c = estado.centros.find((x) => x.id === Number(fc.dataset.centro));
    c[t.dataset.campo] = t.value;
    actualizarCentro(c); guardar();
    return;
  }
  const fp = t.closest('[data-puesto]');
  if (fp) {
    const p = estado.puestos.find((x) => x.id === Number(fp.dataset.puesto));
    if (t.dataset.campo) p[t.dataset.campo] = t.value;
    else if (t.dataset.comun) {
      p.comun[t.dataset.comun] = t.value;
      p.detalle = p.detalle.map(() => ({ ...p.comun })); // al pasar a «cada día distinto» se parte del horario común
    } else if (t.dataset.campoDia) p.detalle[Number(t.dataset.dia)][t.dataset.campoDia] = t.value;
    else if (t.dataset.trabaja) {
      p.trabaja[Number(t.dataset.trabaja)] = t.checked;
      if (p.porDia) $('[data-horario]', fp).innerHTML = htmlHorario(p);
    } else if (t.dataset.accion === 'por-dia') {
      p.porDia = t.checked;
      $('[data-horario]', fp).innerHTML = htmlHorario(p);
    }
    actualizarPuesto(p); guardar();
    return;
  }
  if (t.id === 'anio') {
    estado.anio = Number(t.value);
    estado.puestos.forEach(actualizarPuesto); guardar();
    return;
  }
  if (t.id === 'kit-nombre' || t.id === 'kit-empresa') actualizarKit();
});

pintarAclaracion();
pintarCentros();
pintarAnios();
pintarPuestos();
actualizarKit();
irA(estado.paso, false);
