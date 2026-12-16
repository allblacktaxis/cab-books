// Cab Books – keeps the toilets map's sources up to date (Matt, 16 Dec 2026).
// Runs every hour, but only downloads a source when its saved copy is more than a week old, so each
// source is asked about once a week. A source that fails or looks incomplete keeps its last good copy
// and is tried again 6 hours later. Toilet sources go first, then the pubs, one borough at a time,
// stopping after about 15 seconds (Netlify allows a scheduled function 30).
// The first runs after going live fill everything in within a few hours; until then the map shows
// TaxiTracker's file without its OpenStreetMap-only toilets. Needs FIREBASE_SERVICE_ACCOUNT.
import { serviceAccount } from '../lib/firestore.mjs';
import { TOILET_PARTS, PUB_PARTS, fetchPart } from '../lib/toilets.mjs';
import { readStatus, saveStatus, savePart } from '../lib/toilets-store.mjs';

export const config = { schedule: '41 * * * *' };

const WEEK = 7 * 864e5, RETRY = 6 * 36e5, BUDGET = 15000;

// Which parts to download now, most needed first.
export function dueParts(status, now) {
  const due = [];
  for (const p of TOILET_PARTS.concat(PUB_PARTS)) {
    const s = status[p] || {};
    if (s.at && now - s.at < WEEK) continue;
    if (s.tried && now - s.tried < RETRY) continue;
    due.push({ p, at: s.at || 0, toilets: TOILET_PARTS.includes(p) });
  }
  return due.sort((a, b) => (b.toilets - a.toilets) || (a.at - b.at)).map(x => x.p);
}

export async function refresh(sa, now = Date.now(), f = fetch) {
  const status = await readStatus(sa), done = [];
  for (const p of dueParts(status, now)) {
    if (Date.now() - now > BUDGET) break;
    const s = Object.assign({}, status[p]);
    s.tried = Date.now();
    try {
      const list = await fetchPart(p, f);
      await savePart(sa, p, list, s.tried);
      Object.assign(s, { at: s.tried, count: list.length, error: '' });
      done.push(p + ' ' + list.length);
    } catch (e) {
      s.error = String((e && e.message) || e).slice(0, 200);
      done.push(p + ' failed: ' + s.error);
    }
    status[p] = s;
    await saveStatus(sa, status);
  }
  return done;
}

export default async () => {
  const sa = serviceAccount();
  if (!sa) { console.log('toilets-refresh: FIREBASE_SERVICE_ACCOUNT is not set'); return new Response('not set up', { status: 503 }); }
  try {
    const done = await refresh(sa);
    console.log('toilets-refresh:', done.length ? done.join('; ') : 'everything is up to date');
    return new Response('ok');
  } catch (e) {
    console.log('toilets-refresh failed:', e && e.message);
    return new Response('failed', { status: 500 });
  }
};
