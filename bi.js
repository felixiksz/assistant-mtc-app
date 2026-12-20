/* ============================= Diagnostic > fiches de notes (Obstructions bì, Pathologies respiratoires) =============================
   Fiches lues dans data/notes_personnelles/*.json (dépôt de données privé) : si le fichier est absent, l’onglet disparaît.
   Un fichier peut proposer plusieurs « vues » (par maladie, par syndrome, par formule) : les fiches se renvoient les unes aux autres
   avec la syntaxe [[id|texte]]. */
class FichesNotes {
  constructor(prefixe, chemin) {
    this.p = prefixe;
    this.chemin = chemin;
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
    return `<section><h3>${this.texte(s.titre)}</h3>${corps}</section>`;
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
      signes + (f.sections || []).map(s => this.section(s)).join("") + verif +
      (f.source ? `<p class="muted">Source : ${escapeHtml(f.source)}</p>` : "");
    el.querySelectorAll("[data-bi-fiche]").forEach(a => a.addEventListener("click", ev => {
      ev.preventDefault();
      const e = Formules.index.find(x => x.id === a.dataset.biFiche);
      if (!e) return;
      document.querySelector('.tab-btn[data-tab="formules"]').click();
      Formules.showDetail(e);
    }));
    el.querySelectorAll("[data-fiche-notes]").forEach(a => a.addEventListener("click", ev => {
      ev.preventDefault();
      this.show(a.dataset.ficheNotes);
    }));
    const liSel = this.el("list").querySelector("li.selected");
    if (liSel && liSel.scrollIntoView) liSel.scrollIntoView({ block: "nearest" });
    window.scrollTo(0, 0);
  }
}

const ObstructionsBi = new FichesNotes("bi", "notes_personnelles/obstructions_bi.json");
const PathologiesResp = new FichesNotes("resp", "notes_personnelles/pathologies_respiratoires.json");
ObstructionsBi.load();
PathologiesResp.load();
