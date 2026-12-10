// How many people have sent a wish: the one place the counting service is named, so it can move to a service of
// the owner's own later. read() and addOne() resolve to a whole number, or null when the service cannot be
// reached or answers oddly; they never throw and never wait long. Nothing is sent but the request itself.
//
// The service: Abacus (free public counter, no account). GET /get/<ns>/<key> -> {"value": N}, 404 = nobody yet;
// GET /hit/<ns>/<key> -> the new {"value": N}, creating the key on first use. Anyone can call /hit, so the number
// can be inflated by a stranger (accepted by the owner with this route).
//
// The key defaults to a throwaway one for testing; ?wishkey=namespace/key sets another (the published copy sets the
// real one), ?wishkey=off counts nothing and shows no number.
const SERVICE = 'https://abacus.jasoncameron.dev';
const DEFAULT_KEY = { namespace: 'meadow-wish', key: 'people' };
const TIMEOUT_MS = 4000;
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

function keyFromAddress() {
  const v = new URLSearchParams(location.search).get('wishkey');
  if (v === 'off') return null;
  if (!v) return DEFAULT_KEY;
  const parts = v.split('/'), [namespace, key] = parts;
  return parts.length === 2 && NAME.test(namespace) && NAME.test(key) ? { namespace, key } : DEFAULT_KEY;
}

async function ask(path) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(`${SERVICE}${path}`, { signal: ctl.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (r.status === 404 && path.startsWith('/get/')) return 0;   // the key does not exist yet: nobody has pressed
    if (!r.ok) return null;
    const v = (await r.json())?.value;
    return Number.isSafeInteger(v) && v >= 0 ? v : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Each visitor is counted once: the browser remembers that this one has been (per key).
export function createWishCount() {
  const where = keyFromAddress();
  const path = where && `${encodeURIComponent(where.namespace)}/${encodeURIComponent(where.key)}`;
  const memo = where && `meadow-wish:counted:${where.namespace}/${where.key}`;
  const remembered = () => { try { return localStorage.getItem(memo) === '1'; } catch { return false; } };
  let adding = null;
  return {
    enabled: !!where,
    counted: () => !!where && remembered(),
    read: () => (where ? ask(`/get/${path}`) : Promise.resolve(null)),
    // one more person, the first time this visitor sends a wish; later wishes resolve to null (nothing to change)
    addOne() {
      if (!where || remembered()) return Promise.resolve(null);
      adding = adding || ask(`/hit/${path}`).then((v) => {
        if (v !== null) { try { localStorage.setItem(memo, '1'); } catch { /* private window: may count again */ } }
        adding = null;
        return v;
      });
      return adding;
    },
  };
}
