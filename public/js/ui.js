// Utilidades de interfaz: plantillas con escape automático, avisos, diálogos y formatos.

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(s);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
export const esc = (s) => String(s).replace(/[&<>"'`]/g, (c) => ESC[c]);

function render(v) {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
}

/** Plantilla HTML: todo valor interpolado se escapa salvo que venga de html`` o raw() */
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < vals.length) out += render(vals[i]); });
  return new Raw(out);
}

export function montar(el, contenido) { el.innerHTML = render(contenido); etiquetarTablas(el); return el; }

/**
 * En celular las tablas se muestran como tarjetas apiladas (ver app.css): cada celda
 * lleva el nombre de su columna en data-label, y la celda con el nombre en negritas
 * hace de título de la tarjeta.
 */
function etiquetarTablas(raiz) {
  for (const tabla of raiz.querySelectorAll('table.tabla')) {
    const titulos = [...tabla.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    for (const tr of tabla.querySelectorAll('tbody tr')) {
      let conTitulo = false;
      [...tr.children].forEach((td, i) => {
        td.dataset.label = titulos[i] || '';
        if (!conTitulo && td.firstElementChild?.tagName === 'B') { td.classList.add('celda-titulo'); conTitulo = true; }
      });
    }
  }
}

export const $ = (sel, raiz = document) => raiz.querySelector(sel);
export const $$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];

/** Delegación de eventos por atributo data-accion */
export function acciones(raiz, mapa, evento = 'click') {
  raiz.addEventListener(evento, (e) => {
    const el = e.target.closest('[data-accion]');
    if (!el || !raiz.contains(el)) return;
    const fn = mapa[el.dataset.accion];
    if (fn) { e.preventDefault(); fn(el, e); }
  });
}

// ---------- Avisos ----------
export function aviso(mensaje, tipo = 'ok', ms = 4200) {
  let cont = $('#avisos');
  if (!cont) { cont = document.createElement('div'); cont.id = 'avisos'; cont.setAttribute('aria-live', 'polite'); document.body.append(cont); }
  const n = document.createElement('div');
  n.className = `aviso aviso-${tipo}`;
  n.textContent = mensaje;
  cont.append(n);
  setTimeout(() => { n.classList.add('saliendo'); setTimeout(() => n.remove(), 300); }, ms);
}

// ---------- Diálogo modal ----------
export function dialogo({ titulo, cuerpo, acciones: botones = [], ancho = '', alerta = false }) {
  return new Promise((resolver) => {
    const d = document.createElement('dialog');
    d.className = `dialogo ${ancho}${alerta ? ' dialogo-alerta' : ''}`;
    montar(d, html`
      <form method="dialog" class="dialogo-form" novalidate>
        <header class="dialogo-cab"><h2>${alerta ? raw(icono('alerta')) : ''}${titulo}</h2>
          <button type="button" class="btn-icono" data-cerrar aria-label="Cerrar">${raw(icono('x'))}</button></header>
        <div class="dialogo-cuerpo">${cuerpo}</div>
        <footer class="dialogo-pie">${botones.map((b) => html`
          <button type="${b.enviar ? 'submit' : 'button'}" class="btn ${b.clase || ''}" data-valor="${b.valor}">${b.texto}</button>`)}</footer>
      </form>`);
    document.body.append(d);
    const form = d.querySelector('form');
    let resultado = null;
    const cerrar = (v) => { resultado = v; d.close(); };
    d.addEventListener('close', () => { d.remove(); resolver(resultado); });
    d.querySelector('[data-cerrar]').addEventListener('click', () => cerrar(null));
    form.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-valor]');
      if (b && b.type === 'button') cerrar(b.dataset.valor === 'null' ? null : b.dataset.valor);
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const boton = e.submitter?.dataset.valor;
      const datos = Object.fromEntries(new FormData(form));
      const b = botones.find((x) => String(x.valor) === boton);
      if (b?.alEnviar) {
        Promise.resolve(b.alEnviar(datos, form)).then((ok) => { if (ok !== false) cerrar({ boton, datos }); }).catch(() => {});
      } else cerrar({ boton, datos });
    });
    d.showModal();
    const primero = d.querySelector('.dialogo-cuerpo input:not([type=hidden]), .dialogo-cuerpo select, .dialogo-cuerpo textarea');
    if (primero) primero.focus();
  });
}

export async function confirmar(titulo, mensaje, textoOk = 'Confirmar', clase = 'primario', { alerta = false } = {}) {
  const r = await dialogo({ titulo, alerta, cuerpo: html`<p>${mensaje}</p>`, acciones: [
    { texto: 'Cancelar', valor: 'null', clase: 'secundario' }, { texto: textoOk, valor: 'ok', clase, enviar: true }] });
  return r?.boton === 'ok';
}

// ---------- Formatos ----------
export function horas(min) {
  if (min == null) return '—';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${h} h ${String(m).padStart(2, '0')} min`;
}
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
export function fechaCorta(f) {
  if (!f) return '—';
  const [y, m, d] = f.split('-').map(Number);
  const dia = DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${dia} ${d} ${MESES[m - 1]}`;
}
export function fechaLarga(f) {
  if (!f) return '—';
  const [y, m, d] = f.split('-').map(Number);
  return `${d} ${MESES[m - 1]} ${y}`;
}
/** Distancia legible: "850 m", "1,250 m" o "6.6 km" */
export function metros(m) {
  const n = Math.round(Number(m) || 0);
  if (n < 2000) return `${n.toLocaleString('es-MX')} m`;
  return `${(n / 1000).toLocaleString('es-MX', { maximumFractionDigits: n < 100000 ? 1 : 0 })} km`;
}
/** Concordancia de número: cuenta(1, 'retardo', 'retardos') → "retardo" */
export const cuenta = (n, singular, plural) => (n === 1 ? singular : plural);
export function hoyISO(dias = 0) {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const NOMBRES_INC = {
  retardo: 'Retardo', falta: 'Falta', omision_entrada: 'Sin entrada', omision_salida: 'Sin salida',
  fuera_geocerca: 'Fuera de zona', horas_extra: 'Horas extra', jornada_excedida: 'Jornada excedida',
  no_programado: 'No programado', corregida: 'Corregido', contingencia: 'Sin conexión',
  sin_ubicacion: 'Sin ubicación', descanso_laborado: 'Descanso trabajado', domingo: 'Prima dominical',
  mas_12h: 'Más de 12 h', extra_mas_4h: 'Más de 4 h extra', extra_mas_4_dias: 'Extra en más de 4 días', extra_excede_semana: 'Pasa el máximo de extra',
};
const CLASE_INC = {
  retardo: 'ambar', falta: 'rojo', omision_entrada: 'rojo', omision_salida: 'rojo', fuera_geocerca: 'ambar',
  horas_extra: 'azul', jornada_excedida: 'rojo', no_programado: 'gris', corregida: 'violeta', sin_ubicacion: 'ambar',
  descanso_laborado: 'azul', domingo: 'azul', mas_12h: 'rojo', extra_mas_4h: 'rojo', extra_mas_4_dias: 'rojo', extra_excede_semana: 'rojo',
};
export const TIPOS_JUSTIFICACION = {
  permiso: 'Permiso', vacaciones: 'Vacaciones', incapacidad: 'Incapacidad', falta_justificada: 'Falta justificada',
  descanso: 'Descanso o cambio de rol', comision: 'Comisión de trabajo', falla_tecnica: 'Falla técnica', otro: 'Otro',
};
export const nombreJustificacion = (t) => (TIPOS_JUSTIFICACION[t] || t).toLowerCase();
export function etiquetaInc(i) {
  if (i.startsWith('justificada:')) return html`<span class="chip verde">${nombreJustificacion(i.split(':')[1])}</span>`;
  return html`<span class="chip ${CLASE_INC[i] || 'gris'}">${NOMBRES_INC[i] || i}</span>`;
}
export const ESTADOS = {
  ok: ['A tiempo', 'verde'], retardo: ['Retardo', 'ambar'], falta: ['Falta', 'rojo'], incompleta: ['Incompleta', 'rojo'],
  en_curso: ['En jornada', 'azul'], pendiente: ['Por iniciar', 'gris'], justificada: ['Justificada', 'verde'],
};
export function etiquetaEstado(e) {
  const [t, c] = ESTADOS[e] || [e, 'gris'];
  return html`<span class="estado ${c}"><i></i>${t}</span>`;
}

export const ROLES = { admin: 'Administrador', rrhh: 'Recursos Humanos', supervisor: 'Supervisor', empleado: 'Trabajador' };

/** Hora de una checada con indicación de corrección y geocerca */
export function celdaHora(c) {
  if (!c) return html`<span class="tenue">—</span>`;
  return html`<span class="hora-celda ${c.dentro_geocerca === 0 ? 'fuera' : ''}">
    <b>${c.hora}</b>${c.original ? html`<s title="Registro original">${c.original.slice(11)}</s>` : ''}
    ${c.origen === 'correccion' ? html`<small class="tenue">manual</small>` : ''}
    ${c.contingencia ? html`<small class="tenue" title="Guardado en el celular sin conexión${c.recibido ? `; llegó el ${c.recibido}` : ''}">sin conexión</small>` : ''}
  </span>`;
}

// ---------- Íconos (trazos SVG propios) ----------
const ICONOS = {
  reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  tablero: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  personas: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.8.8 3 2.6 3.5 5.2"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  calendario: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  editar: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
  alerta: '<path d="M12 3l9.5 17h-19L12 3z"/><path d="M12 10v4M12 17.5v.01"/>',
  reporte: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7M9 9h3"/>',
  escudo: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  ajustes: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  salir: '<path d="M15 4h4v16h-4"/><path d="M10 8l-4 4 4 4M6 12h10"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  llave: '<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2L20 3M16 7l3 3M14 9l2 2"/>',
  camara: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  mas: '<path d="M12 5v14M5 12h14"/>',
  descarga: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  imprimir: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  historial: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5M12 8v4l3 2"/>',
  usuario: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  documento: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>',
  ayuda: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.8M12 17v.01"/>',
  gps: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8"/><path d="M12 1v3M12 20v3M1 12h3M20 12h3"/>',
};
export const icono = (n, clase = '') =>
  `<svg class="ico ${clase}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONOS[n] || ''}</svg>`;
export const ico = (n, clase) => raw(icono(n, clase));

/** Descarga un archivo desde la API (respeta la sesión) */
export async function descargar(url) {
  const r = await fetch(url, { credentials: 'same-origin' });
  if (!r.ok) {
    let msg = 'No se pudo descargar.';
    try { msg = (await r.json()).error || msg; } catch { /* */ }
    aviso(msg, 'error');
    return;
  }
  const nombre = (r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'archivo';
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function vacio(texto, extra = '') {
  return html`<div class="vacio">${ico('documento')}<p>${texto}</p>${extra}</div>`;
}

/** Plural en español de una etiqueta: "Centro de trabajo" → "Centros de trabajo", "Sucursal" → "Sucursales". */
export function plural(etq = '') {
  const [primera, ...resto] = etq.split(' ');
  if (!primera) return etq;
  const p = /[aeiouáéó]$/i.test(primera) ? `${primera}s` : /z$/i.test(primera) ? `${primera.slice(0, -1)}ces` : `${primera}es`;
  return [p, ...resto].join(' ');
}
