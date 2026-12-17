// Ayudas para mapas con Leaflet + OpenStreetMap
import { esc } from '../ui.js';
export const CENTRO_MX = [19.4326, -99.1332];

export function crearMapa(el, { centro = CENTRO_MX, zoom = 11 } = {}) {
  if (!window.L) {
    el.textContent = 'No se pudo cargar el mapa.';
    return null;
  }
  const mapa = L.map(el, { scrollWheelZoom: false }).setView(centro, zoom);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; colaboradores de OpenStreetMap',
  }).addTo(mapa);
  // Recalcula el tamaño cuando el contenedor ya tiene medidas; si el mapa se quitó antes, no hace nada
  setTimeout(() => { if (mapa._container?.isConnected && mapa._loaded) mapa.invalidateSize(); }, 50);
  return mapa;
}

/**
 * Quita un mapa sin errores aunque esté a media animación o su contenedor ya no exista
 * (salir rápido del tablero daba "Cannot read properties of undefined (reading '_leaflet_pos')").
 */
export function quitarMapa(mapa) {
  if (!mapa) return;
  try { mapa.stop(); } catch { /* */ }
  try { mapa.off(); mapa.remove(); } catch { /* */ }
}

export function marcador(lat, lng, texto, clase = '') {
  const icon = L.divIcon({ className: `marcador ${esc(clase)}`, html: `<span>${esc(texto)}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] });
  return L.marker([lat, lng], { icon });
}

/**
 * Editor de un punto con radio dentro de un diálogo: mapa, búsqueda de dirección y "Estoy aquí".
 * Espera dentro de `cont`: #mapa-editor, #buscar-dir, #btn-buscar, #btn-aqui y un input [name=radio_m].
 * alEncontrar(direccion) se llama cuando la búsqueda encuentra una dirección.
 */
export function editorUbicacion(cont, { punto = null, alEncontrar, avisar } = {}) {
  const radioInput = cont.querySelector('[name=radio_m]');
  const radio = () => Number(radioInput?.value) || 150;
  let circulo = null;
  let pin = null;
  const mapa = crearMapa(cont.querySelector('#mapa-editor'), { centro: punto || CENTRO_MX, zoom: punto ? 17 : 11 });
  const colocar = (latlng, centrar = false) => {
    punto = [Number(latlng[0].toFixed(6)), Number(latlng[1].toFixed(6))];
    if (!mapa) return;
    if (circulo) circulo.remove();
    if (pin) pin.remove();
    circulo = L.circle(punto, { radius: radio(), color: '#2f5d8a', weight: 2, fillOpacity: 0.15 }).addTo(mapa);
    pin = L.marker(punto, { draggable: true }).addTo(mapa);
    pin.on('dragend', () => { const p = pin.getLatLng(); colocar([p.lat, p.lng]); });
    if (centrar) mapa.setView(punto, 17);
  };
  if (mapa) {
    if (punto) colocar(punto);
    mapa.on('click', (e) => colocar([e.latlng.lat, e.latlng.lng]));
    radioInput?.addEventListener('input', () => circulo?.setRadius(radio()));
  }
  cont.querySelector('#btn-aqui')?.addEventListener('click', () => {
    if (!navigator.geolocation) return avisar?.('Este dispositivo no da ubicación.');
    navigator.geolocation.getCurrentPosition((p) => colocar([p.coords.latitude, p.coords.longitude], true),
      () => avisar?.('No se pudo obtener su ubicación.'), { enableHighAccuracy: true, timeout: 15000 });
  });
  const campo = cont.querySelector('#buscar-dir');
  const buscar = async () => {
    const q = campo.value.trim();
    if (!q) return;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=es&q=${encodeURIComponent(q)}`);
      const [res] = await r.json();
      if (!res) return avisar?.('No se encontró esa dirección. Pruebe con calle, colonia y ciudad.');
      colocar([Number(res.lat), Number(res.lon)], true);
      alEncontrar?.(res.display_name.slice(0, 250));
    } catch { avisar?.('No se pudo consultar el buscador de direcciones.'); }
  };
  cont.querySelector('#btn-buscar')?.addEventListener('click', buscar);
  campo?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); buscar(); } });
  return {
    punto: () => punto,
    refrescar: () => { if (mapa) { mapa.invalidateSize(); if (punto) mapa.setView(punto, 17); } },
    destruir: () => quitarMapa(mapa),
  };
}
