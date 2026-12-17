import { api } from '../api.js';
import { html, montar, $, ico, aviso, dialogo, confirmar, ROLES, vacio, plural, hoyISO, fechaLarga } from '../ui.js';
import { editorUbicacion } from './mapa.js';

export const MODALIDADES = {
  presencial: ['Presencial', 'Checa en su centro de trabajo; se valida que esté dentro de la zona.'],
  ruta: ['En ruta', 'Trabajo sin lugar fijo: reparto, servicio técnico, ventas o supervisión de campo. Se guarda la ubicación de cada registro, sin zona fija.'],
  remoto: ['Home office', 'Teletrabajo. Se valida contra el domicilio registrado para trabajar desde casa.'],
};

export function passwordTemporal() {
  const letras = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
  const digitos = '23456789';
  const v = crypto.getRandomValues(new Uint32Array(10));
  let s = '';
  for (let i = 0; i < 10; i++) s += (i % 3 === 2 ? digitos : letras)[v[i] % (i % 3 === 2 ? digitos.length : letras.length)];
  return s;
}

export async function mostrar(raiz, { estado, ir }) {
  const puedeEditar = ['admin', 'rrhh'].includes(estado.usuario.rol);
  const esAdmin = estado.usuario.rol === 'admin';
  const etiqueta = estado.empresa.etiqueta_centro;
  let filtro = { q: '', estatus: 'activos', centro: '' };
  let empleados = [];
  let centros = [];
  let turnos = [];

  async function cargar() {
    [empleados, centros, turnos] = await Promise.all([api('/empleados'), api('/centros'), api('/turnos')]);
    pintar();
  }

  function visibles() {
    const q = filtro.q.toLowerCase();
    return empleados.filter((e) => (filtro.estatus === 'todos' || (filtro.estatus === 'activos' ? e.activo : !e.activo))
      && (!filtro.centro || String(e.centro_id) === filtro.centro)
      && (!q || `${e.nombre} ${e.numero} ${e.puesto || ''}`.toLowerCase().includes(q)));
  }

  function pintar() {
    const lista = visibles();
    montar(raiz, html`
      <section class="pagina">
        <div class="barra-herramientas">
          <input type="search" id="buscar" placeholder="Buscar por nombre, número o puesto" value="${filtro.q}" aria-label="Buscar">
          <select id="f-centro" aria-label="${etiqueta}"><option value="">Todos: ${plural(etiqueta).toLowerCase()}</option>
            ${centros.map((c) => html`<option value="${c.id}" ${String(c.id) === filtro.centro ? 'selected' : ''}>${c.nombre}</option>`)}</select>
          <select id="f-estatus" aria-label="Estatus">
            <option value="activos" ${filtro.estatus === 'activos' ? 'selected' : ''}>Activos</option>
            <option value="bajas" ${filtro.estatus === 'bajas' ? 'selected' : ''}>Bajas</option>
            <option value="todos" ${filtro.estatus === 'todos' ? 'selected' : ''}>Todos</option></select>
          ${puedeEditar ? html`<button class="btn primario" data-accion="nuevo">${ico('mas')}Agregar trabajador</button>` : ''}
        </div>
        <p class="tenue contador">${lista.length} de ${empleados.length} personas</p>
        ${lista.length ? html`<div class="tabla-cont"><table class="tabla">
          <thead><tr><th>No.</th><th>Nombre</th><th>${etiqueta}</th><th>Turno</th><th>Perfil</th><th>Documentos</th><th></th></tr></thead>
          <tbody>${lista.map((e) => html`<tr class="${e.activo ? '' : 'inactivo'}">
            <td class="num">${e.numero}</td>
            <td><b>${e.nombre}</b><small>${e.puesto || ''}</small></td>
            <td>${e.centro_nombre || html`<span class="tenue">—</span>`}
              ${e.modalidad !== 'presencial' ? html`<small><span class="chip ${e.modalidad === 'ruta' ? 'azul' : 'violeta'}">${MODALIDADES[e.modalidad][0]}</span>
                ${e.modalidad === 'remoto' && !e.tiene_domicilio ? html` <span class="chip ambar">sin domicilio</span>` : ''}</small>` : ''}</td>
            <td>${e.turno_nombre || html`<span class="tenue">Sin turno</span>`}</td>
            <td>${ROLES[e.rol]}${e.bloqueado ? html` <span class="chip rojo">bloqueado</span>` : ''}${!e.activo ? html` <span class="chip gris" title="${e.ultimo_dia ? `Último día de trabajo: ${e.ultimo_dia}` : ''}">baja</span>` : ''}
              ${e.activo && puedeEditar && (!e.puesto || ('curp' in e && !e.curp)) ? html`<small><span class="chip ambar" title="Las disposiciones de la STPS piden nombre, CURP y puesto de cada trabajador">faltan datos</span></small>` : ''}
              ${e.llave_creada_en ? html`<small><span class="chip verde" title="Llave de acceso registrada${e.llave_dispositivo ? ` en ${e.llave_dispositivo}` : ''}">${ico('llave')} llave</span></small>` : ''}</td>
            <td>${e.documentos_aceptados >= 2 ? html`<span class="chip verde">aceptados</span>` : html`<span class="chip ambar">pendientes</span>`}</td>
            <td class="acciones-fila">
              <button class="btn-texto" data-accion="jornadas" data-id="${e.id}">Jornadas</button>
              ${puedeEditar && (esAdmin || !['admin', 'rrhh'].includes(e.rol)) ? html`
                <button class="btn-texto" data-accion="editar" data-id="${e.id}">Editar</button>
                <button class="btn-texto" data-accion="password" data-id="${e.id}">Contraseña</button>
                ${e.llave_creada_en ? html`<button class="btn-texto" data-accion="quitar-llave" data-id="${e.id}">Quitar llave</button>` : ''}
                ${e.id !== estado.usuario.id ? html`<button class="btn-texto ${e.activo ? 'peligro' : ''}" data-accion="estatus" data-id="${e.id}">${e.activo ? 'Dar de baja' : 'Reactivar'}</button>` : ''}` : ''}
            </td></tr>`)}</tbody></table></div>`
          : vacio(empleados.length ? 'Nadie coincide con la búsqueda.' : 'Aún no hay trabajadores registrados.')}
      </section>`);

    $('#buscar', raiz).addEventListener('input', (e) => {
      filtro.q = e.target.value;
      const pos = e.target.selectionStart;
      pintar();
      const b = $('#buscar', raiz); b.focus(); b.setSelectionRange(pos, pos);
    });
    $('#f-centro', raiz).addEventListener('change', (e) => { filtro.centro = e.target.value; pintar(); });
    $('#f-estatus', raiz).addEventListener('change', (e) => { filtro.estatus = e.target.value; pintar(); });
  }

  const porId = (id) => empleados.find((e) => e.id === Number(id));

  async function formulario(emp = null) {
    const nuevo = !emp;
    const pw = passwordTemporal();
    const roles = esAdmin ? ['empleado', 'supervisor', 'rrhh', 'admin'] : ['empleado', 'supervisor'];
    let editor = null;
    const promesa = dialogo({
      titulo: nuevo ? 'Agregar trabajador' : `Editar a ${emp.nombre}`,
      ancho: 'ancho',
      cuerpo: html`
        <div class="fila-campos">
          <label>Número de empleado <input name="numero" required maxlength="30" value="${emp?.numero || ''}" pattern="[A-Za-z0-9._\\-]+"></label>
          <label>Nombre completo <input name="nombre" required maxlength="120" value="${emp?.nombre || ''}"></label>
        </div>
        <div class="fila-campos">
          <label>Puesto <input name="puesto" required maxlength="80" value="${emp?.puesto || ''}" placeholder="Analista, Cajera, Auxiliar de almacén…"></label>
          <label>CURP <input name="curp" maxlength="18" value="${emp?.curp || ''}" autocapitalize="characters" pattern="[A-Za-z]{4}[0-9]{6}[HMXhmx][A-Za-z]{5}[A-Za-z0-9][0-9]"
            ${nuevo ? 'required' : ''}><small>La piden las disposiciones de la STPS junto con el nombre y el puesto. Solo la ven Administración y RR. HH.</small></label>
        </div>
        <div class="fila-campos">
          <label>${etiqueta} asignado
            <select name="centro_id"><option value="">Sin asignar</option>
              ${centros.filter((c) => c.activo || c.id === emp?.centro_id).map((c) => html`<option value="${c.id}" ${c.id === emp?.centro_id ? 'selected' : ''}>${c.nombre}</option>`)}</select></label>
          <label>Turno
            <select name="turno_id" id="sel-turno"><option value="">Sin turno fijo</option>
              ${turnos.filter((t) => t.activo || t.id === emp?.turno_id).map((t) => html`<option value="${t.id}" ${t.id === emp?.turno_id ? 'selected' : ''}>${t.nombre}</option>`)}</select></label>
        </div>
        ${!nuevo ? html`<label id="turno-desde" hidden>El nuevo turno aplica desde <input type="date" name="turno_desde" value="${hoyISO()}" max="${hoyISO()}" min="${hoyISO(-31)}">
          <small>Los días anteriores se siguen calculando con el turno que tenían.</small></label>` : ''}
        <label>Modalidad de trabajo
          <select name="modalidad" id="sel-modalidad">${Object.entries(MODALIDADES).map(([k, [t]]) => html`<option value="${k}" ${k === (emp?.modalidad || 'presencial') ? 'selected' : ''}>${t}</option>`)}</select>
          <small id="ayuda-modalidad">${MODALIDADES[emp?.modalidad || 'presencial'][1]}</small></label>
        <fieldset class="opciones bloque-domicilio" id="domicilio" ${emp?.modalidad === 'remoto' ? '' : 'hidden'}>
          <legend>Domicilio para home office</legend>
          <label>Dirección <input name="domicilio_direccion" maxlength="250" value="${emp?.domicilio_direccion || ''}"></label>
          <div class="buscador-mapa">
            <input type="search" id="buscar-dir" placeholder="Buscar dirección en el mapa" aria-label="Buscar dirección">
            <button type="button" class="btn secundario" id="btn-buscar">Buscar</button>
          </div>
          <div class="mapa medio" id="mapa-editor"></div>
          <label>Radio permitido (metros) <input type="number" name="radio_m" min="20" max="5000" step="10" value="${emp?.domicilio_radio_m || 150}">
            <small>Toque el mapa para marcar la casa. Si no se marca, el registro solo guarda la ubicación, sin validarla.
              Es un dato personal: solo lo ven Administración y Recursos Humanos.</small></label>
        </fieldset>
        <label>Perfil de acceso
          <select name="rol" id="sel-rol">${roles.map((r) => html`<option value="${r}" ${r === (emp?.rol || 'empleado') ? 'selected' : ''}>${ROLES[r]}</option>`)}</select>
          <small>Trabajador: solo checa y ve su historial. Supervisor: además ve y atiende a su personal. Recursos Humanos y Administrador: gestión completa.</small></label>
        <fieldset class="opciones" id="supervisa" ${emp?.rol === 'supervisor' ? '' : 'hidden'}>
          <legend>${plural(etiqueta)} que supervisa</legend>
          ${centros.map((c) => html`<label class="opcion"><input type="checkbox" name="sup_${c.id}" ${emp?.centros_supervisa?.includes(c.id) ? 'checked' : ''}> ${c.nombre}</label>`)}
        </fieldset>
        ${nuevo ? html`<label>Contraseña inicial <input name="password" required value="${pw}" minlength="8">
          <small>Entréguela al trabajador. Se le pedirá cambiarla en su primer ingreso.</small></label>` : ''}`,
      acciones: [
        { texto: 'Cancelar', valor: 'null', clase: 'secundario' },
        {
          texto: nuevo ? 'Agregar' : 'Guardar cambios', valor: 'ok', clase: 'primario', enviar: true,
          alEnviar: async (d) => {
            const datos = {
              numero: d.numero, nombre: d.nombre, puesto: d.puesto, curp: d.curp, rol: d.rol,
              centro_id: d.centro_id || null, turno_id: d.turno_id || null, turno_desde: d.turno_desde || undefined, password: d.password,
              modalidad: d.modalidad, domicilio_direccion: d.domicilio_direccion,
              domicilio_lat: editor.punto()?.[0] ?? null, domicilio_lng: editor.punto()?.[1] ?? null,
              domicilio_radio_m: d.modalidad === 'remoto' && editor.punto() ? Number(d.radio_m) || 150 : null,
              centros_supervisa: Object.keys(d).filter((k) => k.startsWith('sup_')).map((k) => Number(k.slice(4))),
            };
            try {
              if (nuevo) await api('/empleados', { metodo: 'POST', datos });
              else await api(`/empleados/${emp.id}`, { metodo: 'PUT', datos });
              aviso(nuevo ? `${d.nombre} agregado. Contraseña inicial: ${d.password}` : 'Cambios guardados.', 'ok', nuevo ? 15000 : 4000);
              return true;
            } catch (e) { aviso(e.message, 'error'); return false; }
          },
        }],
    });
    const dlg = document.querySelector('dialog.dialogo:last-of-type');
    editor = editorUbicacion(dlg, {
      punto: emp?.domicilio_lat != null ? [emp.domicilio_lat, emp.domicilio_lng] : null,
      avisar: (m) => aviso(m, 'error'),
      alEncontrar: (dir) => { const c = dlg.querySelector('[name=domicilio_direccion]'); if (!c.value) c.value = dir; },
    });
    dlg.querySelector('#sel-turno').addEventListener('change', (e) => {
      const f = dlg.querySelector('#turno-desde');
      if (f) f.hidden = String(e.target.value) === String(emp?.turno_id ?? '');
    });
    dlg.querySelector('#sel-modalidad').addEventListener('change', (e) => {
      dlg.querySelector('#ayuda-modalidad').textContent = MODALIDADES[e.target.value][1];
      dlg.querySelector('#domicilio').hidden = e.target.value !== 'remoto';
      if (e.target.value === 'remoto') editor.refrescar();
    });
    await promesa;
    editor.destruir();
    await cargar();
  }

  document.addEventListener('change', alCambiarRol);
  function alCambiarRol(e) {
    if (e.target.id !== 'sel-rol') return;
    const fs = document.getElementById('supervisa');
    if (fs) fs.hidden = e.target.value !== 'supervisor';
  }

  raiz.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-accion]');
    if (!b) return;
    const emp = porId(b.dataset.id);
    switch (b.dataset.accion) {
      case 'nuevo': return formulario();
      case 'editar': return formulario(emp);
      case 'jornadas': sessionStorage.setItem('reporte-empleado', String(emp.id)); return ir('reportes');
      case 'password': {
        const pw = passwordTemporal();
        const r = await dialogo({
          titulo: `Restablecer contraseña de ${emp.nombre}`,
          cuerpo: html`<label>Contraseña temporal <input name="password" value="${pw}" required minlength="8"></label>
            <p class="nota">Se cerrarán sus sesiones abiertas y deberá cambiarla al ingresar. También se desbloquea la cuenta.</p>`,
          acciones: [{ texto: 'Cancelar', valor: 'null', clase: 'secundario' }, { texto: 'Restablecer', valor: 'ok', clase: 'primario', enviar: true }],
        });
        if (!r) return;
        try {
          await api(`/empleados/${emp.id}/restablecer-password`, { metodo: 'POST', datos: { password: r.datos.password } });
          aviso(`Contraseña restablecida: ${r.datos.password}`, 'ok', 15000);
          cargar();
        } catch (ex) { aviso(ex.message, 'error'); }
        return;
      }
      case 'quitar-llave': {
        const desde = emp.llave_dispositivo ? ` registrada en ${emp.llave_dispositivo}` : '';
        if (!(await confirmar('Quitar llave del celular', `${emp.nombre} ya no podrá confirmar sus registros con la llave${desde}. Úselo si cambió o perdió su celular: deberá registrar la llave del nuevo desde Mi cuenta. ¿Continuar?`, 'Quitar llave', 'peligro'))) return;
        try { await api(`/empleados/${emp.id}/quitar-llave`, { metodo: 'POST' }); aviso('Llave quitada. El trabajador puede registrar la de su nuevo celular.'); cargar(); } catch (ex) { aviso(ex.message, 'error'); }
        return;
      }
      case 'estatus': {
        if (emp.activo) {
          const r = await dialogo({
            titulo: `Dar de baja a ${emp.nombre}`,
            cuerpo: html`<p>Ya no podrá ingresar ni checar. Sus registros se conservan para cualquier consulta de la autoridad
                (las disposiciones de la STPS piden conservarlos al menos un año después de terminada la relación laboral).</p>
              <label>Último día de trabajo <input type="date" name="ultimo_dia" required value="${hoyISO()}" max="${hoyISO()}" min="${hoyISO(-31)}">
                <small>Después de esta fecha ya no se esperan jornadas ni se marcan faltas.</small></label>
              <label>Motivo <textarea name="motivo" required maxlength="300" rows="2"></textarea></label>`,
            acciones: [{ texto: 'Cancelar', valor: 'null', clase: 'secundario' }, { texto: 'Dar de baja', valor: 'ok', clase: 'peligro', enviar: true }],
          });
          if (!r) return;
          try { await api(`/empleados/${emp.id}/estatus`, { metodo: 'POST', datos: { activo: false, motivo: r.datos.motivo, ultimo_dia: r.datos.ultimo_dia } }); aviso('Baja registrada.'); cargar(); } catch (ex) { aviso(ex.message, 'error'); }
        } else {
          const r = await dialogo({
            titulo: `Reactivar a ${emp.nombre}`,
            cuerpo: html`${emp.ultimo_dia ? html`<p>Último día de trabajo registrado: ${fechaLarga(emp.ultimo_dia)}.</p>` : ''}
              <label>Primer día de trabajo al reingresar <input type="date" name="reingreso" required value="${hoyISO()}" max="${hoyISO()}" min="${hoyISO(-31)}">
                <small>Los días entre la baja y el reingreso no cuentan como faltas.</small></label>`,
            acciones: [{ texto: 'Cancelar', valor: 'null', clase: 'secundario' }, { texto: 'Reactivar', valor: 'ok', clase: 'primario', enviar: true }],
          });
          if (!r) return;
          try { await api(`/empleados/${emp.id}/estatus`, { metodo: 'POST', datos: { activo: true, reingreso: r.datos.reingreso } }); aviso('Trabajador reactivado.'); cargar(); } catch (ex) { aviso(ex.message, 'error'); }
        }
      }
    }
  });

  await cargar();
  return () => document.removeEventListener('change', alCambiarRol);
}
