// Leaflet map with OpenStreetMap tiles (no API key), themed via CSS in dark mode.
import { esc, total } from './ui.js';

const COLORS = () => {
  const cs = getComputedStyle(document.documentElement);
  return { shelter: cs.getPropertyValue('--accent').trim(), street: cs.getPropertyValue('--street').trim(), pickup: cs.getPropertyValue('--info').trim(), run: cs.getPropertyValue('--success').trim() };
};

export function createMap(el, { zoom = 11 } = {}) {
  if (!window.L) {
    el.innerHTML = '<div class="empty">Map unavailable</div>';
    return { draw() {} };
  }
  const map = L.map(el, { zoomControl: true, scrollWheelZoom: false }).setView([28.62, 77.21], zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, className: 'osm-tiles',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  let fitted = false;
  return {
    map,
    draw({ shelters = [], pickups = [], runs = [], focus } = {}) {
      const c = COLORS();
      layer.clearLayers();
      const pts = [];
      for (const r of runs) {
        if (!r.from || !r.to) continue;
        L.polyline([[r.from.lat, r.from.lng], [r.to.lat, r.to.lng]], { color: c.run, weight: 3, dashArray: '6 7' }).addTo(layer);
      }
      for (const p of pickups) {
        pts.push([p.lat, p.lng]);
        L.circleMarker([p.lat, p.lng], { radius: 7, color: c.pickup, fillColor: c.pickup, fillOpacity: 0.85, weight: 2 })
          .bindPopup(`<b>Pickup · ${esc(p.area || '')}</b><br/>${total(p.items)} pieces`).addTo(layer);
      }
      for (const s of shelters) {
        pts.push([s.lat, s.lng]);
        const street = s.kind === 'street';
        const need = total(s.unmet);
        L.circleMarker([s.lat, s.lng], {
          radius: street ? 8 : 6 + Math.min(12, need / 6), color: street ? c.street : c.shelter,
          fillColor: street ? c.street : c.shelter, fillOpacity: need ? (street ? 0.9 : 0.55) : 0.15, weight: 2,
        }).bindPopup(`<b>${esc(s.name)}</b><br/>${need ? `${need} pieces still needed` : 'Needs met for now'}${s.tonightLowC != null ? `<br/>${Math.round(s.tonightLowC)}°C tonight` : ''}`).addTo(layer);
      }
      if (focus) map.setView([focus.lat, focus.lng], 12);
      else if (!fitted && pts.length) {
        map.fitBounds(pts, { padding: [24, 24], maxZoom: 13 });
        fitted = true;
      }
      setTimeout(() => map.invalidateSize(), 50);
    },
  };
}

export const legend = () => {
  const c = COLORS();
  return `<div class="legend"><span><i style="background:${c.shelter}"></i>Shelter</span><span><i style="background:${c.street}"></i>Person on the street</span><span><i style="background:${c.pickup}"></i>Pickup</span></div>`;
};
