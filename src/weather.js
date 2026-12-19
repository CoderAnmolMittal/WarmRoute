// Cold Night Priority: fetch tonight's forecast low for every shelter from Open-Meteo
// (free, no API key). Runs on an EventBridge schedule in AWS.
export async function fetchTonightLows(places, { fetchImpl = fetch } = {}) {
  if (!places.length) return {};
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', places.map((p) => p.lat).join(','));
  url.searchParams.set('longitude', places.map((p) => p.lng).join(','));
  url.searchParams.set('daily', 'temperature_2m_min');
  url.searchParams.set('timezone', 'Asia/Kolkata');
  url.searchParams.set('forecast_days', '2');
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Open-Meteo returned ${res.status}`);
  const data = await res.json();
  const rows = Array.isArray(data) ? data : [data];
  const out = {};
  places.forEach((p, i) => {
    // Tonight's low is the minimum of today and tomorrow morning.
    const mins = rows[i]?.daily?.temperature_2m_min?.filter((x) => typeof x === 'number') || [];
    if (mins.length) out[p.id] = Math.round(Math.min(...mins) * 10) / 10;
  });
  return out;
}
