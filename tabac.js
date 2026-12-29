/* ============================= Points > Oreille : protocole d'arrêt du tabac =============================
   Fiche à sections lue dans data/notes_livres/protocole_tabac.json ; les images sont dans data/acupuncture/auriculo/.
   Rien de ce contenu n'est copié dans la base partagée : si le fichier est absent, le bloc disparaît. */
const ProtocoleTabac = {
  CHEMIN: "notes_livres/protocole_tabac.json",
  DOSSIER_IMAGES: "acupuncture/auriculo/",
  PT: /\b(DM|RM|EC|TF|VB|GI|IG|Rt|Rn|P|C|E|F|V)\s?(\d{1,2})\b/g,
  enCours: false, fait: false, images: {},

  // texte avec liens : les points de canaux (« DM 20 ») ouvrent leur fiche ; « [[Líng gǔ|Ling Gu]] » affiche le premier nom et ouvre la fiche du second
  lier(t) {
    return String(t).split(/(\[\[.+?\]\])/).map(p => {
      const m = p.match(/^\[\[(.+?)\|(.+?)\]\]$/);
      if (m) return `<a href="#" class="tabac-pt" data-pt-fiche="${escapeHtml(m[2])}">${escapeHtml(m[1])}</a>`;
      return escapeHtml(p).replace(this.PT, (x, c, n) => `<a href="#" class="tabac-pt" data-pt-fiche="${c} ${n}">${x}</a>`);
    }).join("");
  },
  puce(p) {
    if (typeof p === "string") return `<li>${this.lier(p)}</li>`;
    const noms = (p.substances || []).map(s => (typeof SubstanceNature !== "undefined" ? SubstanceNature.nomTexte(s) : escapeHtml(s))).join(" + ");
    return `<li>${this.lier(p.texte)} ${noms}</li>`;
  },
  tableau(t, classe) {
    return `<table class="tabac-table ${classe || ""}"><thead><tr>${t.colonnes.map(c => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead><tbody>` +
      t.lignes.map(l => `<tr>${l.map((v, i) => `<td data-col="${escapeHtml(t.colonnes[i])}">${this.lier(v)}</td>`).join("")}</tr>`).join("") + `</tbody></table>`;
  },
  reseau(r) {
    const cel = c => `<td><small class="muted">${escapeHtml(c.nom)}</small><br>${c.points.map(p => this.lier(p)).join("<br>")}</td>`;
    return `<div class="tabac-reseau"><h5>${escapeHtml(r.titre)}</h5>${r.note ? `<p class="muted">${escapeHtml(r.note)}</p>` : ""}` +
      `<table class="tabac-table">${(r.axe || []).length ? `<thead><tr><th colspan="2">${r.axe.map(a => this.lier(a)).join(", ")}</th></tr></thead>` : ""}<tbody>` +
      `<tr>${r.haut.map(cel).join("")}</tr><tr>${r.bas.map(cel).join("")}</tr></tbody></table></div>`;
  },
  figure(d, id, grande) {
    const im = d.images[id];
    return im ? `<figure class="tabac-fig${grande ? " tabac-grande" : ""}"><a class="tabac-lien" data-fichier="${escapeHtml(im.fichier)}" href="#" target="_blank" rel="noopener" title="Ouvrir l'image en grand"><img data-fichier="${escapeHtml(im.fichier)}" alt="${escapeHtml(im.alt)}"></a><figcaption class="muted">${escapeHtml(im.legende)}</figcaption></figure>` : "";
  },
  section(d, s) {
    return `<section class="tabac-section"><h4>${escapeHtml(s.titre)}</h4>${s.intro ? `<p>${this.lier(s.intro)}</p>` : ""}${(s.images || [s.image]).map(i => this.figure(d, i)).join("")}` +
      (s.puces ? `<ul>${s.puces.map(p => this.puce(p)).join("")}</ul>` : "") +
      (s.reseaux ? s.reseaux.map(r => this.reseau(r)).join("") : "") +
      (s.tableau ? this.tableau(s.tableau) : "") + `</section>`;
  },

  async charger() {
    if (this.fait || this.enCours) return;
    const zone = document.getElementById("auriculo-tabac");
    if (!zone) return;
    this.enCours = true;
    try {
      if (await Store.existe(this.CHEMIN) === false) { zone.remove(); this.fait = true; return; }       // copie de base : pas de notes
      const d = await Store.readJSON(this.CHEMIN);
      try { await SubstanceNature.ensureLoaded(); } catch (e) { /* sans les noms de substances reconnus */ }
      const l = d.legende_planche;
      zone.innerHTML = `<h3>${escapeHtml(d.titre)}</h3><p class="muted">${escapeHtml(d.source)}</p>` + this.figure(d, d.image_principale, true) +
        `<details class="tabac-details"><summary>${escapeHtml(l.titre)}</summary>${this.tableau(l)}</details>` +
        d.sections.map(s => this.section(d, s)).join("");
      this.fait = true;
      for (const img of zone.querySelectorAll("img[data-fichier]")) {
        try {
          const url = await Store.imageUrl(this.DOSSIER_IMAGES + img.dataset.fichier);
          img.src = url; img.closest("a").href = url;
        } catch (e) { img.insertAdjacentHTML("afterend", `<p class="muted">Image indisponible (${escapeHtml(e.message)}).</p>`); }
      }
    } catch (e) {
      zone.innerHTML = `<p class="muted">Protocole d'arrêt du tabac indisponible (${escapeHtml(e.message)}).</p>`;
    } finally { this.enCours = false; }
  }
};
document.getElementById("pts-view-nada").addEventListener("click", () => ProtocoleTabac.charger());
