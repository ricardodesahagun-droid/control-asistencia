import { api } from '../api.js';
import { html, montar, $, ico, aviso, dialogo, vacio, hoyISO } from '../ui.js';

const DIAS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const NOMBRE_DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

const PLANTILLAS = [
  { nombre: 'Flexible L a V', flexible: true, hora_inicio: '08:00', horas: 9, descanso_min: 60, tipo: 'semanal', dias: '1111100' },
  { nombre: 'Administrativo L a V', hora_inicio: '09:00', horas: 9, descanso_min: 60, tipo: 'semanal', dias: '1111100' },
  { nombre: 'Matutino L a S', hora_inicio: '07:00', horas: 8, tipo: 'semanal', dias: '1111110' },
  { nombre: 'Vespertino L a S', hora_inicio: '15:00', horas: 7.5, tipo: 'semanal', dias: '1111110' },
  { nombre: 'Nocturno L a V', hora_inicio: '22:00', horas: 7, tipo: 'semanal', dias: '1111100' },
  { nombre: 'Partido (comercio)', hora_inicio: '10:00', horas: 11, descanso_min: 180, tipo: 'semanal', dias: '1111110' },
  { nombre: '12x12 diurno', hora_inicio: '07:00', horas: 12, tipo: 'ciclico', dias_trabajo: 1, dias_descanso: 0 },
  { nombre: '12x12 nocturno', hora_inicio: '19:00', horas: 12, tipo: 'ciclico', dias_trabajo: 1, dias_descanso: 0 },
  { nombre: '24x24', hora_inicio: '07:00', horas: 24, tipo: 'ciclico', dias_trabajo: 1, dias_descanso: 1 },
  { nombre: '12x36', hora_inicio: '07:00', horas: 12, tipo: 'ciclico', dias_trabajo: 1, dias_descanso: 1 },
];

// Jornada ordinaria semanal máxima por año (art. 59 LFT y transitorio Segundo del decreto del 1 de mayo de 2026)
const JORNADA_SEMANAL_H = { 2026: 48, 2027: 46, 2028: 44, 2029: 42, 2030: 40 };
const maximoDelAnio = (a) => JORNADA_SEMANAL_H[Math.min(2030, Math.max(2026, a))];
const redondo = (h) => Math.round(h * 10) / 10;

/** Avisos legales de un turno: más de la jornada semanal máxima (ahora o desde el 1 de enero) o más de 12 h en un día */
export function avisosTurno(t) {
  if (t.rotacion) return [];
  const porDia = (t.horas * 60 - (t.descanso_min || 0)) / 60;
  const semana = t.tipo === 'semanal'
    ? porDia * (t.dias.match(/1/g) || []).length
    : porDia * (t.dias_trabajo / (t.dias_trabajo + t.dias_descanso)) * 7;
  const anio = new Date().getFullYear();
  const avisos = [];
  if (porDia > 12) avisos.push(`Más de 12 h de trabajo al día: la ley no lo permite ni con horas extra (art. 68).`);
  const tipoSemana = t.tipo === 'semanal' ? '' : ' en promedio';
  if (semana > maximoDelAnio(anio)) {
    avisos.push(`Suma ${redondo(semana)} h a la semana${tipoSemana}; el máximo en ${anio} es ${maximoDelAnio(anio)} h: lo que pase se cuenta como extra.`);
  } else if (semana > maximoDelAnio(anio + 1)) {
    avisos.push(`Suma ${redondo(semana)} h a la semana${tipoSemana}; desde el 1 de enero de ${anio + 1} el máximo es ${maximoDelAnio(anio + 1)} h: lo que pase se contará como extra.`);
  }
  return avisos;
}

export function describirTurno(t, turnos = []) {
  if (t.rotacion) {
    const nombres = JSON.parse(t.rotacion).map((id) => turnos.find((x) => x.id === id)?.nombre ?? '?');
    const cada = t.rotacion_semanas === 1 ? 'cada semana' : `cada ${t.rotacion_semanas} semanas`;
    return `Rol rotativo: ${nombres.join(' → ')}, cambia ${cada}, desde la semana del ${t.fecha_ciclo}`;
  }
  const dias = t.tipo === 'semanal'
    ? (t.dias === '1111111' ? 'todos los días' : NOMBRE_DIAS.filter((_, i) => t.dias[i] === '1').join(', '))
    : `${t.dias_trabajo} día(s) de trabajo por ${t.dias_descanso} de descanso, desde ${t.fecha_ciclo}`;
  if (t.flexible) return `Horario flexible, sin hora fija de entrada, ${dias}`;
  const fin = (() => {
    const [h, m] = t.hora_inicio.split(':').map(Number);
    const total = h * 60 + m + Math.round(t.horas * 60);
    const hh = String(Math.floor(total / 60) % 24).padStart(2, '0');
    return `${hh}:${String(total % 60).padStart(2, '0')}${total >= 1440 ? ' del día siguiente' : ''}`;
  })();
  return `${t.hora_inicio} a ${fin}, ${dias}`;
}

export async function mostrar(raiz) {
  let turnos = [];

  async function cargar() {
    turnos = await api('/turnos');
    montar(raiz, html`
      <section class="pagina estrecha">
        <div class="barra-herramientas">
          <p class="tenue">El turno define el horario esperado para calcular retardos, faltas y horas extra.</p>
          <button class="btn primario" data-nuevo>${ico('mas')}Agregar turno</button>
        </div>
        ${turnos.length ? html`<ul class="lista-simple">${turnos.map((t) => html`
          <li class="${t.activo ? '' : 'inactivo'}"><div><b>${t.nombre}</b><small>${describirTurno(t, turnos)}</small>
            <small class="tenue">${t.rotacion ? '' : `${t.horas} h de jornada${t.descanso_min ? `, ${t.descanso_min} min de comida o descanso que no cuentan` : ''}, `}${t.empleados} persona(s)${t.activo ? '' : ', inactivo'}</small>
            ${avisosTurno(t).map((a) => html`<small class="ambar-txt">${a}</small>`)}</div>
            <button class="btn-texto" data-editar="${t.id}">Editar</button></li>`)}</ul>`
          : vacio('Aún no hay turnos. Empiece con una plantilla.')}
      </section>`);
    $('[data-nuevo]', raiz).addEventListener('click', () => editar());
    raiz.querySelectorAll('[data-editar]').forEach((b) => b.addEventListener('click', () => editar(turnos.find((t) => t.id === Number(b.dataset.editar)))));
  }

  async function editar(t = null) {
    const v = t || { nombre: '', hora_inicio: '07:00', horas: 8, descanso_min: 0, tipo: 'semanal', dias: '1111100', dias_trabajo: 1, dias_descanso: 1, fecha_ciclo: hoyISO(), activo: 1 };
    const tipo = v.rotacion ? 'rol' : v.tipo;
    const rot = v.rotacion ? JSON.parse(v.rotacion) : [];
    // Un rol alterna turnos normales (no otros roles); se muestran los activos y los que ya tiene aunque estén inactivos
    const normales = turnos.filter((x) => !x.rotacion && x.id !== t?.id && (x.activo || rot.includes(x.id)));
    const r = await dialogo({
      titulo: t ? `Editar ${t.nombre}` : 'Nuevo turno',
      ancho: 'ancho',
      cuerpo: html`
        ${!t ? html`<div class="plantillas"><span class="tenue">Plantillas:</span>${PLANTILLAS.map((p, i) => html`<button type="button" class="chip-boton" data-plantilla="${i}">${p.nombre}</button>`)}</div>` : html`
          <p class="nota">Si cambia el horario, indique abajo desde qué día aplica. Los días anteriores se siguen calculando con el horario que tenían.</p>`}
        <label>Nombre <input name="nombre" required maxlength="80" value="${v.nombre}"></label>
        <label>Tipo de programación
          <select name="tipo" id="tipo-turno">
            <option value="semanal" ${tipo === 'semanal' ? 'selected' : ''}>Días fijos de la semana</option>
            <option value="ciclico" ${tipo === 'ciclico' ? 'selected' : ''}>Ciclo de días (por ejemplo 24x24 o 12x36)</option>
            <option value="rol" ${tipo === 'rol' ? 'selected' : ''}>Rol rotativo: cambia de turno por semanas</option></select></label>
        <fieldset data-rol ${tipo === 'rol' ? '' : 'disabled hidden'}>
          <p class="nota">Alterna turnos que ya existen, en orden: por ejemplo una semana Matutino, otra Vespertino y otra Nocturno. Cada semana va de lunes a domingo
            y toma los días y el horario del turno que le toca. Cree primero esos turnos y después el rol, y asígnele el rol a cada trabajador.
            Para dos grupos que se turnan, cree dos roles con distinto orden.</p>
          <div class="fila-campos">
            ${[0, 1, 2, 3].map((i) => html`<label>${i + 1}.º turno <select name="rot${i}" ${i < 2 ? 'required' : ''}>
              <option value="">${i < 2 ? 'Elija un turno' : '(ninguno)'}</option>
              ${normales.map((n) => html`<option value="${n.id}" ${rot[i] === n.id ? 'selected' : ''}>${n.nombre}</option>`)}</select></label>`)}
          </div>
          <div class="fila-campos">
            <label>Semanas en cada turno <input type="number" name="rotacion_semanas" min="1" max="8" required value="${v.rotacion_semanas || 1}"></label>
            <label>El 1.er turno empieza la semana del <input type="date" name="fecha_rol" required value="${v.rotacion ? v.fecha_ciclo : hoyISO()}"></label>
          </div>
          ${normales.length < 2 ? html`<p class="ambar-txt">Primero cree al menos dos turnos normales para poder alternarlos.</p>` : ''}
        </fieldset>
        <fieldset data-horario ${tipo === 'rol' ? 'disabled hidden' : ''}>
        <label class="casilla"><input type="checkbox" name="flexible" id="turno-flexible" ${v.flexible ? 'checked' : ''}>
          Horario flexible: sin hora fija de entrada</label>
        <p class="nota">Para quien empieza a una hora distinta cada día (choferes, ventas, trabajo de campo). No se marcan retardos: todo lo registrado
          en un día laboral es su jornada, y lo que pase de la duración son horas extra. La falta se marca si termina el día sin ningún registro.</p>
        <div class="fila-campos">
          <label data-hora ${v.flexible ? 'hidden' : ''}>Hora de inicio <input type="time" name="hora_inicio" ${v.flexible ? '' : 'required'} value="${v.hora_inicio}"></label>
          <label>Duración (horas) <input type="number" name="horas" min="1" max="24" step="0.25" required value="${v.horas}">
            <small>De la hora de entrada a la de salida, incluida la comida.</small></label>
        </div>
        <label>Comida o descanso que no cuenta como jornada (minutos) <input type="number" name="descanso_min" min="0" max="240" step="5" value="${v.descanso_min || 0}">
          <small>Por ejemplo 60 para "de 9 a 6 con una hora de comida". Si el trabajador registra su salida y su regreso de comida, se usa lo registrado;
            si no, se descuenta este tiempo. Si la persona no puede salir del lugar durante su descanso, ese tiempo sí cuenta como jornada (art. 64 LFT): deje 0.</small></label>
        </fieldset>
        <fieldset class="dias-semana" data-semanal ${tipo === 'semanal' ? '' : 'hidden'}>
          <legend>Días laborales</legend>
          ${DIAS.map((d, i) => html`<label title="${NOMBRE_DIAS[i]}"><input type="checkbox" name="d${i}" ${v.dias[i] === '1' ? 'checked' : ''}><span>${d}</span></label>`)}
        </fieldset>
        <div class="fila-campos tres" data-ciclico ${tipo === 'ciclico' ? '' : 'hidden'}>
          <label>Días de trabajo <input type="number" name="dias_trabajo" min="1" max="30" value="${v.dias_trabajo}"></label>
          <label>Días de descanso <input type="number" name="dias_descanso" min="0" max="30" value="${v.dias_descanso}"></label>
          <label>Primer día del ciclo <input type="date" name="fecha_ciclo" value="${v.fecha_ciclo || hoyISO()}"></label>
        </div>
        <p class="nota" data-ciclico ${tipo === 'ciclico' ? '' : 'hidden'}>Para personal que alterna (por ejemplo 24x24), cree dos turnos con fechas de inicio distintas (grupo A y grupo B).</p>
        ${t ? html`<label>El cambio de horario o de rol aplica desde <input type="date" name="desde" value="${hoyISO()}" max="${hoyISO()}" min="${hoyISO(-31)}"></label>` : ''}
        ${t ? html`<label>Estatus <select name="activo"><option value="1" ${t.activo ? 'selected' : ''}>Activo</option><option value="0" ${t.activo ? '' : 'selected'}>Inactivo</option></select></label>` : ''}`,
      acciones: [
        { texto: 'Cancelar', valor: 'null', clase: 'secundario' },
        {
          texto: 'Guardar', valor: 'ok', clase: 'primario', enviar: true,
          alEnviar: async (d) => {
            const datos = {
              nombre: d.nombre, flexible: Boolean(d.flexible), hora_inicio: d.hora_inicio || undefined, horas: Number(d.horas), descanso_min: Number(d.descanso_min) || 0, tipo: d.tipo, desde: d.desde || undefined,
              dias: DIAS.map((_, i) => (d[`d${i}`] ? '1' : '0')).join(''),
              dias_trabajo: Number(d.dias_trabajo), dias_descanso: Number(d.dias_descanso), fecha_ciclo: d.fecha_ciclo,
              activo: d.activo === undefined ? true : d.activo === '1',
            };
            if (d.tipo === 'rol') {
              datos.rotacion = [0, 1, 2, 3].map((i) => d[`rot${i}`]).filter(Boolean).map(Number);
              datos.rotacion_semanas = Number(d.rotacion_semanas);
              datos.fecha_ciclo = d.fecha_rol;
            }
            try {
              if (t) await api(`/turnos/${t.id}`, { metodo: 'PUT', datos });
              else await api('/turnos', { metodo: 'POST', datos });
              aviso('Turno guardado.');
              return true;
            } catch (e) { aviso(e.message, 'error'); return false; }
          },
        }],
    });
    if (r) cargar();
  }

  // Interacciones dentro del diálogo (plantillas y tipo)
  const alClic = (e) => {
    const p = e.target.closest('[data-plantilla]');
    if (!p) return;
    const f = p.closest('form');
    const pl = PLANTILLAS[Number(p.dataset.plantilla)];
    f.nombre.value = pl.nombre;
    f.hora_inicio.value = pl.hora_inicio;
    f.flexible.checked = Boolean(pl.flexible);
    f.flexible.dispatchEvent(new Event('change', { bubbles: true }));
    f.horas.value = pl.horas;
    f.descanso_min.value = pl.descanso_min || 0;
    f.tipo.value = pl.tipo;
    if (pl.dias) DIAS.forEach((_, i) => { f[`d${i}`].checked = pl.dias[i] === '1'; });
    if (pl.tipo === 'ciclico') { f.dias_trabajo.value = pl.dias_trabajo; f.dias_descanso.value = pl.dias_descanso; }
    f.tipo.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const alCambio = (e) => {
    if (e.target.id === 'turno-flexible') {
      const f = e.target.form;
      f.querySelector('[data-hora]').hidden = e.target.checked;
      f.hora_inicio.required = !e.target.checked;
      return;
    }
    if (e.target.id !== 'tipo-turno') return;
    const f = e.target.form;
    const rol = e.target.value === 'rol';
    f.querySelectorAll('[data-semanal]').forEach((x) => { x.hidden = e.target.value !== 'semanal'; });
    f.querySelectorAll('[data-ciclico]').forEach((x) => { x.hidden = e.target.value !== 'ciclico'; });
    f.querySelectorAll('[data-rol]').forEach((x) => { x.hidden = !rol; x.disabled = !rol; });
    f.querySelectorAll('[data-horario]').forEach((x) => { x.hidden = rol; x.disabled = rol; });
  };
  document.addEventListener('click', alClic);
  document.addEventListener('change', alCambio);

  await cargar();
  return () => { document.removeEventListener('click', alClic); document.removeEventListener('change', alCambio); };
}
