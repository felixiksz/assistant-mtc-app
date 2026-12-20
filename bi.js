/* ============================= Diagnostic > fiches de notes (Obstructions bì, Pathologies respiratoires) =============================
   Fiches lues dans data/notes_personnelles/*.json (dépôt de données privé) : si le fichier est absent, l’onglet disparaît.
   Un fichier peut proposer plusieurs « vues » (par maladie, par syndrome, par formule) : les fiches se renvoient les unes aux autres
   avec la syntaxe [[id|texte]]. */
class FichesNotes {
  constructor(prefixe, chemin, opts = {}) {
    this.p = prefixe;
    this.chemin = chemin;
    this.cheminAjouts = chemin.replace(/\.json$/, "_ajouts.json");   // tes ajouts (points, associations, réseaux) : à part, pour ne jamais être écrasés
    this.blocParFiche = !!opts.blocParFiche;
    this.ajouts = {};
    this.data = null;
    this.courante = null;
    this.vue = null;
  }

  el(suffixe) { return document.getElementById(this.p + "-" + suffixe); }

  async load() {
    if (!this.el("list")) return;
    try {
      this.data = await Store.readJSON(this.chemin);
    } catch (e) {
      this.el("detail").innerHTML = `<p class="muted">Notes indisponibles (${escapeHtml(e.message)}).</p>`;
      return;
    }
    try { this.ajouts = (await Store.existe(this.cheminAjouts)) === false ? {} : ((await Store.readJSON(this.cheminAjouts)).ajouts || {}); } catch (e) { this.ajouts = {}; }
    this.vue = this.data.vues ? this.data.vues[0].id : null;
    this.renderVues();
    this.renderList();
    const premiere = this.fichesVisibles()[0];
    if (premiere) this.show(premiere.id);
  }

  fichesVisibles() {
    return this.data.fiches.filter(f => !this.vue || f.vue === this.vue);
  }

  renderVues() {
    const box = this.el("vues");
    if (!box || !this.data.vues) return;
    box.innerHTML = "";
    this.data.vues.forEach(v => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "cat-chip" + (v.id === this.vue ? " active" : "");
      b.textContent = v.nom;
      b.addEventListener("click", () => {
        this.vue = v.id;
        this.renderVues();
        this.renderList();
        const premiere = this.fichesVisibles()[0];
        if (premiere) this.show(premiere.id);
      });
      box.appendChild(b);
    });
  }

  renderList() {
    const ul = this.el("list");
    ul.innerHTML = "";
    let groupe = null;
    const fiches = this.fichesVisibles();
    fiches.forEach(f => {
      if (f.groupe !== groupe) {
        groupe = f.groupe;
        const h = document.createElement("li");
        h.className = "psy-list-subheader";
        h.textContent = groupe;
        ul.appendChild(h);
      }
      const li = document.createElement("li");
      li.dataset.id = f.id;
      li.innerHTML = `<span class="fl-pinyin">${escapeHtml(f.nom)}</span>` + (f.pinyin ? `<span class="fl-syndrome">${escapeHtml(f.pinyin)}</span>` : "");
      li.addEventListener("click", () => this.show(f.id));
      ul.appendChild(li);
    });
    this.el("count").textContent = fiches.length + " fiches";
  }

  nom(p) { return `<span class="tcm-substance">${escapeHtml(p[0])}</span> <span class="tcm-hanzi-inline">${escapeHtml(p[1])}</span>`; }

  texte(t) {
    return tcmHighlightInline(escapeHtml(t)).replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g,
      (m, id, txt) => `<a href="#" class="circ-ptlien" data-fiche-notes="${id}">${txt}</a>`);
  }

  // tout le texte d’une fiche, pour la recherche globale
  texteRecherche(f) {
    const tab = t => (t ? [...t.colonnes, ...t.lignes.flat()] : []);
    const secs = (f.sections || []).flatMap(s => [s.titre, ...(s.lignes || []), ...(s.formules || []).map(d => {
      const fm = this.data.formules[d.ref] || {};
      return [fm.nom, fm.hanzi, d.note].filter(Boolean).join(" ");
    }), ...tab(s.tableau)]);
    return [f.nom, f.pinyin, f.groupe, ...(f.signes || []), ...secs].filter(Boolean).join(" ").replace(/\[\[[^|\]]+\|([^\]]+)\]\]/g, "$1");
  }

  composition(fm) {
    if (fm.groupes) {
      return `<table class="notes-table"><thead><tr><th>Substances</th><th>Rôle</th></tr></thead><tbody>` +
        fm.groupes.map(g => `<tr><td data-col="Substances">${g.substances.map(p => this.nom(p)).join(" · ")}</td><td data-col="Rôle">${escapeHtml(g.fonction)}</td></tr>`).join("") +
        `</tbody></table>`;
    }
    if (fm.substances) return `<p>${fm.substances.map(p => this.nom(p)).join(" · ")}</p>`;
    return "";
  }

  formule(d) {
    const fm = this.data.formules[d.ref] || { nom: d.ref, hanzi: "" };
    const ajouts = (d.ajouts || []).map(p => ` + ${this.nom(p)}`).join("");
    const lien = fm.fiche ? ` <a href="#" class="circ-ptlien" data-bi-fiche="${escapeHtml(fm.fiche)}" title="Ouvrir la fiche de la formule">fiche</a>` : "";
    const compo = this.composition(fm);
    const origine = fm.origine ? `<p class="muted">${escapeHtml(fm.origine)}</p>` : "";
    const indic = fm.indication ? `<p>${this.texte(fm.indication)}</p>` : "";
    const voir = this.data.fiches.some(x => x.id === "for_" + d.ref) && this.vue !== "formule"
      ? ` <a href="#" class="circ-ptlien" data-fiche-notes="for_${escapeHtml(d.ref)}" title="Syndromes et maladies où elle est indiquée">indications</a>` : "";
    return `<li><span class="tcm-formule">${escapeHtml(fm.nom)}</span> <span class="tcm-hanzi-inline">${escapeHtml(fm.hanzi || "")}</span>${ajouts}${lien}${voir}` +
      (d.note ? ` : ${this.texte(d.note)}` : "") +
      (compo ? `<details><summary>Composition</summary>${origine}${indic}${compo}</details>` : "") + `</li>`;
  }

  tableau(t) {
    return `<table class="notes-table"><thead><tr>${t.colonnes.map(c => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead><tbody>` +
      t.lignes.map(l => `<tr>${l.map((c, i) => `<td data-col="${escapeHtml(t.colonnes[i])}">${this.texte(c)}</td>`).join("")}</tr>`).join("") +
      `</tbody></table>`;
  }

  section(s) {
    let corps = "";
    if (s.lignes) corps += `<ul class="tcm-list">${s.lignes.map(l => `<li>${this.texte(l)}</li>`).join("")}</ul>`;
    if (s.formules) corps += (s.etiquette_formules && s.lignes ? `<h4 class="sec-sub">${escapeHtml(s.etiquette_formules)}</h4>` : "") +
      `<ul class="tcm-list">${s.formules.map(d => this.formule(d)).join("")}</ul>`;
    if (s.substances) corps += `<p>${s.substances.map(p => this.nom(p)).join(" · ")}</p>`;
    if (s.tableau) corps += this.tableau(s.tableau);
    return `<section><h3>${this.texte(s.titre)}</h3>${corps}${s.ajouts ? this.blocAjouts(this.courante + "|" + s.titre) : ""}</section>`;
  }

  // ---------- à la fin de chaque syndrome : points, associations de points, réseaux (gardés à part, dans ton dépôt privé)
  codes(t) { return String(t).split("+").map(x => x.trim()).filter(Boolean); }
  // case de la grille (mains en haut, pieds en bas) où s’écrit un point du réseau ; "" si le canal n’est pas dans le circuit
  caseDe(c, p) {
    const k = p.canal;
    if (!k || p.tung) return "";
    const place = c.grille.includes(k) ? k : (Circuits.placeAjout(c, k) || Circuits.placeDe(c, k, p.point));
    return place && c.grille.includes(place) ? place : "";
  }

  lienPoint(code) { return `<a href="#" class="circ-ptlien" data-aj-fiche="${escapeHtml(code)}" title="Ouvrir la fiche du point">${escapeHtml(code)}</a>`; }

  // un réseau, comme les autres propositions de points : nom du circuit à gauche, petit tableau mains / pieds à droite
  reseauHtml(a) {
    const c = a.circuit && typeof Circuits !== "undefined" ? Circuits.parId(a.circuit) : null;
    const nom = c ? Circuits.nomCourt(c) : "";
    const pts = a.points || [];
    const aff = p => this.lienPoint(typeof Reseau !== "undefined" ? Reseau.nomPoint(p.point) : p.point) + (p.cote ? ` <span class="muted">(${escapeHtml(p.cote)})</span>` : "") + (p.raison ? ` <span class="muted aj-raison">— ${escapeHtml(p.raison)}</span>` : "");
    let grille = "", hors = pts;
    if (c) {
      const pos = {};
      hors = [];
      pts.forEach(p => { const k = this.caseDe(c, p); if (k) (pos[k] = pos[k] || []).push(p); else hors.push(p); });
      grille = `<div class="aj-grille">${c.grille.map(k => `<div class="aj-case">${(pos[k] || []).length ? "" : `<span class="aj-canal">${escapeHtml(k)}</span>`}${(pos[k] || []).map(p => `<div>${aff(p)}</div>`).join("")}</div>`).join("")}</div>`;
    }
    return `<div class="aj-res"><div class="aj-circ">${c ? escapeHtml(nom) : '<span class="muted">circuit non choisi</span>'}</div>${grille}</div>` +
      `<p class="aj-pied" data-aj="${a.id}"><strong>${escapeHtml(a.texte)}</strong>${hors.length ? ` · hors grille : ${hors.map(aff).join(", ")}` : ""}${a.note ? ` — ${this.texte(a.note)}` : ""} ${this.boutonsAjout(a.id)}</p>`;
  }

  boutonsAjout(id) {
    return `<button type="button" class="cmp-add consult-add" data-aj-cons="${id}" title="Ajouter à la consultation en cours">＋ Consultation</button>` +
      `<button type="button" class="cmp-add" data-aj-suppr="${id}" title="Retirer">Retirer</button>`;
  }

  itemHtml(a) {
    return `<div class="aj-item" data-aj="${a.id}">${this.codes(a.texte).map(c => this.lienPoint(c)).join(" + ")}${a.note ? ` — ${this.texte(a.note)}` : ""} ${this.boutonsAjout(a.id)}</div>`;
  }

  blocAjouts(cle) {
    const l = this.ajouts[cle] || [];
    const zf = l.filter(a => a.type !== "reseau" && a.rubrique !== "toutes"), tt = l.filter(a => a.type !== "reseau" && a.rubrique === "toutes"), rs = l.filter(a => a.type === "reseau");
    const ligne = (lib, corps) => `<div class="aj-row"><div class="aj-lab">${lib}</div><div class="aj-val">${corps}</div></div>`;
    const tab = (zf.length ? ligne("Acupuncture des zàng fǔ", zf.map(a => this.itemHtml(a)).join("")) : "") +
      (rs.length ? ligne("Acupuncture classique", rs.map(a => this.reseauHtml(a)).join("")) : "") +
      (tt.length ? ligne("Pour toutes les situations", tt.map(a => this.itemHtml(a)).join("")) : "");
    const id = "aj-" + escapeHtml(cle).replace(/[^a-z0-9]/gi, "");
    return `<div class="aj-bloc" data-aj-cle="${escapeHtml(cle)}"><h4 class="sec-sub">Mes points, associations et réseaux</h4>` +
      (tab ? `<div class="aj-tab">${tab}</div>` : `<p class="muted">Rien d’ajouté pour l’instant.</p>`) +
      `<div class="aj-form"><input type="text" class="aj-texte" placeholder="Point (V 12) ou association (VB 20 + DM 16)" aria-label="Point ou association de points">` +
      `<input type="text" class="aj-note" placeholder="Raison, ou nom du réseau" aria-label="Raison ou nom du réseau">` +
      `<select class="aj-rubrique" aria-label="Rubrique"><option value="zangfu">Acupuncture des zàng fǔ</option><option value="toutes">Pour toutes les situations</option></select>` +
      `<button type="button" class="cmp-add" data-aj-ajouter>Ajouter</button></div>` +
      `<div class="aj-form"><label class="muted" for="${id}">Réseau sur le circuit</label>` +
      `<select class="aj-circuit" id="${id}">${this.optionsCircuits()}</select>` +
      `<button type="button" class="cmp-add" data-aj-reseau title="Les points écrits ci-dessus (VB 20 + DM 16 + …), ou à défaut ceux de la consultation en cours ; jamais le nom de la patiente">Proposer ce réseau</button></div>` +
      `<p class="muted aj-avis"></p></div>`;
  }

  optionsCircuits() {
    if (typeof Circuits === "undefined" || !(Circuits.liste || []).length) return `<option value="">(circuits non chargés)</option>`;
    const cur = (typeof Reseau !== "undefined" && Reseau.etat && Reseau.etat.circuit) || "";
    return `<option value="">Choisir un circuit…</option>` + Circuits.liste.map(c => `<option value="${escapeHtml(c.id)}"${c.id === cur ? " selected" : ""}>${escapeHtml(Circuits.nomCourt(c))} (${escapeHtml(c.grille.join(", "))})</option>`).join("");
  }

  async sauverAjouts(cle, liste) {
    let courant = {};
    try { courant = (await Store.existe(this.cheminAjouts)) === false ? {} : ((await Store.readJSON(this.cheminAjouts)).ajouts || {}); } catch (e) { courant = this.ajouts; }
    if (liste.length) courant[cle] = liste; else delete courant[cle];
    await Store.writeJSON(this.cheminAjouts, { ajouts: courant });
    this.ajouts = courant;
  }

  lierAjouts(racine) {
    racine.querySelectorAll(".aj-bloc:not([data-lie])").forEach(bloc => {
      bloc.dataset.lie = "1";
      const cle = bloc.dataset.ajCle;
      const avis = t => { bloc.querySelector(".aj-avis").textContent = t; };
      const rafraichir = () => { const n = document.createElement("div"); n.innerHTML = this.blocAjouts(cle); bloc.replaceWith(n.firstChild); this.lierAjouts(racine); };
      const liste = () => [...(this.ajouts[cle] || [])];
      const enregistrer = async nouvelle => {
        try { await this.sauverAjouts(cle, nouvelle); rafraichir(); } catch (e) { avis("Enregistrement impossible : " + e.message); }
      };
      const versConsultation = c => {
        const e = Reseau.entreePoint(c);
        if (e) Reseau.ajouterEntree(e, "mes notes"); else Reseau.ajouter({ point: c, source: "mes notes" });
      };
      const saisie = () => bloc.querySelector(".aj-texte"), note = () => bloc.querySelector(".aj-note");
      const ajouter = () => {
        const t = saisie().value.trim();
        if (!t) { avis("Écris un point (V 12) ou une association (VB 20 + DM 16)."); return; }
        const codes = this.codes(t);
        const a = { id: "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 4), type: codes.length > 1 ? "association" : "point", texte: codes.join(" + "), rubrique: bloc.querySelector(".aj-rubrique").value };
        if (note().value.trim()) a.note = note().value.trim();
        enregistrer([...liste(), a]);
      };
      bloc.querySelector("[data-aj-ajouter]").addEventListener("click", ajouter);
      bloc.querySelectorAll(".aj-texte, .aj-note").forEach(i => i.addEventListener("keydown", ev => { if (ev.key === "Enter") ajouter(); }));
      bloc.querySelector("[data-aj-reseau]").addEventListener("click", () => {
        const et = Reseau.etat, circuit = bloc.querySelector(".aj-circuit").value;
        const codes = saisie().value.trim() ? this.codes(saisie().value) : [];
        let points;
        if (codes.length) {
          points = codes.map(c => { const e = Reseau.entreePoint(c); return { point: e ? e.id.replace(/\s+/g, "") : c, canal: e ? e.canal : Reseau.canalDe(c), raison: "", cote: "", tung: false, tungId: "" }; });
        } else {
          points = (et.points || []).map(p => ({ point: p.point, canal: p.canal || "", raison: p.raison || "", cote: p.cote || "", tung: !!p.tung, tungId: p.tungId || "" }));
        }
        if (!points.length) { avis("Écris les points du réseau (VB 20 + DM 16 + …) ou ajoute-les à la consultation en cours."); return; }
        if (!circuit) { avis("Choisis le circuit : c’est lui qui donne le petit tableau des mains et des pieds."); return; }
        const nom = note().value.trim() || "Réseau";
        enregistrer([...liste(), { id: "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 4), type: "reseau", texte: nom, circuit, points }]);
      });
      bloc.querySelectorAll("[data-aj-suppr]").forEach(b => b.addEventListener("click", () => enregistrer(liste().filter(x => x.id !== b.dataset.ajSuppr))));
      bloc.querySelectorAll("[data-aj-cons]").forEach(b => b.addEventListener("click", () => {
        const a = liste().find(x => x.id === b.dataset.ajCons);
        if (!a) return;
        if (a.type === "reseau") {
          if (a.circuit) Reseau.choisirCircuit(a.circuit);
          (a.points || []).forEach(p => Reseau.ajouter({ ...p, source: "mes notes" }));
        } else this.codes(a.texte).forEach(versConsultation);
      }));
      bloc.querySelectorAll("[data-aj-fiche]").forEach(a => a.addEventListener("click", ev => { ev.preventDefault(); Onglets.ouvrirPoint(a.dataset.ajFiche); }));
    });
  }

  show(id) {
    const f = this.data.fiches.find(x => x.id === id);
    if (!f) return;
    if (this.vue && f.vue && f.vue !== this.vue) {
      this.vue = f.vue;
      this.renderVues();
      this.renderList();
    }
    this.courante = id;
    this.el("list").querySelectorAll("li").forEach(li => li.classList.toggle("selected", li.dataset.id === id));
    const signes = f.signes && f.signes.length ? `<section><h3>Signes</h3><ul class="tcm-list">${f.signes.map(l => `<li>${this.texte(l)}</li>`).join("")}</ul></section>` : "";
    const verif = f.a_verifier && f.a_verifier.length ? `<section><h3>À vérifier</h3>${f.a_verifier.map(v => `<span class="tag-verifier">⚠ ${escapeHtml(v)}</span>`).join("")}</section>` : "";
    const el = this.el("detail");
    el.innerHTML = `<h2>${escapeHtml(f.nom)}</h2><p class="muted">${escapeHtml(f.groupe)}${f.pinyin ? " · " + escapeHtml(f.pinyin) : ""}</p>` +
      signes + (f.sections || []).map(s => this.section(s)).join("") +
      (f.ajouts || this.blocParFiche ? `<section>${this.blocAjouts(f.id)}</section>` : "") + verif +
      (f.source ? `<p class="muted">Source : ${escapeHtml(f.source)}</p>` : "");
    el.querySelectorAll("[data-bi-fiche]").forEach(a => a.addEventListener("click", ev => {
      ev.preventDefault();
      const e = Formules.index.find(x => x.id === a.dataset.biFiche);
      if (!e) return;
      document.querySelector('.tab-btn[data-tab="formules"]').click();
      Formules.showDetail(e);
    }));
    this.lierAjouts(el);
    el.querySelectorAll("[data-fiche-notes]").forEach(a => a.addEventListener("click", ev => {
      ev.preventDefault();
      this.show(a.dataset.ficheNotes);
    }));
    const liSel = this.el("list").querySelector("li.selected");
    if (liSel && liSel.scrollIntoView) liSel.scrollIntoView({ block: "nearest" });
    window.scrollTo(0, 0);
  }
}

const ObstructionsBi = new FichesNotes("bi", "notes_personnelles/obstructions_bi.json", { blocParFiche: true });
const PathologiesResp = new FichesNotes("resp", "notes_personnelles/pathologies_respiratoires.json");
ObstructionsBi.load();
PathologiesResp.load();
