/* ============================= Diagnostic > Obstructions bì =============================
   Fiches sur les scénarios du syndrome d’obstruction (bì zhèng) et leurs traitements. Lu dans data/notes_personnelles/obstructions_bi.json
   (dépôt de données privé) : si le fichier est absent, l’onglet disparaît. */
const ObstructionsBi = {
  CHEMIN: "notes_personnelles/obstructions_bi.json",
  data: null,
  courante: null,

  async load() {
    const liste = document.getElementById("bi-list");
    if (!liste) return;
    try {
      this.data = await Store.readJSON(this.CHEMIN);
    } catch (e) {
      document.getElementById("bi-detail").innerHTML = `<p class="muted">Notes indisponibles (${escapeHtml(e.message)}).</p>`;
      return;
    }
    this.renderList();
    this.show(this.data.fiches[0].id);
  },

  renderList() {
    const ul = document.getElementById("bi-list");
    ul.innerHTML = "";
    let groupe = null;
    this.data.fiches.forEach(f => {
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
    document.getElementById("bi-count").textContent = this.data.fiches.length + " fiches";
  },

  nom(p) { return `<span class="tcm-substance">${escapeHtml(p[0])}</span> <span class="tcm-hanzi-inline">${escapeHtml(p[1])}</span>`; },
  texte(t) { return tcmHighlightInline(escapeHtml(t)); },

  composition(fm) {
    if (fm.groupes) {
      return `<table class="notes-table"><thead><tr><th>Substances</th><th>Rôle</th></tr></thead><tbody>` +
        fm.groupes.map(g => `<tr><td data-col="Substances">${g.substances.map(p => this.nom(p)).join(" · ")}</td><td data-col="Rôle">${escapeHtml(g.fonction)}</td></tr>`).join("") +
        `</tbody></table>`;
    }
    if (fm.substances) return `<p>${fm.substances.map(p => this.nom(p)).join(" · ")}</p>`;
    return "";
  },

  formule(d) {
    const fm = this.data.formules[d.ref] || { nom: d.ref, hanzi: "" };
    const ajouts = (d.ajouts || []).map(p => ` + ${this.nom(p)}`).join("");
    const lien = fm.fiche ? ` <a href="#" class="circ-ptlien" data-bi-fiche="${escapeHtml(fm.fiche)}" title="Ouvrir la fiche de la formule">fiche</a>` : "";
    const compo = this.composition(fm);
    const origine = fm.origine ? `<p class="muted">${escapeHtml(fm.origine)}</p>` : "";
    const indic = fm.indication ? `<p>${this.texte(fm.indication)}</p>` : "";
    return `<li><span class="tcm-formule">${escapeHtml(fm.nom)}</span> <span class="tcm-hanzi-inline">${escapeHtml(fm.hanzi || "")}</span>${ajouts}${lien}` +
      (d.note ? ` : ${this.texte(d.note)}` : "") +
      (compo ? `<details><summary>Composition</summary>${origine}${indic}${compo}</details>` : "") + `</li>`;
  },

  tableau(t) {
    return `<table class="notes-table"><thead><tr>${t.colonnes.map(c => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead><tbody>` +
      t.lignes.map(l => `<tr>${l.map((c, i) => `<td data-col="${escapeHtml(t.colonnes[i])}">${this.texte(c)}</td>`).join("")}</tr>`).join("") +
      `</tbody></table>`;
  },

  section(s) {
    let corps = "";
    if (s.lignes) corps += `<ul class="tcm-list">${s.lignes.map(l => `<li>${this.texte(l)}</li>`).join("")}</ul>`;
    if (s.formules) corps += `<ul class="tcm-list">${s.formules.map(d => this.formule(d)).join("")}</ul>`;
    if (s.substances) corps += `<p>${s.substances.map(p => this.nom(p)).join(" · ")}</p>`;
    if (s.tableau) corps += this.tableau(s.tableau);
    return `<section><h3>${this.texte(s.titre)}</h3>${corps}</section>`;
  },

  show(id) {
    const f = this.data.fiches.find(x => x.id === id);
    if (!f) return;
    this.courante = id;
    document.querySelectorAll("#bi-list li").forEach(li => li.classList.toggle("selected", li.dataset.id === id));
    const signes = f.signes && f.signes.length ? `<section><h3>Signes</h3><ul class="tcm-list">${f.signes.map(l => `<li>${this.texte(l)}</li>`).join("")}</ul></section>` : "";
    const verif = f.a_verifier && f.a_verifier.length ? `<section><h3>À vérifier</h3>${f.a_verifier.map(v => `<span class="tag-verifier">⚠ ${escapeHtml(v)}</span>`).join("")}</section>` : "";
    const el = document.getElementById("bi-detail");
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
    window.scrollTo(0, 0);
  }
};
ObstructionsBi.load();
