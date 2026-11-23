// Espace administrateur MOURESS : suivi des entreprises clientes et facturation (prix, Pass vendus, chiffre d'affaires). Réservé à MOURESS.
import { esc, fmtDate, fmtMoney, sha256, downloadFile } from '../util.js';
import { CONFIG } from '../../config.js';
import { getProfilesData, levelOf } from '../data.js';

const KEY = 'mrs.admin.ok';
const isOpen = () => { try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; } };
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const monthKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const monthLabel = (k) => { const [y, m] = k.split('-'); return new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); };

export default async function render(ctx, root) {
  ctx.setTitle('Administration MOURESS');
  if (!isOpen()) {
    root.innerHTML = `<div class="container-narrow page"><div class="card" style="max-width:420px;margin:var(--sp-6) auto"><h1>Administration MOURESS</h1>
      <p class="muted">Accès réservé à l’équipe MOURESS.</p>
      <form id="adm-f" class="stack"><div class="field"><label for="adm-p">Mot de passe</label><input id="adm-p" type="password" autocomplete="current-password" required></div>
      <p class="field-error" id="adm-e" role="alert" hidden>Mot de passe incorrect.</p><button class="btn btn-primary" type="submit">Entrer</button></form></div></div>`;
    root.querySelector('#adm-f').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (await sha256(root.querySelector('#adm-p').value) === CONFIG.ADMIN_HASH) { try { sessionStorage.setItem(KEY, '1'); } catch { /* ignore */ } render(ctx, root); }
      else root.querySelector('#adm-e').hidden = false;
    });
    return;
  }
  const db = ctx.store.db;
  if (!db) { root.innerHTML = '<div class="container-narrow page"><h1>Administration MOURESS</h1><p class="muted">Aucune donnée disponible avec ce mode de stockage.</p></div>'; return; }
  const data = await getProfilesData();
  if (!ctx.alive()) return;

  const tab = ctx.query.get('tab') === 'facturation' ? 'facturation' : 'apercu';
  const companies = db.companies || [];
  const allOrders = [...(db.orders || [])].sort((a, b) => b.date - a.date);
  const nameOf = (id) => companies.find((c) => c.id === id)?.name || id;
  const profileOf = (id) => data.profiles.find((p) => p.id === id);
  const rows = companies.filter((c) => !c.demo).concat(companies.filter((c) => c.demo)).map((c) => {
    const orders = allOrders.filter((o) => o.companyId === c.id);
    return { c, emps: (db.employees || []).filter((e) => e.companyId === c.id).length, passes: orders.reduce((a, o) => a + (o.qty || 0), 0), total: orders.reduce((a, o) => a + (o.total || 0), 0), sessions: (db.sessions || []).filter((s) => s.companyId === c.id).length, last: orders.reduce((a, o) => Math.max(a, o.date || 0), 0) };
  });
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  const tabLink = (t, label) => `<a class="role-tab" href="#/admin${t === 'apercu' ? '' : '?tab=' + t}" aria-current="${tab === t}">${label}</a>`;
  const head = `<div class="page-head split"><div><p class="eyebrow dark">MOURESS</p><h1 class="page-title">Administration</h1></div><button class="btn btn-light btn-sm" id="adm-out">Quitter</button></div>
    <nav class="role-tabs" aria-label="Sections de l’administration">${tabLink('apercu', 'Vue d’ensemble')}${tabLink('facturation', 'Facturation')}</nav>`;
  const kpi = (label, value, sub = '') => `<div class="card kpi"><span class="kpi-label">${label}</span><span class="kpi-val">${value}</span>${sub ? `<span class="kpi-def">${sub}</span>` : ''}</div>`;
  const wire = () => root.querySelector('#adm-out').addEventListener('click', () => { try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } location.hash = '#/'; });

  if (tab === 'apercu') {
    root.innerHTML = `<div class="container page">${head}
      <div class="kpi-grid">${kpi('Entreprises', rows.length)}${kpi('Collaborateurs suivis', sum('emps'))}${kpi('Pass vendus', sum('passes'))}${kpi('Chiffre d’affaires', esc(fmtMoney(sum('total'))), '<a href="#/admin?tab=facturation">Voir la facturation</a>')}</div>
      <section class="block"><h2>Entreprises clientes</h2><div class="table-wrap"><table class="table"><thead><tr><th>Entreprise</th><th>Collaborateurs</th><th>Sessions</th><th>Pass</th><th>Montant</th><th>Dernier achat</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td><strong>${esc(r.c.name)}</strong>${r.c.demo ? ' <span class="xs muted">(démo)</span>' : ''}</td><td>${r.emps}</td><td>${r.sessions}</td><td>${r.passes}</td><td>${esc(fmtMoney(r.total))}</td><td>${r.last ? fmtDate(r.last) : '—'}</td></tr>`).join('')}</tbody></table></div></section>
      <p class="xs muted">Les données affichées sont celles enregistrées dans ce navigateur, tant que la base partagée n’est pas connectée.</p></div>`;
    wire();
    return;
  }

  // ----- Facturation : grille de prix, ventes par formation, par entreprise, par mois, journal des achats
  const total = allOrders.reduce((a, o) => a + (o.total || 0), 0);
  const qty = allOrders.reduce((a, o) => a + (o.qty || 0), 0);
  const thisMonth = monthKey(Date.now());
  const monthTotal = allOrders.filter((o) => monthKey(o.date) === thisMonth).reduce((a, o) => a + (o.total || 0), 0);
  const byLevel = new Map();
  for (const p of data.profiles) { const e = byLevel.get(p.level) || { n: 0, price: CONFIG.PASS_PRICES[p.level] ?? CONFIG.PASS_PRICES.tech }; e.n++; byLevel.set(p.level, e); }
  const byProfile = new Map();
  for (const o of allOrders) { const k = o.profileId || o.profileName || o.sessionTitle; const e = byProfile.get(k) || { id: o.profileId, name: o.profileName || o.sessionTitle || k, level: o.level, qty: 0, total: 0 }; e.qty += o.qty || 0; e.total += o.total || 0; byProfile.set(k, e); }
  const profRows = [...byProfile.values()].sort((a, b) => b.total - a.total);
  const byMonth = new Map();
  for (const o of allOrders) { const k = monthKey(o.date); const e = byMonth.get(k) || { qty: 0, total: 0 }; e.qty += o.qty || 0; e.total += o.total || 0; byMonth.set(k, e); }
  const monthRows = [...byMonth.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  const maxMonth = Math.max(1, ...monthRows.map(([, v]) => v.total));
  const f = { company: '' };
  const journal = () => allOrders.filter((o) => !f.company || o.companyId === f.company);

  root.innerHTML = `<div class="container page">${head}
    <div class="kpi-grid">${kpi('Chiffre d’affaires', esc(fmtMoney(total)), 'Total facturé, tous clients')}${kpi('Pass vendus', qty, 'Un Pass = une personne pour une formation')}${kpi('Panier moyen', esc(fmtMoney(allOrders.length ? total / allOrders.length : 0)), `${allOrders.length} achat(s)`)}${kpi('Ce mois-ci', esc(fmtMoney(monthTotal)), esc(monthLabel(thisMonth)))}</div>
    <section class="block"><h2>Grille de prix</h2><p class="muted small">Prix d’un Pass selon le niveau de la formation. Ils se modifient dans le fichier de configuration du site (config.js).</p>
      <div class="table-wrap"><table class="table"><thead><tr><th>Niveau</th><th>Prix par Pass</th><th>Formations concernées</th></tr></thead><tbody>
        ${[...byLevel.entries()].sort((a, b) => a[1].price - b[1].price).map(([lv, e]) => `<tr><td>${esc(levelOf(data, lv)?.name || lv)}</td><td><strong>${esc(fmtMoney(e.price))}</strong></td><td>${e.n}</td></tr>`).join('')}</tbody></table></div></section>
    <section class="block"><h2>Ventes par formation</h2>${profRows.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Formation</th><th>Niveau</th><th>Prix par Pass</th><th>Pass vendus</th><th>Montant</th></tr></thead><tbody>
        ${profRows.map((r) => { const lv = r.level || profileOf(r.id)?.level; return `<tr><td>${esc(r.name)}</td><td>${esc(levelOf(data, lv)?.name || '—')}</td><td>${esc(fmtMoney(CONFIG.PASS_PRICES[lv] ?? CONFIG.PASS_PRICES.tech))}</td><td>${r.qty}</td><td><strong>${esc(fmtMoney(r.total))}</strong></td></tr>`; }).join('')}</tbody></table></div>` : '<p class="muted">Aucune vente.</p>'}</section>
    <section class="block"><h2>Par entreprise</h2><div class="table-wrap"><table class="table"><thead><tr><th>Entreprise</th><th>Pass</th><th>Montant</th><th>Dernier achat</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td><strong>${esc(r.c.name)}</strong>${r.c.demo ? ' <span class="xs muted">(démo)</span>' : ''}</td><td>${r.passes}</td><td>${esc(fmtMoney(r.total))}</td><td>${r.last ? fmtDate(r.last) : '—'}</td></tr>`).join('')}</tbody></table></div></section>
    <section class="block"><h2>Par mois</h2>${monthRows.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Mois</th><th>Pass</th><th>Montant</th><th></th></tr></thead><tbody>
        ${monthRows.map(([k, v]) => `<tr><td>${esc(monthLabel(k))}</td><td>${v.qty}</td><td>${esc(fmtMoney(v.total))}</td><td style="width:35%"><div class="bar" aria-hidden="true"><span style="width:${Math.round((v.total / maxMonth) * 100)}%"></span></div></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Aucun achat.</p>'}</section>
    <section class="block"><div class="split"><h2>Journal des achats</h2><div class="btn-row"><select id="ad-co" aria-label="Filtrer par entreprise"><option value="">Toutes les entreprises</option>${companies.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select><button class="btn btn-light btn-sm" id="ad-csv" type="button">Exporter en CSV</button></div></div>
      <div id="ad-journal"></div></section>
    <p class="xs muted">Les données affichées sont celles enregistrées dans ce navigateur, tant que la base partagée n’est pas connectée. Les prix ne sont pas affichés aux entreprises à côté des formations.</p></div>`;
  wire();
  const draw = () => {
    const list = journal();
    root.querySelector('#ad-journal').innerHTML = list.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Entreprise</th><th>N°</th><th>Formation</th><th>Pass</th><th>Prix unitaire</th><th>Montant</th><th>Mode</th></tr></thead><tbody>
      ${list.map((o) => `<tr><td>${fmtDate(o.date)}</td><td>${esc(nameOf(o.companyId))}</td><td>${esc(o.number)}</td><td>${esc(o.profileName || o.sessionTitle || '')}</td><td>${o.qty}</td><td>${esc(fmtMoney(o.unitPrice || 0))}</td><td><strong>${esc(fmtMoney(o.total || 0))}</strong></td><td>${esc(o.method || '')}${o.demo ? ' <span class="xs muted">(démo)</span>' : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Aucun achat.</p>';
  };
  draw();
  root.querySelector('#ad-co').addEventListener('change', (e) => { f.company = e.target.value; draw(); });
  root.querySelector('#ad-csv').addEventListener('click', () => {
    const header = ['Date', 'Entreprise', 'Numéro', 'Formation', 'Pass', 'Prix unitaire (FCFA)', 'Montant (FCFA)', 'Mode', 'Référence'];
    const lines = journal().map((o) => [fmtDate(o.date), nameOf(o.companyId), o.number, o.profileName || o.sessionTitle || '', o.qty, o.unitPrice || 0, o.total || 0, o.method || '', o.ref || ''].map(csvCell).join(';'));
    downloadFile('facturation-mouress.csv', '﻿' + [header.map(csvCell).join(';'), ...lines].join('\r\n'));
  });
}
