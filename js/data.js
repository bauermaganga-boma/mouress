// Chargement des données de contenu (profils, cours, questions).

import { isEn, registerTerms } from './i18n.js';

let profilesPromise = null;
const contentCache = new Map();

export function getProfilesData() {
  if (!profilesPromise) {
    profilesPromise = fetch('data/profiles.json').then((r) => {
      if (!r.ok) throw new Error('profiles.json introuvable');
      return r.json();
    }).then(async (d) => {
      if (!isEn()) return d;
      try { // intitulés anglais (facultatif : le français reste la source)
        const en = await fetch('data/profiles.en.json').then((r) => (r.ok ? r.json() : null));
        if (en) for (const k of ['sectors', 'levels', 'domains', 'branches', 'groups', 'profiles']) for (const it of d[k] || []) { const t = en[k] && en[k][it.id]; if (t) Object.assign(it, t); }
      } catch { /* ignore */ }
      return d;
    }).catch((e) => { profilesPromise = null; throw e; });
  }
  return profilesPromise;
}

export async function getProfile(id) {
  const d = await getProfilesData();
  return d.profiles.find((p) => p.id === id) || null;
}

/** Variante anglaise facultative data/content/<id>.en.json : { themes:{fr:en}, modules:{id:{title,body,keyPoints,imgAlt}}, questions:{id:{q,choices,explain,imgAlt,refs}} }.
 *  Les identifiants (thèmes, ids, positions des réponses) restent ceux du français : seuls les textes affichés changent. */
async function mergeEnglish(id, j) {
  let en = null;
  try { const r = await fetch('data/content/' + id + '.en.json'); if (r.ok) en = await r.json(); } catch { /* pas de version anglaise */ }
  if (!en || typeof en !== 'object') return;
  registerTerms(en.themes);
  const str = (v) => (typeof v === 'string' && v.trim() ? v : null);
  for (const m of j.modules) {
    const t = en.modules && en.modules[m.id]; if (!t) continue;
    if (str(t.title)) m.title = t.title;
    if (str(t.body)) m.body = t.body;
    if (Array.isArray(t.keyPoints) && t.keyPoints.length === (m.keyPoints || []).length) m.keyPoints = t.keyPoints;
    if (str(t.imgAlt)) m.imgAlt = t.imgAlt;
  }
  for (const q of j.questions) {
    const t = en.questions && en.questions[q.id]; if (!t) continue;
    if (str(t.q)) q.q = t.q;
    if (Array.isArray(t.choices) && t.choices.length === q.choices.length && t.choices.every((c) => str(c))) q.choices = t.choices;
    if (str(t.explain)) q.explain = t.explain;
    if (str(t.imgAlt)) q.imgAlt = t.imgAlt;
    if (Array.isArray(t.refs) && Array.isArray(q.refs)) q.refs = q.refs.map((r, i) => ({ ...r, ...(t.refs[i] && typeof t.refs[i] === 'object' ? { doc: str(t.refs[i].doc) || r.doc, art: r.art ? (str(t.refs[i].art) || r.art) : r.art, note: r.note ? (str(t.refs[i].note) || r.note) : r.note } : {}) }));
  }
}

/** Renvoie le contenu du profil, ou null s'il n'existe pas encore (« Contenu bientôt disponible »). */
export function loadContent(id) {
  if (!/^[\w-]+$/.test(id)) return Promise.resolve(null);
  if (!contentCache.has(id)) {
    contentCache.set(id, fetch(`data/content/${id}.json`).then(async (r) => {
      if (!r.ok) return null;
      try {
        const j = await r.json();
        if (!j || !Array.isArray(j.questions)) return null;
        j.modules = Array.isArray(j.modules) ? j.modules : [];
        j.questions = j.questions.filter((q) => q && Array.isArray(q.choices) && q.choices.length >= 2 && Number.isInteger(q.answer));
        // variante anglaise facultative : q.en = { q, choices, explain } (mêmes positions de réponse), affichée si l'interface est en anglais
        if (isEn()) j.questions = j.questions.map((q) => (q.en && Array.isArray(q.en.choices) && q.en.choices.length === q.choices.length ? { ...q, q: q.en.q || q.q, choices: q.en.choices, explain: q.en.explain || q.explain } : q));
        if (isEn()) await mergeEnglish(id, j);
        return j;
      } catch { return null; }
    }).catch(() => null));
  }
  return contentCache.get(id);
}

export function themesOf(content) {
  const map = new Map();
  for (const q of content.questions) map.set(q.theme, (map.get(q.theme) || 0) + 1);
  return [...map].map(([name, count]) => ({ name, count }));
}

/** Chemin d'image sûr : uniquement relatif à assets/img/, caractères restreints. */
export function imgSrc(p) {
  if (typeof p !== 'string' || !/^[a-z0-9][a-z0-9\-_/]*\.(svg|jpg|jpeg|png|webp)$/i.test(p) || p.includes('..')) return null;
  return `assets/img/${p}`;
}

export function sectorOf(data, id) { return (data.sectors || []).find((s) => s.id === id); }
export function levelOf(data, id) { return data.levels.find((l) => l.id === id); }

// ---------- Entonnoir « secteur › branche › niveau › poste » (tout vient de profiles.json) ----------
export const domainOf = (data, id) => (data.domains || []).find((d) => d.id === id);
export const branchOf = (data, id) => (data.branches || []).find((b) => b.id === id);

export function postes(data, { domain, branch, level } = {}) {
  return data.profiles.filter((p) => (!domain || (p.domains || []).includes(domain)) && (!branch || p.branch === branch) && (!level || p.level === level));
}

/** Disponibilité des contenus (content-index.json généré par tools/build-index.mjs). null si absent. */
let availP = null;
export function getAvailability() {
  if (!availP) availP = fetch('content-index.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return availP;
}

/** Mémorise le chemin d'entonnoir suivi, pour le fil d'Ariane de la fiche profil. */
export function rememberFunnel(profileId, domain) {
  try { const m = JSON.parse(sessionStorage.getItem('mrs.funnel') || '{}'); m[profileId] = domain; sessionStorage.setItem('mrs.funnel', JSON.stringify(m)); } catch { /* ignore */ }
}
export function funnelDomainFor(data, profile) {
  try {
    const d = JSON.parse(sessionStorage.getItem('mrs.funnel') || '{}')[profile.id];
    if (d && (profile.domains || []).includes(d)) return d;
  } catch { /* ignore */ }
  return (profile.domains || [])[0] || null;
}
