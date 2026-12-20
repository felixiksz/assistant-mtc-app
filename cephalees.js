/* ============================= Formules > Céphalées par zone =============================
   Substances contre la céphalée par vent selon la zone de la tête. Lu dans data/notes_personnelles/cephalees_vent_zones.json
   (dépôt de données privé) : si le fichier est absent, l'onglet disparaît. */
const CephaleesZones = {
  CHEMIN: "notes_personnelles/cephalees_vent_zones.json",
  async load() {
    const el = document.getElementById("cephalees-zones-detail");
    if (!el) return;
    try {
      const d = await Store.readJSON(this.CHEMIN);
      el.innerHTML = `<h2>${escapeHtml(d.titre)}</h2><p class="muted">${escapeHtml(d.source)}</p>` +
        `<table class="notes-table"><thead><tr><th>Zone</th><th>Substances</th></tr></thead><tbody>` +
        d.zones.map(z => `<tr><td data-col="Zone">${escapeHtml(z.zone)}</td><td data-col="Substances">${z.substances.map(s => `${escapeHtml(s[0])} <span class="muted">${escapeHtml(s[1])}</span>`).join(" · ")}</td></tr>`).join("") +
        `</tbody></table>`;
    } catch (e) { el.innerHTML = `<p class="muted">Notes indisponibles (${escapeHtml(e.message)}).</p>`; }
  }
};
CephaleesZones.load();
