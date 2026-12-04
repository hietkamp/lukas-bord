// Loket tussen het bord en de gegevens. Draait als Cloudflare Worker en lokaal onder Node.
export const KOLOMMEN = ['gemeld', 'tedoen', 'bezig', 'klaar'];
const VELDEN = { thema: 60, onderwerp: 140, omschrijving: 2000, eigenaar: 80, actie: 200, stand: 2000, melder: 80 };
const MAX_KAARTEN = 500;

class Fout extends Error { constructor(status, tekst) { super(tekst); this.status = status; } }

function schoon(invoer, toegestaan) {
  const uit = {};
  for (const veld of toegestaan) {
    if (typeof invoer?.[veld] === 'string') uit[veld] = invoer[veld].trim().slice(0, VELDEN[veld]);
  }
  return uit;
}

// GitHub: elke wijziging is een commit in de besloten repository.
export function githubStore(env) {
  const url = `https://api.github.com/repos/${env.GH_REPO}/contents/bord.json`;
  const headers = { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'bord-loket' };
  return {
    async lees() {
      const r = await fetch(url, { headers, cache: 'no-store' });
      if (!r.ok) throw new Fout(502, 'De gegevens zijn nu niet bereikbaar.');
      const j = await r.json();
      const bytes = Uint8Array.from(atob(j.content.replace(/\n/g, '')), c => c.charCodeAt(0));
      return { data: JSON.parse(new TextDecoder().decode(bytes)), versie: j.sha };
    },
    async schrijf(data, versie, bericht) {
      let bin = '';
      for (const b of new TextEncoder().encode(JSON.stringify(data, null, 2))) bin += String.fromCharCode(b);
      const r = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ message: bericht, content: btoa(bin), sha: versie }) });
      if (r.status === 409 || r.status === 422) return false;
      if (!r.ok) throw new Fout(502, 'Opslaan is niet gelukt.');
      return true;
    },
  };
}

async function wijzig(store, bericht, actie) {
  for (let poging = 0; poging < 4; poging++) {
    const { data, versie } = await store.lees();
    const uit = actie(data);
    if (await store.schrijf(data, versie, bericht)) return uit;
  }
  throw new Fout(409, 'Iemand anders was tegelijk bezig. Probeer het nog eens.');
}

function rolVan(request, env) {
  const sleutel = request.headers.get('X-Sleutel') || '';
  if (sleutel && sleutel === env.BEHEER_SLEUTEL) return 'beheer';
  if (sleutel && sleutel === env.MELD_SLEUTEL) return 'melden';
  return null;
}

export async function handel(request, env, store) {
  const cors = {
    'Access-Control-Allow-Origin': env.HERKOMST || '*',
    'Access-Control-Allow-Headers': 'Content-Type, X-Sleutel',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  };
  const antwoord = (inhoud, status = 200) => new Response(JSON.stringify(inhoud), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  try {
    // Alleen vanuit Nederland. Cloudflare bepaalt het land; is dat onbekend, dan weigeren we.
    // Alleen de proefversie op de eigen computer zet LANDCONTROLE op 'uit'.
    if (env.LANDCONTROLE !== 'uit' && request.cf?.country !== 'NL') throw new Fout(403, 'Dit bord is alleen vanuit Nederland te gebruiken.');
    const rol = rolVan(request, env);
    if (!rol) throw new Fout(401, 'Deze link werkt niet (meer). Vraag een nieuwe link.');
    const pad = new URL(request.url).pathname.replace(/\/+$/, '');
    const m = pad.match(/\/api\/kaarten\/([\w-]+)$/);

    if (request.method === 'GET' && pad.endsWith('/api/bord')) {
      const { data } = await store.lees();
      return antwoord({ rol, titel: data.titel, kaarten: data.kaarten });
    }

    let invoer = {};
    if (request.method === 'POST' || request.method === 'PATCH') {
      const tekst = await request.text();
      if (tekst.length > 10000) throw new Fout(413, 'De tekst is te lang.');
      try { invoer = JSON.parse(tekst); } catch { throw new Fout(400, 'Onleesbare invoer.'); }
    }
    const nu = new Date().toISOString();

    if (request.method === 'POST' && pad.endsWith('/api/kaarten')) {
      const velden = schoon(invoer, rol === 'beheer' ? Object.keys(VELDEN) : ['thema', 'onderwerp', 'omschrijving', 'melder']);
      if (!velden.onderwerp) throw new Fout(400, 'Vul een onderwerp in.');
      const kolom = rol === 'beheer' && KOLOMMEN.includes(invoer.kolom) ? invoer.kolom : 'gemeld';
      const kaart = { id: crypto.randomUUID(), thema: 'Diversen', omschrijving: '', eigenaar: '', actie: '', stand: '', melder: '', ...velden, kolom, gewijzigd: nu };
      await wijzig(store, `Nieuw: ${kaart.onderwerp}`, d => {
        if (d.kaarten.length >= MAX_KAARTEN) throw new Fout(409, 'Het bord is vol.');
        d.kaarten.push(kaart);
      });
      return antwoord(kaart, 201);
    }

    if (m && (request.method === 'PATCH' || request.method === 'DELETE')) {
      if (rol !== 'beheer') throw new Fout(403, 'Met deze link kun je alleen melden.');
      const zoek = d => { const i = d.kaarten.findIndex(k => k.id === m[1]); if (i < 0) throw new Fout(404, 'Deze kaart bestaat niet meer.'); return i; };
      if (request.method === 'DELETE') {
        await wijzig(store, `Verwijderd: ${m[1]}`, d => { d.kaarten.splice(zoek(d), 1); });
        return antwoord({ ok: true });
      }
      const velden = schoon(invoer, Object.keys(VELDEN));
      if (velden.onderwerp === '') throw new Fout(400, 'Vul een onderwerp in.');
      if (KOLOMMEN.includes(invoer.kolom)) velden.kolom = invoer.kolom;
      const kaart = await wijzig(store, `Gewijzigd: ${m[1]}`, d => {
        const i = zoek(d), k = Object.assign(d.kaarten[i], velden, { gewijzigd: nu });
        // 'voor' bepaalt de plek: vóór die kaart, of bij null achteraan.
        if ('voor' in invoer && invoer.voor !== k.id) {
          d.kaarten.splice(i, 1);
          const j = d.kaarten.findIndex(x => x.id === invoer.voor);
          d.kaarten.splice(j < 0 ? d.kaarten.length : j, 0, k);
        }
        return k;
      });
      return antwoord(kaart);
    }
    throw new Fout(404, 'Onbekend adres.');
  } catch (e) {
    return antwoord({ fout: e instanceof Fout ? e.message : 'Er ging iets mis.' }, e instanceof Fout ? e.status : 500);
  }
}

export default { fetch: (request, env) => handel(request, env, githubStore(env)) };
