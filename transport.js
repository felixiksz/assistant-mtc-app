/* ============================= Points > Tonifier ou disperser un canal =============================
   Méthodes classiques avec les cinq points de transport : tonifier la mère / disperser le fils, quatre aiguilles,
   disperser le sud et tonifier le nord. Tableaux lus dans data/cours_zhong_li/transport_methodes.json
   (dépôt de données privé) : si le fichier est absent, le bouton disparaît. */
const MethodesTransport = {
  CHEMIN: "cours_zhong_li/transport_methodes.json",
  PT: /\b(EC|TF|VB|GI|IG|Rt|Rn|P|C|E|F|V)\s?(\d{1,2})\b/g,
  MV: { "métal": "metal" },
  enCours: false, fait: false,

  // « Rn 7 (fù liū 复溜) — métal » : le mouvement du point est mis en pastille de sa couleur, le code ouvre la fiche du point
  cellule(v) {
    const [txt, mv] = String(v).split(" — ");
    const lie = escapeHtml(txt).replace(this.PT, (x, c, n) => `<a href="#" class="circ-ptlien" data-pt-fiche="${c} ${n}">${x}</a>`);
    return lie + (mv ? ` ${this.pastille(mv)}` : "");
  },
  pastille(mv) {
    const cle = this.MV[mv] || mv;
    return (typeof Croisement !== "undefined" && Croisement.MV_STYLE && Croisement.MV_STYLE[cle]) ? `<span class="cd" style="${Croisement.mvVars(cle)}">${escapeHtml(mv)}</span>` : `<small class="muted">${escapeHtml(mv)}</small>`;
  },
  tableau(m) {
    return `<div class="croise-table-scroll"><table class="tabac-table transport-table"><thead><tr>${m.colonnes.map(c => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead><tbody>` +
      m.lignes.map(l => `<tr>${l.map((v, i) => i === 0 ? `<th scope="row">${escapeHtml(v)}</th>` : `<td data-col="${escapeHtml(m.colonnes[i])}">${/^(bois|feu|terre|métal|eau)$/.test(v) ? this.pastille(v) : this.cellule(v)}</td>`).join("")}</tr>`).join("") +
      `</tbody></table></div>`;
  },
  methode(m) {
    return `<section class="transport-section"><h4>${escapeHtml(m.titre)}</h4>` + m.regle.map(p => `<p>${escapeHtml(p)}</p>`).join("") + this.tableau(m) +
      (m.notes || []).map(n => `<p class="muted">${escapeHtml(n)}</p>`).join("") + `</section>`;
  },

  async charger() {
    const zone = document.getElementById("transport-zone");
    if (this.fait || this.enCours || !zone) return;
    this.enCours = true;
    try {
      if (await Store.existe(this.CHEMIN) === false) { this.masquer(); return; }       // copie de base : pas de tableaux
      const d = await Store.readJSON(this.CHEMIN);
      try { await Points.pret; } catch (e) { /* sans les fiches des points : pastilles sans couleur */ }
      zone.innerHTML = `<h3>${escapeHtml(d.titre)}</h3><p class="muted">${escapeHtml(d.source)}</p>` + d.methodes.map(m => this.methode(m)).join("");
      this.fait = true;
    } catch (e) {
      zone.innerHTML = `<p class="muted">Tableaux indisponibles (${escapeHtml(e.message)}).</p>`;
    } finally { this.enCours = false; }
  },
  masquer() {
    this.fait = true;
    const b = document.getElementById("pts-view-transport");
    if (b) b.remove();
    const p = document.getElementById("pts-view-transport-panel");
    const visible = p && p.style.display !== "none";
    if (p) p.remove();
    const f = document.getElementById("pts-view-fiches");
    if (visible && f) f.click();
  },
  // bouton masqué d'emblée si le fichier n'existe pas (copie de base)
  async verifier() {
    try { if (await Store.existe(this.CHEMIN) === false) this.masquer(); } catch (e) { /* hors ligne : on garde le bouton */ }
  }
};
document.getElementById("pts-view-transport").addEventListener("click", () => { showPtsView("pts-view-transport"); MethodesTransport.charger(); });
MethodesTransport.verifier();
