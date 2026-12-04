/* ============================= Théorie > Dr Tan : la stratégie des douze points =============================
   Fiche et schéma interactif. Tout le contenu (textes, canaux, points, configurations, exemples) est lu dans
   data/notes_livres/douze_points_tan.json : notes sur un livre, jamais copiées dans la base partagée. */
const DouzePoints = {
  // les quatre membres, dans l'ordre d'affichage (patient vu de face) : nom, nom court, bras ou jambe
  MEMBRES: { bd: ["Bras droit", "bras D", "bras"], bg: ["Bras gauche", "bras G", "bras"], jd: ["Jambe droite", "jambe D", "jambe"], jg: ["Jambe gauche", "jambe G", "jambe"] },
  PIN: { yin: "yīn", yang: "yáng" },
  data: null, el: null, config: "1", choix: {}, remplacements: {}, texte: "", filtre: { groupe: "", membre: "", polarite: "" },

  async load() {
    this.el = document.getElementById("douze-points-detail");
    try { this.data = await Store.readJSON("notes_livres/douze_points_tan.json"); }
    catch (e) { this.el.innerHTML = `<p class="muted">Notes indisponibles (${escapeHtml(e.message)}).</p>`; return; }
    this.exemple(this.data.schema.exemples[0], true);
    this.render();
    try { await Points.pret; this.dessiner(); this.tableShu(); } catch (e) { /* sans les fiches des points : pas de couleurs */ }
  },

  court(cat) { return String(cat).split("-")[0]; },
  // nomenclature d'un point, à la couleur de son mouvement quand c'est un point de transport
  nom(canal, numero) { const c = canal + " " + numero; return typeof Croisement !== "undefined" ? Croisement.cd(c) : escapeHtml(c); },
  configuration() { return this.data.schema.configurations.find(c => c.id === this.config); },

  // le point d'un canal quand son membre porte le groupe g (1 à 4)
  point(canal, g) {
    const s = this.data.schema, r = this.remplacements[canal];
    if (r) return { numero: r[0], libelle: r[1] };
    const gr = s.groupes[g - 1], cle = canal + g, i = cle in this.choix ? this.choix[cle] : gr.defaut;
    return { numero: s.points[canal][i], libelle: this.court(s.categories[i]), categorie: i };
  },

  section(s) {
    const corps = s.puces ? `<ul>${s.puces.map(p => `<li>${escapeHtml(p)}</li>`).join("")}</ul>`
      : `<table class="notes-table"><thead><tr>${s.colonnes.map(c => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead><tbody>` +
        s.lignes.map(l => `<tr>${l.map((v, i) => `<td data-col="${escapeHtml(s.colonnes[i])}">${escapeHtml(v)}</td>`).join("")}</tr>`).join("") + `</tbody></table>`;
    return `<section><h3>${escapeHtml(s.titre)}</h3>${corps}</section>`;
  },

  render() {
    const d = this.data, s = d.schema;
    const rangee = miroir => `<div class="dp-configs">${s.configurations.filter(c => c.id.endsWith("f") === miroir)
      .map(c => `<button type="button" data-config="${escapeHtml(c.id)}" aria-label="Configuration ${escapeHtml(c.id)}">${escapeHtml(c.id)}</button>`).join("")}</div>`;
    const choix = (cle, titre, liste) => `<select data-filtre="${cle}" aria-label="${titre}">${liste.map(([v, t]) => `<option value="${v}">${escapeHtml(t)}</option>`).join("")}</select>`;
    this.el.innerHTML = `<h2>${escapeHtml(d.titre)}</h2><p class="muted">${escapeHtml(d.source)}</p>` + d.avant.map(x => this.section(x)).join("") +
      `<section class="dp"><h3>${escapeHtml(s.titre)}</h3><p class="muted" data-aide>${escapeHtml(s.aide)}</p>` +
      rangee(false) + rangee(true) +
      `<div class="dp-filtre"><span>Je veux</span>` +
      choix("groupe", "Groupe", [["", "un groupe"]].concat(s.groupes.map((g, i) => [i + 1, "groupe " + (i + 1) + " (" + g.categories.map(c => this.court(s.categories[c])).join(", ") + ")"]))) +
      choix("membre", "Membre", [["", "un membre"]].concat(Object.entries(this.MEMBRES).map(([k, m]) => [k, m[0].toLowerCase()]))) +
      choix("polarite", "Polarité", [["", "yīn ou yáng"], ["yin", "yīn"], ["yang", "yáng"]]) +
      `<span class="muted" data-dp="nombre"></span></div>` +
      `<div class="dp-cotes muted"><span>Droite du patient</span><span>vu de face</span><span>Gauche du patient</span></div>` +
      `<div data-dp="corps" class="dp-corps"></div><p data-dp="sens" class="dp-sens muted"></p>` +
      `<div class="dp-douze"><span class="muted">Ouvrir une fiche :</span><span data-dp="douze"></span></div>` +
      `<div class="dp-exemples"><span class="muted">Exemples :</span>${s.exemples.map((x, i) => `<button type="button" data-exemple="${i}">${escapeHtml(x.libelle)}</button>`).join("")}</div>` +
      `<p data-dp="texte" class="dp-texte"></p></section>` +
      d.apres.map(x => this.section(x)).join("") +
      `<section><h3>${escapeHtml(d.titre_points)}</h3><div data-dp="shu"></div></section>`;
    const zone = this.el.querySelector(".dp");
    zone.addEventListener("click", e => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.config) { this.config = b.dataset.config; this.remplacements = {}; this.texte = ""; }
      else if (b.dataset.canal) {
        const c = b.dataset.canal, g = +b.dataset.groupe;
        if (this.remplacements[c]) delete this.remplacements[c];
        else { const cats = s.groupes[g - 1].categories; this.choix[c + g] = cats[0] === this.point(c, g).categorie ? cats[1] : cats[0]; }
      } else if (b.dataset.exemple) this.exemple(s.exemples[+b.dataset.exemple]);
      else return;
      this.dessiner();
    });
    zone.addEventListener("change", e => { const f = e.target.dataset.filtre; if (f) { this.filtre[f] = e.target.value; this.dessiner(); } });
    this.dessiner();
    this.tableShu();
  },

  // met le schéma dans l'état d'un exemple
  exemple(x, muet) {
    const s = this.data.schema;
    this.config = x.config; this.choix = {}; this.remplacements = Object.assign({}, x.remplacements || {}); this.texte = muet ? "" : x.texte;
    const c = this.configuration();
    Object.entries(x.categories || {}).forEach(([canal, i]) => {
      const m = Object.keys(this.MEMBRES).find(k => s.canaux[this.MEMBRES[k][2]][c.membres[k].polarite].includes(canal));
      if (m) this.choix[canal + c.membres[m].groupe] = i;
    });
    this.filtre = { groupe: "", membre: "", polarite: "" };
    if (this.el) this.el.querySelectorAll("[data-filtre]").forEach(n => { n.value = ""; });
  },

  convient(c) {
    const f = this.filtre;
    if (!f.groupe && !f.membre && !f.polarite) return false;
    return Object.entries(c.membres).some(([k, v]) => (!f.groupe || v.groupe === +f.groupe) && (!f.membre || k === f.membre) && (!f.polarite || v.polarite === f.polarite));
  },

  dessiner() {
    const s = this.data.schema, c = this.configuration(), q = n => this.el.querySelector(`[data-dp="${n}"]`);
    if (!q("corps")) return;
    let n = 0;
    this.el.querySelectorAll("[data-config]").forEach(b => {
      const x = s.configurations.find(y => y.id === b.dataset.config), bon = this.convient(x);
      if (bon) n++;
      b.classList.toggle("on", x.id === this.config);
      b.classList.toggle("bon", bon);
      b.setAttribute("aria-pressed", String(x.id === this.config));
    });
    q("nombre").textContent = this.filtre.groupe || this.filtre.membre || this.filtre.polarite ? (n ? n + " configuration" + (n > 1 ? "s" : "") : "aucune configuration") : "";
    const douze = [];
    q("corps").innerHTML = Object.entries(this.MEMBRES).map(([k, m]) => {
      const v = c.membres[k], gr = s.groupes[v.groupe - 1];
      const points = s.canaux[m[2]][v.polarite].map(canal => {
        const p = this.point(canal, v.groupe);
        douze.push([canal, p.numero]);
        return `<button type="button" data-canal="${canal}" data-groupe="${v.groupe}" aria-label="${canal} ${p.numero}, changer de point"><span class="dp-nom">${this.nom(canal, p.numero)}</span><span class="dp-cat">${escapeHtml(p.libelle)}</span></button>`;
      }).join("");
      return `<div class="dp-membre"><div class="dp-tete"><strong>${m[0]}</strong><span class="dp-pol dp-${v.polarite}">${this.PIN[v.polarite]}</span></div>` +
        `<div class="dp-groupe"><strong>Groupe ${v.groupe}</strong> <span class="muted">${gr.categories.map(i => escapeHtml(s.categories[i])).join(" ou ")}</span></div>` +
        `<div class="dp-points">${points}</div><div class="dp-meta muted">${escapeHtml(gr.moment)}<br>${escapeHtml(gr.image)}</div></div>`;
    }).join("");
    const ordre = [1, 2, 3, 4].map(g => this.MEMBRES[Object.keys(c.membres).find(k => c.membres[k].groupe === g)][1]);
    q("sens").textContent = "Configuration " + c.id + " : " + ordre.join(" → ");
    q("douze").innerHTML = douze.map(([canal, num]) => `<button type="button" data-pt-fiche="${canal} ${num}">${this.nom(canal, num)}</button>`).join("");
    q("texte").textContent = this.texte;
  },

  tableShu() {
    const s = this.data.schema, z = this.el.querySelector('[data-dp="shu"]');
    if (!z) return;
    const canaux = [].concat(s.canaux.bras.yin, s.canaux.bras.yang, s.canaux.jambe.yin, s.canaux.jambe.yang);
    z.innerHTML = `<table class="dp-shu"><thead><tr><th>Canal</th>${s.categories.map(c => `<th>${escapeHtml(c.split("-")[0])}<small>${escapeHtml(c.split("-").slice(1).join("-")).replace("jaillissement", "jaillis&shy;sement")}</small></th>`).join("")}</tr></thead><tbody>` +
      canaux.map(canal => `<tr><th scope="row">${canal}</th>${s.points[canal].map(num => `<td><button type="button" data-pt-fiche="${canal} ${num}">${this.nom(canal, num)}</button></td>`).join("")}</tr>`).join("") + `</tbody></table>`;
  }
};
DouzePoints.load();
