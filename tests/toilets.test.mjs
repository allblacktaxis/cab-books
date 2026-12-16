// Cab Books toilets map: run with  node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
const T = await import('../netlify/lib/toilets.mjs');

const ALL = r => [0, 1, 2, 3, 4, 5, 6].map(() => r);

test('opening hours: the formats the councils and TfL use', () => {
  assert.deepEqual(T.parseRanges('08.00 - 18.00'), [[480, 1080]]);
  assert.deepEqual(T.parseRanges('1100-2300'), [[660, 1380]]);
  assert.deepEqual(T.parseRanges('CLOSED'), []);
  assert.deepEqual(T.parseRanges('05:30-10:00 and 15:30-19:30'), [[330, 600], [930, 1170]]);
  assert.deepEqual(T.parseRange('00:00-00:00'), [0, 1440]);
  assert.deepEqual(T.parseRange('16:00-02:00'), [960, 1560]);
  assert.deepEqual(T.parseHoursText('Monday - Friday: 8am - 10pm Saturday - Sunday: 8am - 10pm'), ALL([[480, 1320]]));
  assert.deepEqual(T.parseHoursText('Mon to Fri 05:00-15:00'), [[[300, 900]], [[300, 900]], [[300, 900]], [[300, 900]], [[300, 900]], [], []]);
  assert.deepEqual(T.parseHoursText('Mon - Fri, 10am - 4pm; Sat, 11am to 3.30pm'), [[[600, 960]], [[600, 960]], [[600, 960]], [[600, 960]], [[600, 960]], [[660, 930]], []]);
  assert.deepEqual(T.parseHoursText('8.30am - 8pm, Monday to Saturday'), [[[510, 1200]], [[510, 1200]], [[510, 1200]], [[510, 1200]], [[510, 1200]], [[510, 1200]], []]);
  assert.deepEqual(T.parseHoursText('9am to 10pm daily'), ALL([[540, 1320]]));
  assert.deepEqual(T.parseHoursText('7pm - 5am'), ALL([[1140, 1740]]));
  assert.deepEqual(T.parseHoursText('Fri: 12pm - 00:30am'), [[], [], [], [], [[720, 1470]], [], []]);
  assert.deepEqual(T.parseHoursText('Monday - Saturday: 9am - 4pm Sunday: ClosedBank Holidays: 10am - 4pm.'), [[[540, 960]], [[540, 960]], [[540, 960]], [[540, 960]], [[540, 960]], [[540, 960]], []]);
  assert.ok(T.is24(T.parseHoursText('Open 24 hours')));
  // Not sure enough: no answer rather than a wrong one.
  assert.equal(T.parseHoursText('Daily'), null);
  assert.equal(T.parseHoursText('Daily until 20:00'), null);
  assert.equal(T.parseHoursText('Daytime'), null);
  assert.equal(T.parseHoursText('Mon – Sat, 11am to 3.30pm; library card and pin needed before 12 noon'), null);
});

test('open now, including past midnight', () => {
  const w = T.parseHoursText('Fri: 12pm - 00:30am');
  assert.equal(T.openAt(w, 4, 13 * 60), true);   // Friday 1pm
  assert.equal(T.openAt(w, 5, 15), true);        // Saturday 00:15, still Friday night
  assert.equal(T.openAt(w, 5, 45), false);       // Saturday 00:45
  assert.equal(T.openAt(w, 3, 13 * 60), false);  // Thursday
  assert.equal(T.openAt(null, 0, 0), null);
  assert.equal(T.formatWeek(T.parseHoursText('Mon to Fri 05:00-15:00')), 'Mon–Fri 05:00–15:00; Sat–Sun closed');
  assert.equal(T.formatWeek(T.week24()), 'Open 24 hours');
});

const tm = (id, lon, lat, extra) => Object.assign({ id, active: true, areas: { name: 'Westminster' }, location: { coordinates: [lon, lat] },
  name: 'Loo ' + id, notes: null, no_payment: true, opening_times: null, verified_at: null, updated_at: '2016-01-01T00:00:00Z' }, extra);

test('Toilet Map: kept only if an official list confirms it or it was checked in the last 3 years', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  const list = T.toiletMapRecords([
    tm('old', -0.13, 51.51),                                            // not checked since 2016: dropped
    tm('fresh', -0.14, 51.52, { verified_at: '2025-06-01T00:00:00Z' }), // checked 2025: kept
    tm('nearcouncil', -0.0990, 51.5143),                                // old, but the City's list has it: merged
    tm('elsewhere', -0.14, 51.52, { areas: { name: 'Chelmsford' } }),   // outside the map's boroughs
    tm('ldn', -0.15, 51.53, { updated_at: '2024-01-02T00:00:00Z', notes: 'Customers only' })
  ]);
  assert.equal(list.length, 4);
  const city = T.cityRecords([{ geometry: { coordinates: [-0.09936, 51.51434] }, properties: { OBJECTID: 15, NAME: 'Paternoster', OPEN_MONDAY_TO_FRIDAY: '08.00 - 18.00', OPEN_SATURDAY: '09.00 - 17.00', OPEN_SUNDAY: 'Closed', NOTES: '50p charge or RADAR key.' } }], false);
  const g = T.buildToilets({ tm: { list, at: now }, city: { list: city, at: now } }, now);
  const ids = g.features.map(f => f.properties.id).sort();
  assert.deepEqual(ids, ['city:15', 'tm:fresh', 'tm:ldn']);
  const p = g.features.find(f => f.properties.id === 'city:15').properties;
  assert.equal(p.trust, 'official'); assert.equal(p.fee, 'paid'); assert.equal(p.sources.length, 2);
  assert.equal(p.hours, 'Mon–Fri 08:00–18:00; Sat 09:00–17:00; Sun closed');
  assert.equal(g.features.find(f => f.properties.id === 'tm:ldn').properties.access, 'customers');
  assert.equal(g.metadata.stats.tmTooOld, 1);
});

test('known closures are shown until their end date', () => {
  const list = T.toiletMapRecords([tm('3950a3d6253376394d9ca436', -0.13, 51.49, { verified_at: '2026-01-01T00:00:00Z' })]);
  const before = T.buildToilets({ tm: { list, at: 0 } }, Date.parse('2026-12-16'));
  assert.equal(before.features[0].properties.status, 'reported_closed');
  const after = T.buildToilets({ tm: { list, at: 0 } }, Date.parse('2027-02-02'));
  assert.equal(after.features[0].properties.status, 'listed');
});

test('TfL: one point per station, ticket barriers decide access', () => {
  const pts = [{ StationUniqueId: 'HUBX', Lat: '51.5', Lon: '-0.1' }, { StationUniqueId: 'HUBY', Lat: '51.6', Lon: '-0.2' }];
  const L = [
    { Station: 'Xford', StationUniqueId: 'HUBX', Type: 'Male', IsInsideGateLine: 'TRUE', IsFeeCharged: 'FALSE', Location: 'Platform 1', OpeningHours: 'Daily' },
    { Station: 'Yham', StationUniqueId: 'HUBY', Type: 'Female', IsInsideGateLine: 'FALSE', IsFeeCharged: 'FALSE', Location: 'Ticket hall', OpeningHours: 'Daily 07:00-19:00' }
  ];
  const r = T.tflRecords(L, pts, '2026-10-20');
  assert.equal(r.length, 2);
  assert.equal(r.find(x => x.id === 'tfl:HUBX').access, 'ticket');
  const g = T.buildToilets({ tfl: { list: r, at: 1 } }, Date.parse('2026-12-16'));
  assert.deepEqual(g.features.map(f => f.properties.id), ['tfl:HUBY']); // ticket-only toilets are left out
  assert.equal(g.metadata.stats.ticketOnly, 1);
  const y = r.find(x => x.id === 'tfl:HUBY');
  assert.equal(y.access, 'public'); assert.equal(y.fee, 'free'); assert.deepEqual(y.week, ALL([[420, 1140]]));
});

test('pubs: night clubs left out, one per business', () => {
  const r = T.pubRecords([
    { FHRSID: 1, BusinessName: 'The Red Lion', geocode: { longitude: '-0.13', latitude: '51.51' }, AddressLine1: '1 Street', PostCode: 'W1' },
    { FHRSID: 1, BusinessName: 'The Red Lion', geocode: { longitude: '-0.13', latitude: '51.51' } },
    { FHRSID: 2, BusinessName: '404 Club', geocode: { longitude: '-0.13', latitude: '51.51' } },
    { FHRSID: 3, BusinessName: 'No Location Arms', geocode: { longitude: null, latitude: null } }
  ], 'Westminster');
  assert.deepEqual(r.map(x => x.name), ['The Red Lion']);
  const g = T.buildPubs({ pubs_120: { list: r, at: 1 } });
  assert.equal(g.features[0].properties.category, 'pub');
  assert.equal(g.features[0].properties.access, 'customers');
});

test('zip and CSV readers', async () => {
  const zlib = await import('node:zlib');
  const data = Buffer.from('a,b\n"x, y",2\n');
  const comp = zlib.deflateRawSync(data), name = Buffer.from('T.csv');
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
  const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(8, 10); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(0, 42);
  const cdOff = local.length + name.length + comp.length;
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(cen.length + name.length, 12); end.writeUInt32LE(cdOff, 16);
  const files = T.unzip(Buffer.concat([local, name, comp, cen, name, end]));
  assert.deepEqual(T.parseCSV(files['T.csv'].toString()), [{ a: 'x, y', b: '2' }]);
});
