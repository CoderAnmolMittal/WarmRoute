// Demo data for a Delhi winter night. Place names are real neighbourhoods; the shelters,
// donors and counts are made up for the demo.
export const DEMO_PASSWORD = 'WarmRoute2026';
export const DEMO_ACCOUNTS = [
  { role: 'volunteer', email: 'volunteer@demo.warmroute.app', name: 'Aarav Sharma' },
  { role: 'donor', email: 'donor@demo.warmroute.app', name: 'Priya Mehta' },
  { role: 'shelter', email: 'shelter@demo.warmroute.app', name: 'Ramesh Kumar' },
];

const code = (n) => String(n).padStart(4, '0');

export function seedData(now, ids = {}) {
  const s = (id, name, lat, lng, needs, tonightLowC, extra = {}) => ({
    id, name, lat, lng, needs, version: 1, needsUpdatedAt: now, kind: 'shelter',
    tonightLowC, weatherAt: now, weatherSource: 'demo', verified: true, verifiedAt: now,
    capacity: 60, phone: '011-2' + String(Math.abs(lat * 1e6) | 0).slice(-7), address: `${name}, Delhi`,
    deliveryCode: code((lat * 1e4) % 10000 | 0), ownerId: null, createdAt: now - 30 * 86400000, ...extra,
  });
  const shelters = [
    s('sh-kashmere', 'Kashmere Gate night shelter', 28.6675, 77.228, { blankets: 40, jackets: 15, kidswear: 10 }, 5.8, { ownerId: ids.shelter || null, deliveryCode: '4821' }),
    s('sh-nizamuddin', 'Nizamuddin night shelter', 28.5893, 77.2507, { blankets: 25, jackets: 10, kidswear: 20 }, 7.4),
    s('sh-aiims', 'AIIMS patient-family shelter', 28.5672, 77.21, { blankets: 30, jackets: 5, kidswear: 0 }, 7.9),
    s('sh-sarai', 'Sarai Kale Khan night shelter', 28.5889, 77.258, { blankets: 10, jackets: 20, kidswear: 5 }, 6.9),
    s('sh-jahangirpuri', 'Jahangirpuri night shelter', 28.728, 77.17, { blankets: 35, jackets: 10, kidswear: 15 }, 3.9),
  ];
  const donor = { donorId: ids.donor || 'seed-donor', donorName: 'Priya Mehta', donorPhone: '9810012345' };
  const rwa = { donorId: 'seed-rwa', donorName: 'Lajpat Nagar RWA', donorPhone: '9811198765' };
  const b = (id, who, items, note, minsAgo, pickup, pickupCode) => ({
    id, ...who, items, note, status: 'available', createdAt: now - minsAgo * 60000, pickup, pickupCode, window: 'Today, 6 – 10 PM',
  });
  const P = (area, lat, lng, address) => ({ area, lat, lng, address });
  const bundles = [
    b('B-1001', rwa, { blankets: 20, jackets: 0, kidswear: 0 }, 'Heavy razais, needs a scooter at least', 180, P('Lajpat Nagar', 28.5677, 77.2433, 'RWA office, Block C, Lajpat Nagar II'), '7314'),
    b('B-1002', donor, { blankets: 0, jackets: 8, kidswear: 6 }, 'From my building drive', 150, P('Lajpat Nagar', 28.5702, 77.2401, 'Flat 4B, Amar Colony, Lajpat Nagar IV'), '2290'),
    b('B-1003', rwa, { blankets: 25, jackets: 5, kidswear: 0 }, '', 120, P('Rohini Sector 9', 28.7158, 77.113, 'Community hall, Sector 9, Rohini'), '5106'),
    b('B-1004', donor, { blankets: 0, jackets: 0, kidswear: 12 }, 'New, with tags', 90, P('Rohini Sector 9', 28.7172, 77.1101, 'House 112, Pocket 3, Sector 9, Rohini'), '8843'),
    b('B-1005', rwa, { blankets: 15, jackets: 10, kidswear: 0 }, 'Office donation', 60, P('Mayur Vihar', 28.6046, 77.295, 'Gate 2, Mayur Vihar Phase 1'), '3378'),
    b('B-1006', donor, { blankets: 10, jackets: 0, kidswear: 8 }, '', 30, P('Mayur Vihar', 28.6071, 77.2922, 'Tower 7, Mayur Vihar Phase 1'), '6152'),
  ];
  return { shelters, bundles };
}
