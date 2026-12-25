// Pruebas del módulo de cálculo del diagnóstico de la reforma (sitio/diagnostico/calculos.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  limitesDelAnio, diagnosticarCentro, diasEntre, hoyMexico, minutosDeHora, minutosDelDia,
  calcularPuesto, extraPorAnio, totales, mensajeKit, enlaceKit, OBLIGACION,
} from '../sitio/diagnostico/calculos.js';
import { limitesDelAnio as limitesDelServidor } from '../server/services/jornada.js';

const H = 60;
const dia = (entrada, salida, comida = 0) => ({ trabaja: true, entrada, salida, comida });
const libre = { trabaja: false };
/** Horario igual en los días marcados con 1 ('1111100' = lunes a viernes) */
const horario = (patron, entrada, salida, comida = 0) => [...patron].map((c) => (c === '1' ? dia(entrada, salida, comida) : libre));

test('los límites por año son los mismos que usa el sistema', () => {
  for (let anio = 2024; anio <= 2032; anio++) assert.deepEqual(limitesDelAnio(anio), limitesDelServidor(anio), `año ${anio}`);
  assert.equal(limitesDelAnio(2027).jornada_semanal_h, 46);
  assert.equal(limitesDelAnio(2030).jornada_semanal_h, 40);
  assert.equal(limitesDelAnio(2030).extra_doble_h, 12);
});

test('las fechas por tamaño son las mismas que muestra la página principal', () => {
  const pagina = fs.readFileSync(new URL('../sitio/index.html', import.meta.url), 'utf8');
  const larga = (f) => new Intl.DateTimeFormat('es-MX', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(f + 'T12:00:00Z'));
  for (const r of OBLIGACION) {
    const patron = new RegExp(`<div class="fecha">${larga(r.fecha)}</div>[\\s\\S]{0,120}<div class="cuantos">${r.rango}`);
    assert.match(pagina, patron, `${r.rango}: ${larga(r.fecha)}`);
  }
  assert.match(pagina, /<div class="cuantos">1 a 10<\/div>\s*<p>No están obligados/);
});

test('fechas y días restantes por centro de trabajo', () => {
  const hoy = '2026-12-23';
  assert.equal(diasEntre('2026-12-23', '2027-05-01'), 129);
  assert.deepEqual(diagnosticarCentro(251, hoy), { valido: true, obligado: true, rango: '251 o más', fecha: '2027-05-01', dias: 129, vigente: false });
  assert.equal(diagnosticarCentro(1200, hoy).fecha, '2027-05-01');
  assert.equal(diagnosticarCentro(250, hoy).fecha, '2029-01-01');
  assert.equal(diagnosticarCentro(51, hoy).fecha, '2029-01-01');
  assert.equal(diagnosticarCentro(51, hoy).dias, 740);
  assert.equal(diagnosticarCentro(50, hoy).fecha, '2030-01-01');
  assert.equal(diagnosticarCentro(11, hoy).fecha, '2030-01-01');
  assert.deepEqual(diagnosticarCentro(10, hoy), { valido: true, obligado: false, rango: '1 a 10' });
  assert.equal(diagnosticarCentro(1, hoy).obligado, false);
  for (const malo of [0, -3, 2.5, NaN, null, '30']) assert.equal(diagnosticarCentro(malo, hoy).valido, false, String(malo));
  // Ya llegó la fecha
  assert.deepEqual(diagnosticarCentro(300, '2027-05-01'), { valido: true, obligado: true, rango: '251 o más', fecha: '2027-05-01', dias: 0, vigente: true });
  assert.equal(diagnosticarCentro(300, '2028-02-10').dias, 0);
});

test('hoy se toma en la hora de la Ciudad de México', () => {
  assert.equal(hoyMexico(new Date('2027-01-01T03:00:00Z')), '2026-12-31'); // 21:00 del 31 en CDMX
  assert.equal(hoyMexico(new Date('2027-01-01T07:00:00Z')), '2027-01-01');
});

test('horas y duración de un día', () => {
  assert.equal(minutosDeHora('09:30'), 570);
  assert.equal(minutosDeHora('7:05'), 425);
  for (const malo of ['24:00', '12:60', '', null, 'nueve']) assert.ok(Number.isNaN(minutosDeHora(malo)), String(malo));
  assert.equal(minutosDelDia(dia('09:00', '18:00', 60)), 8 * H);
  assert.equal(minutosDelDia(dia('22:00', '06:00', 30)), 7.5 * H); // termina al día siguiente
  assert.equal(minutosDelDia(dia('08:00', '08:00')), 24 * H);
  assert.ok(Number.isNaN(minutosDelDia(dia('09:00', '10:00', 60)))); // la comida se come toda la jornada
  assert.ok(Number.isNaN(minutosDelDia(dia('09:00', '', 0))));
});

test('lunes a viernes de 8 h no genera extra en ningún año', () => {
  const p = { personas: 12, salarioDiario: 400, dias: horario('1111100', '09:00', '18:00', 60) };
  for (const anio of [2027, 2028, 2029, 2030]) {
    const r = calcularPuesto(p, anio);
    assert.equal(r.semana_min, 40 * H);
    assert.equal(r.extra_min, 0);
    assert.equal(r.alertas.excede_semana, false);
    assert.equal(r.costo.persona.total, 0);
  }
});

test('lunes a sábado de 8 h: 2 h dobles en 2027 y 8 h en 2030', () => {
  const p = { personas: 10, salarioDiario: 400, dias: horario('1111110', '09:00', '18:00', 60) };
  const r27 = calcularPuesto(p, 2027);
  assert.equal(r27.semana_min, 48 * H);
  assert.equal(r27.extra_min, 2 * H);
  assert.equal(r27.dobles_min, 2 * H);
  assert.equal(r27.triples_min, 0);
  assert.deepEqual(r27.extra_por_dia, [0, 0, 0, 0, 0, 2 * H, 0]); // la extra cae en el último día de la semana
  assert.equal(r27.horas_diarias, 8);
  assert.equal(r27.costo.salario_hora, 50); // 400 / 8
  assert.deepEqual(r27.costo.persona, { dobles: 200, triples: 0, extra: 200, prima: 0, total: 200 });
  assert.equal(r27.costo.puesto.total, 2000);
  assert.equal(r27.costo.puesto_anual.total, 104000);
  assert.deepEqual(r27.alertas.dias_extra_mas_4h, []);

  const r30 = calcularPuesto(p, 2030);
  assert.equal(r30.extra_min, 8 * H);
  assert.equal(r30.dobles_min, 8 * H);
  assert.equal(r30.costo.persona.dobles, 800);
  assert.deepEqual(r30.alertas.dias_extra_mas_4h, [5]); // el sábado entero es extra: 8 h

  assert.deepEqual(extraPorAnio(p), [
    { anio: 2027, extra_min: 2 * H }, { anio: 2028, extra_min: 4 * H }, { anio: 2029, extra_min: 6 * H }, { anio: 2030, extra_min: 8 * H },
  ]);
});

test('dobles, triples y lo que pasa del máximo legal', () => {
  // 6 días de 10 h = 60 h. En 2027: 14 h extra = 9 dobles + 4 triples + 1 fuera de ley (también triple)
  const p = { personas: 1, salarioDiario: 500, dias: horario('1111110', '07:00', '18:00', 60) };
  const r = calcularPuesto(p, 2027);
  assert.equal(r.extra_min, 14 * H);
  assert.equal(r.dobles_min, 9 * H);
  assert.equal(r.triples_min, 5 * H);
  assert.equal(r.fuera_de_ley_min, 1 * H);
  assert.equal(r.alertas.fuera_de_ley, true);
  assert.equal(r.costo.salario_hora, 50); // 500 / 10 h de su jornada diaria
  assert.deepEqual(r.costo.persona, { dobles: 900, triples: 750, extra: 1650, prima: 0, total: 1650 });
  // 2030: 20 h extra = 12 dobles + 8 triples, 4 fuera de ley
  const r30 = calcularPuesto(p, 2030);
  assert.equal(r30.dobles_min, 12 * H);
  assert.equal(r30.triples_min, 8 * H);
  assert.equal(r30.fuera_de_ley_min, 4 * H);
});

test('siete días de 12 h: sin descanso, prima dominical aparte y extra en 4 días', () => {
  const p = { personas: 3, salarioDiario: 360, dias: horario('1111111', '08:00', '20:00') };
  const r = calcularPuesto(p, 2027);
  assert.equal(r.semana_min, 84 * H);
  assert.equal(r.extra_min, 38 * H);
  assert.deepEqual(r.extra_por_dia, [0, 0, 0, 2 * H, 12 * H, 12 * H, 12 * H]);
  assert.equal(r.alertas.sin_descanso, true);
  assert.equal(r.alertas.extra_mas_4_dias, false); // jueves a domingo son 4 días
  assert.deepEqual(r.alertas.dias_mas_12h, []); // 12 h exactas sí se permiten
  assert.deepEqual(r.alertas.dias_extra_mas_4h, [4, 5, 6]);
  assert.equal(r.trabaja_domingo, true);
  assert.equal(r.costo.salario_hora, 30); // 360 / 12
  assert.equal(r.costo.persona.prima, 90); // 25 % de 360
  assert.equal(r.costo.persona.dobles, 540); // 9 h × 30 × 2
  assert.equal(r.costo.persona.triples, 2610); // 29 h × 30 × 3
  assert.equal(r.costo.persona.total, 3240);
  assert.equal(r.costo.puesto.prima, 270);
});

test('más de 12 h en un día y extra en más de 4 días', () => {
  const r = calcularPuesto({ salarioDiario: 0, dias: horario('1111110', '06:00', '19:00') }, 2027); // 13 h × 6 = 78 h
  assert.deepEqual(r.alertas.dias_mas_12h, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(r.extra_por_dia, [0, 0, 0, 6 * H, 13 * H, 13 * H, 0]);
  assert.equal(r.costo, null); // sin salario no hay costo
  // 2030, 8 h diarias los 7 días: las 40 h se cumplen el viernes; sábado y domingo son extra
  assert.deepEqual(calcularPuesto({ dias: horario('1111111', '08:00', '16:00') }, 2030).extra_por_dia, [0, 0, 0, 0, 0, 8 * H, 8 * H]);
  // 2030: 12 + 12 + 12 + 5 = 41 h al jueves → extra de jueves a domingo: 4 días, todavía dentro del límite
  const cuatro = [dia('00:00', '12:00'), dia('00:00', '12:00'), dia('00:00', '12:00'), dia('00:00', '05:00'), dia('00:00', '02:00'), dia('00:00', '02:00'), dia('00:00', '02:00')];
  const r4 = calcularPuesto({ dias: cuatro }, 2030);
  assert.deepEqual(r4.extra_por_dia, [0, 0, 0, 1 * H, 2 * H, 2 * H, 2 * H]);
  assert.equal(r4.alertas.extra_mas_4_dias, false);
  // El mismo horario suma 47 h: en 2027 (46 h) solo el domingo tiene 1 h extra
  assert.deepEqual(calcularPuesto({ dias: cuatro }, 2027).extra_por_dia, [0, 0, 0, 0, 0, 0, 1 * H]);
});

test('extra en más de 4 días de la semana', () => {
  // 2030: un turno de 24 h y uno de 16 h completan las 40 h; luego 5 días con 1 h extra
  const dias = [dia('08:00', '08:00'), dia('08:00', '00:00'), dia('08:00', '09:00'), dia('08:00', '09:00'), dia('08:00', '09:00'), dia('08:00', '09:00'), dia('08:00', '09:00')];
  const r = calcularPuesto({ dias }, 2030);
  assert.deepEqual(r.extra_por_dia, [0, 0, 1 * H, 1 * H, 1 * H, 1 * H, 1 * H]);
  assert.equal(r.alertas.extra_mas_4_dias, true);
  assert.deepEqual(r.alertas.dias_mas_12h, [0, 1]);
});

test('jornada diaria cuando los días duran distinto: se usa el promedio', () => {
  const dias = horario('1111100', '09:00', '18:00', 60);
  dias[5] = dia('09:00', '14:00'); // sábado de 5 h: 45 h a la semana
  const r = calcularPuesto({ personas: 4, salarioDiario: 300, dias }, 2027);
  assert.equal(r.semana_min, 45 * H);
  assert.equal(r.horas_diarias, 7.5);
  assert.equal(r.misma_duracion, false);
  assert.equal(r.costo.salario_hora, 40);
  assert.equal(r.extra_min, 0);
  const r30 = calcularPuesto({ personas: 4, salarioDiario: 300, dias }, 2030);
  assert.equal(r30.extra_min, 5 * H);
  assert.equal(r30.costo.persona.dobles, 400); // 5 h × 40 × 2
});

test('turno nocturno que cruza la medianoche', () => {
  const r = calcularPuesto({ salarioDiario: 420, dias: horario('1111110', '22:00', '06:00', 30) }, 2027); // 7.5 h × 6 = 45 h
  assert.equal(r.semana_min, 45 * H);
  assert.equal(r.extra_min, 0);
  assert.equal(r.horas_diarias, 7.5);
  assert.equal(calcularPuesto({ salarioDiario: 420, dias: horario('1111110', '22:00', '06:00', 30) }, 2030).extra_min, 5 * H);
});

test('días mal capturados se ignoran y se informan', () => {
  const dias = horario('1111100', '09:00', '18:00', 60);
  dias[2] = dia('09:00', '');
  const r = calcularPuesto({ dias }, 2027);
  assert.deepEqual(r.errores, [2]);
  assert.equal(r.dias_trabajados, 4);
  assert.equal(r.minutos_por_dia[2], null);
});

test('totales de varios puestos', () => {
  const a = calcularPuesto({ personas: 10, salarioDiario: 400, dias: horario('1111110', '09:00', '18:00', 60) }, 2027);
  const b = calcularPuesto({ personas: 3, salarioDiario: 360, dias: horario('1111111', '08:00', '20:00') }, 2027);
  const c = calcularPuesto({ personas: 2, dias: horario('1111110', '09:00', '18:00', 60) }, 2027);
  const t = totales([a, b, c]);
  assert.deepEqual(t.semana, { extra: 2000 + 9450, prima: 270, total: 2000 + 9450 + 270 });
  assert.equal(t.anio.total, (2000 + 9450 + 270) * 52);
  assert.equal(t.sin_salario, 1);
});

test('mensaje de WhatsApp para dudas del kit', () => {
  assert.equal(mensajeKit(),
    'Hola. Hice el diagnóstico de la reforma de jornada laboral en jornadalibre.tech y tengo una duda sobre el kit.');
  const url = enlaceKit();
  assert.ok(url.startsWith('https://wa.me/525653481370?text='));
  assert.equal(decodeURIComponent(url.split('text=')[1]), mensajeKit());
});

test('botón de compra del kit en la página', () => {
  const html = fs.readFileSync(new URL('../sitio/diagnostico/index.html', import.meta.url), 'utf8');
  const boton = html.match(/<a [^>]*href="https:\/\/pay\.hotmart\.com\/M109159614L\?off=upvkkpqk"[^>]*>(.*?)<\/a>/);
  assert.ok(boton, 'falta el enlace de Hotmart');
  assert.match(boton[0], /target="_blank"/);
  assert.match(boton[0], /rel="noopener"/);
  assert.equal(boton[1].replace(/<[^>]+>/g, '').trim(), 'Obtener el kit completo – $490');
  assert.ok(html.includes('Excel, 5 formatos en Word, checklist y guía. Pago seguro con Hotmart.'));
  assert.ok(!html.includes('Avísame cuando salga el kit'));
  assert.ok(html.includes('id="kit-dudas"'));
});

test('sección del kit en la portada', () => {
  const html = fs.readFileSync(new URL('../sitio/index.html', import.meta.url), 'utf8');
  const seccion = html.match(/<section [^>]*id="kit">[\s\S]*?<\/section>/)?.[0];
  assert.ok(seccion, 'falta la sección del kit');
  assert.match(seccion, /<a [^>]*href="https:\/\/pay\.hotmart\.com\/M109159614L\?off=upvkkpqk" target="_blank" rel="noopener">Comprar el kit — \$490<\/a>/);
  assert.ok(seccion.includes('$490'));
  assert.ok(seccion.includes('no sustituye asesoría legal'));
});
