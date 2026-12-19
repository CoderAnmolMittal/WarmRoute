// Demo data for a Delhi winter night. Place names are neighbourhoods; the hubs,
// shelters and counts are made up for the demo.
export function seedData(now) {
  const hubs = [
    { id: 'hub-lajpat', name: 'Lajpat Nagar collection point', lat: 28.5677, lng: 77.2433, area: 'South Delhi' },
    { id: 'hub-rohini', name: 'Rohini Sector 9 collection point', lat: 28.7158, lng: 77.113, area: 'North West Delhi' },
    { id: 'hub-mayur', name: 'Mayur Vihar collection point', lat: 28.6046, lng: 77.295, area: 'East Delhi' },
  ];
  const s = (id, name, lat, lng, needs, tonightLowC) => ({
    id, name, lat, lng, needs, version: 1, needsUpdatedAt: now,
    tonightLowC, weatherAt: now, weatherSource: 'demo',
  });
  const shelters = [
    s('sh-kashmere', 'Kashmere Gate night shelter', 28.6675, 77.228, { blankets: 40, jackets: 15, kidswear: 10 }, 5.8),
    s('sh-nizamuddin', 'Nizamuddin night shelter', 28.5893, 77.2507, { blankets: 25, jackets: 10, kidswear: 20 }, 7.4),
    s('sh-aiims', 'AIIMS patient-family shelter', 28.5672, 77.21, { blankets: 30, jackets: 5, kidswear: 0 }, 7.9),
    s('sh-sarai', 'Sarai Kale Khan night shelter', 28.5889, 77.258, { blankets: 10, jackets: 20, kidswear: 5 }, 6.9),
    s('sh-jahangirpuri', 'Jahangirpuri night shelter', 28.728, 77.17, { blankets: 35, jackets: 10, kidswear: 15 }, 3.9),
  ];
  const b = (id, hubId, items, note, minsAgo) => ({
    id, hubId, items, note, status: 'available', createdAt: now - minsAgo * 60000,
  });
  const bundles = [
    b('B-1001', 'hub-lajpat', { blankets: 20, jackets: 0, kidswear: 0 }, 'Heavy razais from RWA drive', 180),
    b('B-1002', 'hub-lajpat', { blankets: 0, jackets: 8, kidswear: 6 }, 'School collection', 150),
    b('B-1003', 'hub-rohini', { blankets: 25, jackets: 5, kidswear: 0 }, '', 120),
    b('B-1004', 'hub-rohini', { blankets: 0, jackets: 0, kidswear: 12 }, 'New, with tags', 90),
    b('B-1005', 'hub-mayur', { blankets: 15, jackets: 10, kidswear: 0 }, 'Office donation', 60),
    b('B-1006', 'hub-mayur', { blankets: 10, jackets: 0, kidswear: 8 }, '', 30),
  ];
  return { hubs, shelters, bundles };
}
