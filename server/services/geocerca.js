const R = 6371000; // radio terrestre en metros
const rad = (g) => (g * Math.PI) / 180;

export function distanciaMetros(lat1, lng1, lat2, lng2) {
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Determina en qué centro de trabajo está el trabajador.
 * Prioridad: su centro asignado si está dentro; otro centro si está dentro de su geocerca; si no, el más cercano
 * (o el asignado) marcado como fuera de zona.
 */
export function evaluarUbicacion(centros, lat, lng, centroAsignadoId) {
  if (!centros.length) return { centro: null, distancia: null, dentro: false };
  const medidos = centros.map((c) => ({ centro: c, distancia: distanciaMetros(lat, lng, c.lat, c.lng) }));
  const dentro = medidos.filter((m) => m.distancia <= m.centro.radio_m);
  const asignado = medidos.find((m) => m.centro.id === centroAsignadoId);
  if (asignado && asignado.distancia <= asignado.centro.radio_m) return { ...asignado, dentro: true };
  if (dentro.length) {
    dentro.sort((a, b) => a.distancia - b.distancia);
    return { ...dentro[0], dentro: true };
  }
  if (asignado) return { ...asignado, dentro: false };
  medidos.sort((a, b) => a.distancia - b.distancia);
  return { ...medidos[0], dentro: false };
}

export const MODALIDADES = ['presencial', 'ruta', 'remoto'];

/** Zona contra la que se valida a un trabajador remoto (su domicilio de teletrabajo), o null. */
export function zonaDomicilio(emp) {
  if (emp.domicilio_lat == null || emp.domicilio_lng == null) return null;
  return { nombre: 'su domicilio', lat: emp.domicilio_lat, lng: emp.domicilio_lng, radio_m: emp.domicilio_radio_m || 150, es_domicilio: true };
}

/**
 * Evalúa un registro según la modalidad del trabajador.
 * Devuelve { lugar, centro, zona, distancia, dentro } donde dentro es true, false o null (no aplica).
 * - presencial: geocerca del centro (como siempre).
 * - ruta: nunca queda "fuera de zona"; si está dentro de algún centro se anota ese centro.
 * - remoto: geocerca del domicilio registrado; si está en alguna oficina, cuenta como presencial ese día.
 */
export function evaluarRegistro(emp, centros, lat, lng) {
  const modalidad = emp.modalidad || 'presencial';
  if (modalidad === 'presencial') {
    const ub = evaluarUbicacion(centros, lat, lng, emp.centro_id);
    return { lugar: 'centro', centro: ub.centro, zona: ub.centro, distancia: ub.distancia, dentro: ub.centro ? ub.dentro : null };
  }
  const enCentro = centros.length ? evaluarUbicacion(centros, lat, lng, emp.centro_id) : null;
  if (enCentro?.dentro) return { lugar: 'centro', centro: enCentro.centro, zona: enCentro.centro, distancia: enCentro.distancia, dentro: true };
  if (modalidad === 'ruta') return { lugar: 'ruta', centro: null, zona: null, distancia: null, dentro: null };
  const casa = zonaDomicilio(emp);
  if (!casa) return { lugar: 'domicilio', centro: null, zona: null, distancia: null, dentro: null };
  const d = distanciaMetros(lat, lng, casa.lat, casa.lng);
  return { lugar: 'domicilio', centro: null, zona: casa, distancia: d, dentro: d <= casa.radio_m };
}
