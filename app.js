"use strict";

/* ============================= Onglets ============================= */
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
    // menu des sections : l'entrée correspondante est marquée et son nom s'affiche sur le bouton du menu
    const entree = document.querySelector('#menu-panneau .tab-btn[data-tab="' + btn.dataset.tab + '"]');
    if (entree) entree.classList.add("active");
    const lib = document.getElementById("menu-courant");
    if (lib) lib.textContent = (entree || btn).title || (entree || btn).textContent.trim();
  });
});
(() => {
  const bt = document.getElementById("menu-btn"), pan = document.getElementById("menu-panneau");
  if (!bt || !pan) return;
  const fermer = () => { pan.hidden = true; bt.setAttribute("aria-expanded", "false"); };
  bt.addEventListener("click", e => { e.stopPropagation(); pan.hidden = !pan.hidden; bt.setAttribute("aria-expanded", String(!pan.hidden)); });
  document.addEventListener("click", e => { if (!pan.hidden && !e.target.closest(".menu-onglets")) fermer(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") fermer(); });
  pan.querySelectorAll(".tab-btn").forEach(b => b.addEventListener("click", fermer));
})();

/* ============================= Source des données (local ou GitHub) =============================
   Toutes les lectures/écritures de fichiers JSON passent par Store, qui redirige soit vers le disque
   local (File System Access API, via DataDir), soit vers un dépôt GitHub privé (API Contents), selon
   le mode choisi dans Paramètres. Les images restent toujours locales, seul le contenu texte peut
   être synchronisé via GitHub pour un accès multi-appareils. */
// copie durable (IndexedDB) des fichiers lus sur GitHub : clé -> { sha, data }
const CacheJSON = {
  _db: null,
  ouvrir() {
    if (!this._db) this._db = new Promise(ok => {
      try {
        const r = indexedDB.open("mtc_cache", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("json");
        r.onsuccess = () => ok(r.result);
        r.onerror = () => ok(null);
      } catch (e) { ok(null); }
    });
    return this._db;
  },
  async lire(cle) {
    const db = await this.ouvrir();
    if (!db) return null;
    return new Promise(ok => { try { const q = db.transaction("json").objectStore("json").get(cle); q.onsuccess = () => ok(q.result || null); q.onerror = () => ok(null); } catch (e) { ok(null); } });
  },
  async ecrire(cle, val) {
    const db = await this.ouvrir();
    if (!db) return;
    try { db.transaction("json", "readwrite").objectStore("json").put(val, cle); } catch (e) { /* stockage plein ou indisponible : on s'en passe */ }
  }
};

const Store = {
  mode: "local", // "local" | "github"
  gh: { owner: "", repo: "", branch: "main", token: "" },
  _shaCache: new Map(),
  _img: new Map(),     // chemin relatif -> promesse d'une adresse locale (blob) de l'image

  init() {
    try {
      const saved = JSON.parse(localStorage.getItem("mtc_store_config") || "null");
      if (saved) {
        this.mode = saved.mode === "github" ? "github" : "local";
        this.gh = Object.assign({ owner: "", repo: "", branch: "main", token: "" }, saved.gh || {});
        return;
      }
    } catch (e) { /* config absente ou invalide, on reste en local */ }
    // Pas de config sauvegardée : si cette copie est hébergée (PWA sur GitHub Pages), il n'y a
    // pas de disque local à lire — on bascule par défaut sur le mode GitHub avec owner/repo
    // pré-remplis. Le token n'est JAMAIS pré-rempli ici : l'utilisatrice doit le coller elle-même.
    if (location.hostname.endsWith("github.io")) {
      this.mode = "github";
      this.gh = { owner: "felixiksz", repo: "Assistant-MTC", branch: "main", token: "" };
      this._needsTokenPrompt = true;
    }
  },

  persist() {
    localStorage.setItem("mtc_store_config", JSON.stringify({ mode: this.mode, gh: this.gh }));
  },

  useLocal() {
    this.mode = "local";
    this.persist();
  },

  useGithub(owner, repo, branch, token) {
    this.gh = { owner: owner.trim(), repo: repo.trim(), branch: (branch || "main").trim(), token: token.trim() };
    this.mode = "github";
    this._shaCache.clear();
    this.persist();
  },

  async readJSON(relPath) {
    if (this.mode === "github") return this._ghGet(relPath);
    const res = await fetch("data/" + relPath, { cache: "no-store" });
    if (!res.ok) throw new Error(relPath + " introuvable (" + res.status + ")");
    return res.json();
  },

  // Adresse utilisable dans <img> pour une image du dossier data/ : en mode local, le chemin du disque ;
  // en mode GitHub (téléphone, copie hébergée), l'image est lue dans le dépôt de données avec le token puis servie comme blob.
  imageUrl(relPath) {
    if (this.mode !== "github") return Promise.resolve("data/" + relPath);
    if (!this._img.has(relPath)) {
      this._img.set(relPath, (async () => {
        const res = await fetch(this._ghUrl(relPath) + "?ref=" + encodeURIComponent(this.gh.branch),
          { headers: { "Authorization": "Bearer " + this.gh.token, "Accept": "application/vnd.github.raw+json" } });
        if (!res.ok) throw new Error(res.status === 404 ? "introuvable dans le dépôt de données" : "erreur GitHub " + res.status);
        return URL.createObjectURL(await res.blob());
      })().catch(e => { this._img.delete(relPath); throw e; }));
    }
    return this._img.get(relPath);
  },

  // remplit les images marquées data-gh-rel (lien <a> + <img>) d'une fiche déjà affichée
  hydrateImages(racine) {
    racine.querySelectorAll("[data-gh-rel]").forEach(async a => {
      if (!a.dataset.ghRel) return;           // mode local : l'image se charge directement depuis data/
      try {
        const url = await this.imageUrl(a.dataset.ghRel);
        a.href = url;
        const img = a.querySelector("img");
        if (img) img.src = url;
      } catch (e) {
        a.insertAdjacentHTML("afterend", `<p class="muted">Image indisponible (${escapeHtml(e.message)}).</p>`);
      }
    });
  },

  async writeJSON(relPath, obj) {
    if (this.mode === "github") return this._ghPut(relPath, obj);
    return DataDir.writeWholeFile(relPath, JSON.stringify(obj, null, 2));
  },

  // enregistre un fichier binaire (image) dans le dossier de données : sur le disque en mode local, dans le dépôt en mode GitHub
  async writeBinary(relPath, blob) {
    if (this.mode !== "github") {
      const { dir, filename } = await DataDir.getDirFor(relPath);
      const fh = await dir.getFileHandle(filename, { create: true }), w = await fh.createWritable();
      await w.write(blob); await w.close();
      return;
    }
    const b64 = await new Promise((oui, non) => { const fr = new FileReader(); fr.onload = () => oui(String(fr.result).split(",")[1]); fr.onerror = () => non(fr.error); fr.readAsDataURL(blob); });
    const res = await fetch(this._ghUrl(relPath), { method: "PUT", headers: this._ghHeaders(true), body: JSON.stringify({ message: "Assistant Diagnostic MTC : image " + relPath, content: b64, branch: this.gh.branch }) });
    if (!res.ok) throw new Error("envoi de l'image refusé par GitHub (" + res.status + ")");
    this._img.delete(relPath);
  },

  async writeArrayItem(relPath, matchField, matchValue, updatedObj) {
    if (this.mode === "github") {
      let arr = [];
      try { arr = await this._ghGet(relPath); } catch (e) { arr = []; }
      const idx = arr.findIndex(x => x[matchField] === matchValue);
      if (idx === -1) arr.push(updatedObj); else arr[idx] = updatedObj;
      return this._ghPut(relPath, arr);
    }
    return DataDir.writeArrayItem(relPath, matchField, matchValue, updatedObj);
  },

  _ghUrl(relPath) {
    return `https://api.github.com/repos/${this.gh.owner}/${this.gh.repo}/contents/${relPath}`;
  },

  _ghHeaders(withJsonBody) {
    const h = { "Authorization": "Bearer " + this.gh.token, "Accept": "application/vnd.github+json" };
    if (withJsonBody) h["Content-Type"] = "application/json";
    return h;
  },

  // pas plus de 6 requêtes à la fois vers GitHub (au-delà, il refuse et ralentit) ; nouvel essai si le serveur est occupé
  _actifs: 0, _attente: [],
  _limite(fn) {
    return new Promise((ok, non) => {
      const lance = () => {
        this._actifs++;
        Promise.resolve().then(fn).then(ok, non).finally(() => { this._actifs--; const s = this._attente.shift(); if (s) s(); });
      };
      if (this._actifs < 6) lance(); else this._attente.push(lance);
    });
  },
  async _requete(url, entetes) {
    let res;
    for (let essai = 0; essai < 3; essai++) {
      res = await this._limite(() => fetch(url, { headers: entetes }));
      if (res.ok || (res.status !== 403 && res.status !== 429 && res.status < 500)) return res;
      await new Promise(r => setTimeout(r, 700 * (essai + 1)));
    }
    return res;
  },

  // liste d'un dossier du dépôt (nom -> empreinte) : une seule requête pour tous les fichiers du dossier, gardée pendant la visite
  _listes: new Map(),
  _ghListe(dossier) {
    if (!this._listes.has(dossier)) {
      this._listes.set(dossier, (async () => {
        try {
          const res = await this._requete(this._ghUrl(dossier) + "?ref=" + encodeURIComponent(this.gh.branch), this._ghHeaders());
          if (res.status === 404) return { statut: 404, noms: new Map() };
          if (!res.ok) return null;
          const l = await res.json();
          return Array.isArray(l) ? { statut: 200, noms: new Map(l.map(x => [x.name, x.sha])) } : null;
        } catch (e) { return null; }
      })().then(r => { if (!r) this._listes.delete(dossier); return r; }));
    }
    return this._listes.get(dossier);
  },
  _cleCache(relPath) { return this.gh.owner + "/" + this.gh.repo + "@" + this.gh.branch + ":" + relPath; },

  // Le fichier n'est retéléchargé que s'il a changé : son empreinte (sha) est comparée à celle gardée dans l'appareil.
  // Si GitHub ne répond pas (hors ligne, limite atteinte), la copie gardée sert quand même.
  async _ghGet(relPath) {
    const i = relPath.lastIndexOf("/"), dossier = i < 0 ? "" : relPath.slice(0, i), nom = relPath.slice(i + 1);
    const [liste, cache] = await Promise.all([this._ghListe(dossier), CacheJSON.lire(this._cleCache(relPath))]);
    const sha = liste && liste.noms.get(nom);
    if (cache && (sha ? cache.sha === sha : !liste)) { this._shaCache.set(relPath, cache.sha); return cache.data; }
    try {
      const res = await this._requete(this._ghUrl(relPath) + "?ref=" + encodeURIComponent(this.gh.branch), this._ghHeaders());
      if (!res.ok) {
        if (res.status === 404) throw new Error("GitHub : " + relPath + " introuvable dans " + this.gh.owner + "/" + this.gh.repo);
        throw new Error("GitHub : erreur " + res.status + " sur " + relPath);
      }
      const data = await res.json();
      let objet;
      if (data.content) objet = JSON.parse(decodeURIComponent(escape(atob(data.content.replace(/\n/g, "")))));
      else {                                                       // fichier de plus de 1 Mo : le contenu n'est pas dans la réponse
        const brut = await this._requete(this._ghUrl(relPath) + "?ref=" + encodeURIComponent(this.gh.branch), { "Authorization": "Bearer " + this.gh.token, "Accept": "application/vnd.github.raw+json" });
        if (!brut.ok) throw new Error("GitHub : erreur " + brut.status + " sur " + relPath);
        objet = JSON.parse(await brut.text());
      }
      this._shaCache.set(relPath, data.sha);
      CacheJSON.ecrire(this._cleCache(relPath), { sha: data.sha, data: objet });
      return objet;
    } catch (e) {
      if (cache && !/introuvable/.test(e.message)) return cache.data;       // pas de réseau ou limite atteinte : la copie gardée
      throw e;
    }
  },

  async _ghPut(relPath, obj) {
    const jsonText = JSON.stringify(obj, null, 2);
    const b64 = btoa(unescape(encodeURIComponent(jsonText)));
    let sha = this._shaCache.get(relPath);
    if (!sha) {
      try {
        const cur = await fetch(this._ghUrl(relPath) + "?ref=" + encodeURIComponent(this.gh.branch), { headers: this._ghHeaders() });
        if (cur.ok) { const cd = await cur.json(); sha = cd.sha; }
      } catch (e) { /* probablement un nouveau fichier */ }
    }
    const body = { message: "Assistant Diagnostic MTC : mise à jour " + relPath, content: b64, branch: this.gh.branch };
    if (sha) body.sha = sha;
    const res = await fetch(this._ghUrl(relPath), { method: "PUT", headers: this._ghHeaders(true), body: JSON.stringify(body) });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error("Échec d'écriture GitHub (" + res.status + ") sur " + relPath + " : " + errText.slice(0, 200));
    }
    const data = await res.json();
    if (data.content && data.content.sha) {
      this._shaCache.set(relPath, data.content.sha);
      CacheJSON.ecrire(this._cleCache(relPath), { sha: data.content.sha, data: obj });
      const i = relPath.lastIndexOf("/"), l = this._listes.get(i < 0 ? "" : relPath.slice(0, i));
      if (l) l.then(r => { if (r) r.noms.set(relPath.slice(i + 1), data.content.sha); });
    }
  },

  // le fichier existe-t-il dans les données ? true / false ; null si on ne peut pas le savoir (réseau, jeton absent ou refusé) : sans certitude, rien n'est retiré.
  // En mode GitHub, on lit la liste du dossier parent (petite) au lieu de télécharger le fichier.
  async existe(relPath) {
    try {
      if (this.mode !== "github") {
        const res = await fetch("data/" + relPath, { method: "HEAD", cache: "no-store" });
        return res.ok ? true : res.status === 404 ? false : null;
      }
      if (!this.gh.token) return null;
      const i = relPath.lastIndexOf("/"), dossier = i < 0 ? "" : relPath.slice(0, i), nom = relPath.slice(i + 1);
      const l = await this._ghListe(dossier);
      if (!l) return null;
      return l.statut === 404 ? false : l.noms.has(nom);          // dossier absent du dépôt : false
    } catch (e) { return null; }
  },

  async testConnection() {
    await this._ghGet("formules/index.json");
    return true;
  }
};
Store.init();

/* Copie partagée avec un testeur : son dépôt de données ne contient que la base (pas tes notes, cas cliniques, extraits de livres ni points Tung).
   Les onglets dont les données sont absentes (introuvables dans le dépôt) sont retirés, au lieu d'afficher des erreurs. Une erreur autre qu'« introuvable »
   (réseau, jeton refusé) ne retire rien. */
window.addEventListener("load", async () => {          // après l'exécution de tous les scripts (tung.js attend le bouton de l'onglet Tung)
  const sondes = { "cas-pratique": "cas_pratique/index.json", "tableaux-psy": "tdah_transversal.json", "psy": "psycho_emotionnel/index.json", "tung": "tung/tung.json", "su-wen-74": "notes_livres/su_wen_74.json", "pouls-classiques": "notes_livres/pouls_classiques.json", "douze-points": "notes_livres/douze_points_tan.json", "dietetique": "notes_livres/dietetique.json", "plantes": "approches_prescription/occidental/index.json", "cephalees-zones": "notes_personnelles/cephalees_vent_zones.json", "bi-obstructions": "notes_personnelles/obstructions_bi.json", "resp-pathologies": "notes_personnelles/pathologies_respiratoires.json" };
  for (const [onglet, chemin] of Object.entries(sondes)) {
    if (await Store.existe(chemin) === false) document.querySelectorAll(`.tab-btn[data-tab="${onglet}"]`).forEach(b => b.remove());
  }
});

/* ============================= Édition en place (toutes les fiches) =============================
   Chaque fiche affichée peut être modifiée directement : bouton "Modifier cette fiche" -> zone de
   texte avec le JSON brut -> "Enregistrer" écrit le fichier soit sur le disque local (File System
   Access API, Chrome/Edge), soit dans le dépôt GitHub configuré (voir Store et Paramètres).
   Deux modes : fichier = un seul objet (formules, syndromes, psy, cas pratique), ou fichier = un
   tableau d'objets dont on édite un seul élément (base de points par canal). */
const DataDir = {
  handle: null,
  async pick() {
    if (!window.showDirectoryPicker) {
      throw new Error("Ton navigateur ne supporte pas cette fonction (utilise Chrome ou Edge).");
    }
    if (!this.handle) this.handle = await window.showDirectoryPicker();
    return this.handle;
  },
  async getDirFor(relPath) {
    const root = await this.pick();
    const parts = relPath.split("/");
    let dir = root;
    for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i], { create: true });
    return { dir, filename: parts[parts.length - 1] };
  },
  async writeWholeFile(relPath, jsonText) {
    const { dir, filename } = await this.getDirFor(relPath);
    const fh = await dir.getFileHandle(filename, { create: true });
    const w = await fh.createWritable();
    await w.write(jsonText);
    await w.close();
  },
  async writeArrayItem(relPath, matchField, matchValue, updatedObj) {
    const { dir, filename } = await this.getDirFor(relPath);
    const fh = await dir.getFileHandle(filename, { create: true });
    let arr = [];
    try { arr = JSON.parse(await (await fh.getFile()).text()); } catch (e) { arr = []; }
    const idx = arr.findIndex(x => x[matchField] === matchValue);
    if (idx === -1) arr.push(updatedObj); else arr[idx] = updatedObj;
    const w = await fh.createWritable();
    await w.write(JSON.stringify(arr, null, 2));
    await w.close();
  }
};

/* ============================= Base de formules ============================= */
/* ===== Liste groupée et repliable (recherche par catégories) : formules, syndromes… ===== */
const COULEURS_GROUPES = ["#378ADD", "#BA7517", "#1D9E75", "#7F77DD", "#D4537E", "#D85A30", "#639922", "#185FA5", "#993C1D", "#5F5E5A"];

// groupes : [{ id, nom, total, couleur?, items?: [...], sous?: [groupes] }]
// o : { tout (bool : tout déplié), ouverts (Set des groupes ouverts, mémorisé), item(li, x) }
function listeGroupee(ul, groupes, o) {
  ul.innerHTML = "";
  const rendre = (parent, g, niveau, couleur, cle) => {
    const li = document.createElement("li");
    li.className = "gl-groupe gl-n" + niveau;
    const det = document.createElement("details");
    det.open = !!o.tout || o.ouverts.has(cle);
    det.style.setProperty("--gl-couleur", g.couleur || couleur);
    det.innerHTML = `<summary><span class="gl-nom">${escapeHtml(g.nom)}</span><span class="gl-n">${g.total}</span></summary>`;
    det.addEventListener("toggle", () => { if (det.open) o.ouverts.add(cle); else o.ouverts.delete(cle); });
    const sub = document.createElement("ul");
    sub.className = "gl-items";
    (g.sous || []).forEach(sg => rendre(sub, sg, niveau + 1, g.couleur || couleur, cle + "/" + sg.id));
    (g.items || []).forEach(x => { const it = document.createElement("li"); it.className = "gl-item"; o.item(it, x); sub.appendChild(it); });
    det.appendChild(sub);
    li.appendChild(det);
    parent.appendChild(li);
  };
  groupes.forEach((g, i) => rendre(ul, g, 0, COULEURS_GROUPES[i % COULEURS_GROUPES.length], g.id));
}

// barre « Tout déplier / Tout replier » placée juste avant la liste
function barreGroupes(ul, surChoix) {
  let b = ul.previousElementSibling;
  if (b && b.classList.contains("gl-barre")) return;
  b = document.createElement("div");
  b.className = "gl-barre";
  b.innerHTML = `<button type="button" class="edit-toggle-btn" data-a="ouvrir">Tout déplier</button><button type="button" class="edit-toggle-btn" data-a="fermer">Tout replier</button>`;
  b.querySelectorAll("button").forEach(x => x.addEventListener("click", () => surChoix(x.dataset.a === "ouvrir")));
  ul.parentNode.insertBefore(b, ul);
}

/* ===== Nature des substances (chaud / tiède / neutre / frais / froid) : coloration de chaque substance dans la composition =====
   Données : reference/substances_nature/nature.json (généré par generer.py d'après la pharmacopée du jeu). */
const SubstanceNature = {
  data: null,
  parHanzi: new Map(),
  parCle: new Map(),
  _promesse: null,

  cle(t) { return String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]/g, ""); },

  async ensureLoaded() {
    if (this.data) return;
    if (!this._promesse) {
      this._promesse = Store.readJSON("reference/substances_nature/nature.json").then(d => {
        this.data = d;
        d.substances.forEach(s => { if (s.hanzi) this.parHanzi.set(s.hanzi, s); this.parCle.set(this.cle(s.pinyin), s); });
      }).catch(() => { /* pas de données : les fiches s'affichent sans nature */ });
    }
    await this._promesse;
    if (!this._promesseDoses) {
      this._promesseDoses = Store.readJSON("reference/posologies/posologies.json").then(d => {
        d.substances.forEach(p => { this.posoParId.set(p.id, p); this.posoParHanzi.set(p.hanzi, p); this.posoParCle.set(this.cle(p.pinyin), p); });
      }).catch(() => { /* pas de doses de référence : l'interface dit « dose à définir » */ });
    }
    await this._promesseDoses;
    if (!this._promesseEsprit) {
      this._promesseEsprit = Store.readJSON("reference/esprit/esprit.json").then(d => { this.espritParId = new Map(Object.entries(d.substances)); })
        .catch(() => { /* pas de synthèses : les noms restent sans info-bulle */ });
    }
    await this._promesseEsprit;
  },

  // « Esprit » du jeu Connections MTC : synthèse de la substance, affichée au survol (ou au toucher) de son nom
  espritParId: new Map(), _promesseEsprit: null,
  esprit(c) {
    const r = this.trouver(c), texte = r && this.espritParId.get(r.s.id);
    return texte ? { id: r.s.id, pinyin: r.s.pinyin, texte, base: r.alias } : null;
  },
  nom(c, html) {
    const e = this.esprit(c);
    return e ? `<span class="esp" tabindex="0" title="" data-esprit="${escapeHtml(e.id)}"${e.base ? ' data-base="1"' : ""}>${html}</span>` : html;
  },
  // texte libre d'ajout ou de retrait (« Jié Gěng 3 g », « A ou B ») : chaque nom reconnu reçoit son Esprit, le texte reste tel quel
  nomTexte(t) {
    return String(t).split(/(\s+ou\s+|\s*,\s*|\s+et\s+)/).map((x, i) => i % 2 ? escapeHtml(x)
      : this.nom({ substance_pinyin: x.replace(/\s*\(?\d.*$/, "") }, escapeHtml(x))).join("");
  },

  // doses de référence (champ « posologie » du jeu Connections MTC)
  posoParId: new Map(), posoParHanzi: new Map(), posoParCle: new Map(), _promesseDoses: null,
  poso(c) {
    const r = this.trouver(c);
    const nom = this.cle(String(c.substance_pinyin || "").replace(/\(.*?\)/g, ""));
    return (r && this.posoParId.get(r.s.id)) || (c.hanzi && this.posoParHanzi.get(String(c.hanzi).trim())) || this.posoParCle.get(nom) || null;
  },
  posoCourt(p) {
    const n = x => String(x).replace(".", ",").replace(/,0$/, "");
    return p.min === p.max ? `${n(p.min)} ${p.unite}` : `${n(p.min)} à ${n(p.max)} ${p.unite}`;
  },
  // pastille « 5 à 10 g » (info-bulle : texte complet de la posologie)
  pastilleDose(c) {
    const p = this.poso(c);
    return p ? `<span class="poso" title="${escapeHtml("Dose de référence (jeu Connections MTC) : " + p.texte)}">${escapeHtml(this.posoCourt(p))}${p.simple ? "" : " *"}</span>` : "";
  },

  // dose de la fiche vs fourchette de référence : "ok" (une des valeurs en g est dans la fourchette, y compris entre parenthèses),
  // "deborde" (chevauche sans y rentrer), "sous" / "au-dessus" (aucune valeur dans la fourchette) ; null si comparaison impossible (autre unité, QS…)
  etatDose(c) {
    const p = this.poso(c);
    if (!p || p.unite !== "g") return null;
    const qs = [...String(c.dose || "").matchAll(/(\d+(?:[.,]\d+)?)(?:\s*(?:à|-)\s*(\d+(?:[.,]\d+)?))?\s*g\b/g)]
      .map(m => { const a = parseFloat(m[1].replace(",", ".")); return [a, m[2] ? parseFloat(m[2].replace(",", ".")) : a]; });
    if (!qs.length) return null;
    if (qs.some(([a, b]) => a >= p.min && b <= p.max)) return { etat: "ok", p };
    if (qs.some(([a, b]) => !(b < p.min || a > p.max))) return { etat: "deborde", p };
    return { etat: qs[0][1] < p.min ? "sous" : "au-dessus", p };
  },
  // petit signe à côté de la dose (vide si dans la fourchette ou comparaison impossible)
  marqueDose(c) {
    const r = this.etatDose(c);
    if (!r || r.etat === "ok") return "";
    const txt = { deborde: "déborde de", sous: "est en dessous de", "au-dessus": "est au-dessus de" }[r.etat];
    const sym = { deborde: "≈", sous: "▼", "au-dessus": "▲" }[r.etat];
    return `<span class="poso-hors poso-${r.etat}" title="${escapeHtml(`La dose de la fiche (${c.dose}) ${txt} la fourchette de référence (${this.posoCourt(r.p)}). Pas forcément une erreur : dose classique, pilules, valeur propre à la formule…`)}">${sym}</span>`;
  },
  celluleDose(c) { return [this.pastilleDose(c), this.marqueDose(c)].filter(Boolean).join(" ") || '<span class="muted">—</span>'; },

  // substance de la composition -> fiche de pharmacopée ({ s, alias }) ou null
  trouver(c) {
    if (!this.data) return null;
    const nom = this.cle(String(c.substance_pinyin || "").replace(/\(.*?\)/g, ""));
    const direct = (c.hanzi && this.parHanzi.get(String(c.hanzi).trim())) || this.parCle.get(nom);
    if (direct) return { s: direct, alias: null };
    const a = this.data.alias[nom];
    const base = a && this.parCle.get(a);
    return base ? { s: base, alias: base.pinyin } : null;
  },

  classe(id) { return (this.data.echelle.find(e => e.id === id) || {}); },

  pastille(c) {
    const r = this.trouver(c);
    if (!r || !r.s.nature) return `<span class="nat nat-inconnue" title="Nature non renseignée dans ta pharmacopée">—</span>`;
    const e = this.classe(r.s.nature);
    const detail = [r.s.nature_brute && "Source : " + r.s.nature_brute, r.s.saveur && "Saveur : " + r.s.saveur, r.s.tropisme && "Tropisme : " + r.s.tropisme,
      r.alias && "(nature de « " + r.alias + " », substance de base)"].filter(Boolean).join(" · ");
    return `<span class="nat nat-${r.s.nature}" title="${escapeHtml(detail)}">${escapeHtml(e.label)}</span>`;
  }
};

/* ============ Cartes mentales de l'utilisatrice : compléments des fiches ============
   Données : formules/cartes_mentales/cartes.json (extrait de ses PDF par generer.py ; textes tels quels). */
const CarteMentale = {
  NAT: { T: "tiède", N: "neutre", F: "froid", C: "chaud", lgF: "légèrement froid", lgT: "légèrement tiède", Tox: "toxique" },
  SAV: { D: "doux", P: "piquant", Am: "amer", am: "amer", Ac: "acide", S: "salé" },
  TITRES: { syndromes: "Syndromes et applications", description: "Description", action: "Action", indications: "Indications", preparation: "Préparation", contre_indications: "Contre-indications", variation: "Variation" },
  cle(t) { return SubstanceNature.cle(String(t || "").replace(/[\u4e00-\u9fff]/g, "").replace(/\(.*?\)/g, "")); },
  carte(id, variation) { const d = Formules.cartes; return d ? ((variation ? d.variations : d.formules) || {})[id] || null : null; },
  PREFIXES: /^(zhi|sheng|chao|jiu|pao|yan|shu|xi|mizhi)/,
  // fonction d'une plante dans la formule : d'abord celle de ta carte mentale (« Tonifie le Qi », « Piquante fraiche »…),
  // sinon les actions de la pharmacopée du jeu (marquées comme telles)
  fonction(id, c, variation) {
    if (c.fonction) return { texte: c.fonction, source: "carte" };
    const carte = this.carte(id, variation);
    const k = this.cle(c.substance_pinyin), hz = String(c.hanzi || "").replace(/[^\u4e00-\u9fff]/g, "");
    if (carte) {
      const l = carte.ingredients.find(x => this.cle(x.nom) === k)
        || (hz.length >= 2 && carte.ingredients.find(x => x.hanzi && x.hanzi.length >= 2 && (x.hanzi === hz || hz.endsWith(x.hanzi) || x.hanzi.endsWith(hz))))
        || carte.ingredients.find(x => this.cle(x.nom) === k.replace(this.PREFIXES, ""));
      if (l) return { texte: l.fonction, source: "carte" };
    }
    const im = Formules.fonctionsImages && (Formules.fonctionsImages[id] || {})[k];
    if (im && !variation) return { texte: im.texte, source: "image" };
    const r = SubstanceNature.trouver(c), f = r && Formules.fonctions ? Formules.fonctions.get(r.s.id) : null;
    if (f && f.actions.length) return { texte: f.actions.slice(0, 3).join(" · "), source: "pharma", classe: f.classe };
    return { texte: "", source: "" };
  },
  celluleFonction(id, c, variation) {
    const r = this.fonction(id, c, variation);
    if (!r.texte) return '<span class="muted">—</span>';
    if (r.source === "image") return `${escapeHtml(r.texte)} <small class="muted">image d'analyse</small>`;
    return r.source === "carte" ? escapeHtml(r.texte) : `<span class="cm-pharma" title="${escapeHtml(r.classe || "")}">${escapeHtml(r.texte)}</span> <small class="muted">pharmacopée</small>`;
  },
  decoder(codes, table) {
    if (!codes) return "";
    return codes.split(",").filter(Boolean).map(t => table[t] ? `${escapeHtml(t)} (${table[t]})` : escapeHtml(t)).join(", ");
  },
  // nature et saveur (codes de ta carte, ou de la fiche) : une ligne dans l'en-tête de la fiche
  natSav(f) {
    const c = this.carte(f.id, false);
    const nat = f.nature_codes || (c && c.nat), sav = f.saveur_codes || (c && c.sav);
    if (!nat && !sav) return "";
    return `<p class="cm-natsav"><span class="cm-etiq">Nature</span> ${this.decoder(nat, this.NAT) || "—"} · <span class="cm-etiq">Saveur</span> ${this.decoder(sav, this.SAV) || "—"}</p>`;
  },
  // ce que ta carte ajoute à une rubrique de la fiche (sections dont moins de 75 % des mots sont déjà dans la fiche), rangé dans la rubrique elle-même
  plus(id, cles) {
    const c = this.carte(id, false);
    const sf = Formules.cartes && Formules.cartes.syndromes_famille ? Formules.cartes.syndromes_famille.formules[id] : null;
    const out = [];
    cles.forEach(k => {
      if (c && c.sections[k] && (c.couverture[k] == null || c.couverture[k] < 0.75)) out.push(c.sections[k]);
      if (k === "syndromes" && sf && (sf.couverture == null || sf.couverture < 0.75)) out.push(sf.texte);
    });
    return out.map(t => `<div class="cm-plus"><span class="cm-tag">carte</span><div class="cm-plus-texte">${escapeHtml(t)}</div></div>`).join("");
  },
  // sections de la carte absentes de la fiche (part des mots déjà dans la fiche < 75 %) ; pour une variation : toutes
  bloc(id, variation) {
    if (!variation) return "";
    const c0 = this.carte(id, variation);
    const sf = Formules.cartes && Formules.cartes.syndromes_famille ? Formules.cartes.syndromes_famille[variation ? "variations" : "formules"][id] : null;
    const sfMontre = sf && (variation || sf.couverture == null || sf.couverture < 0.75);
    if (!c0 && !sfMontre) return "";
    const c = c0 || { sections: {}, couverture: {}, modifications: [], ingredients: [], nat: null, sav: null, fichier: "carte de la famille" };
    const secs = Object.entries(c.sections).filter(([k, v]) => variation || c.couverture[k] == null || c.couverture[k] < 0.75);
    const nat = c.nat || c.sav ? `<p><span class="cm-etiq">Nature</span> ${this.decoder(c.nat, this.NAT) || "—"} · <span class="cm-etiq">Saveur</span> ${this.decoder(c.sav, this.SAV) || "—"} <span class="muted">(codes de ta carte)</span></p>` : "";
    const sections = secs.map(([k, v]) => `<div class="cm-sec"><span class="cm-etiq">${escapeHtml(this.TITRES[k] || k)}</span><div class="cm-texte">${escapeHtml(v)}</div></div>`).join("");
    const mods = !variation && c.modifications.length ? `<div class="cm-sec"><span class="cm-etiq">Modifications (ta carte)</span><table class="cm-tab"><thead><tr><th>Si…</th><th>Action</th><th>Plantes</th></tr></thead><tbody>${c.modifications.map(m => `<tr><td>${escapeHtml(m.condition)}</td><td>${escapeHtml(m.action)}</td><td>${[...m.ajouts.map(a => `<span class="cm-aj">+ ${escapeHtml(a)}</span>`), ...m.retraits.map(a => `<span class="cm-re">− ${escapeHtml(a)}</span>`), m.plantes_sans_signe ? `<span class="muted">à renforcer : ${escapeHtml(m.plantes_sans_signe)}</span>` : "", m.donne ? `<span class="muted">= ${escapeHtml(m.donne)}</span>` : ""].filter(Boolean).join(" ") || escapeHtml(m.plantes)}</td></tr>`).join("")}</tbody></table></div>` : "";
    const synd = sfMontre ? `<div class="cm-sec"><span class="cm-etiq">Syndrome (carte de la famille)</span><div class="cm-texte">${escapeHtml(sf.texte)}</div></div>` : "";
    if (!nat && !sections && !mods && !synd) return "";
    return `<section class="carte-mentale"><h3>Ta carte mentale${variation ? "" : " — en plus de la fiche"}</h3>${nat}${synd}${sections}${mods}<p class="muted cm-note">Textes de ta carte « ${escapeHtml(c.fichier.split("\\").pop().replace(/\.pdf$/, ""))} »${c0 ? "" : ""}, copiés tels quels.</p></section>`;
  },
  // texte des cartes de famille (blocs de la page, dans l'ordre de lecture), pour une famille de l'app
  blocFamille(categorieId) {
    const fams = (Formules.cartes && Formules.cartes.familles || []).filter(f => f.categories.includes(categorieId));
    if (!fams.length) return "";
    return fams.map(f => `<details class="cm-famille"><summary>Ta carte mentale de la famille « ${escapeHtml(f.fichier.replace(/^Cartes mentales /, "").replace(/\.pdf$/, ""))} »</summary>` +
      `<div class="cm-famille-corps">${f.blocs.map(b => `<p>${escapeHtml(b.texte)}</p>`).join("")}</div>` +
      `<p class="muted cm-note">Texte de ta carte, dans l'ordre de lecture ; le schéma (cercles, triangle) n'est pas reproduit.</p></details>`).join("");
  },
  // composition de la carte d'une variation (avec doses)
  tableauIngredients(c) {
    return `<table><thead><tr><th>Plante</th><th>Fonction</th><th>Dose</th></tr></thead><tbody>${c.ingredients.map(l => `<tr><td>${SubstanceNature.nom({ substance_pinyin: l.nom.replace(/[\u4e00-\u9fff]/g, ""), hanzi: l.hanzi }, escapeHtml(l.nom.replace(/[\u4e00-\u9fff]/g, "").replace(/\(\s*\)/g, "").replace(/\s+/g, " ").trim()))}</td><td>${escapeHtml(l.fonction)}</td><td>${escapeHtml(l.dose)}</td></tr>`).join("")}</tbody></table>`;
  },
  // modifications de la carte, au format du module des modifications (pour le Proposer et l'arbre)
  modifications(id) {
    const c = this.carte(id, false);
    if (!c) return [];
    return c.modifications.map(m => ({
      texte: `${m.condition} — ${m.action}${m.plantes ? " : " + m.plantes : ""}`, condition: m.condition, principe: m.action,
      ajouts: m.ajouts, retraits: m.retraits, signes: m.signes, source: "carte", donne: m.donne, renforcer: m.plantes_sans_signe
    }));
  },
  cleAjout(a) { return SubstanceNature.cle(String(a).replace(/\(.*?\)/g, "").replace(/\s+\d.*$/, "")); },
  // modifications de la fiche + celles de la carte qui n'y sont pas déjà (même ensemble de plantes ajoutées/retirées) ; chaque entrée garde sa source
  fusion(id, deFiche) {
    const exist = new Set((deFiche || []).map(m => [...m.ajouts.map(this.cleAjout), ...m.retraits.map(x => "-" + this.cleAjout(x))].sort().join("|")).filter(Boolean));
    const out = (deFiche || []).map(m => ({ ...m, source: m.source || "fiche" }));
    this.modifications(id).forEach(m => {
      const k = [...m.ajouts.map(this.cleAjout), ...m.retraits.map(x => "-" + this.cleAjout(x))].sort().join("|");
      if (k && exist.has(k)) return;
      out.push(m);
    });
    return out;
  }
};

/* ============ Modifications courantes en arbre : conditions (signes, syndromes) -> plantes ajoutées / retirées ============ */
const ModifArbre = {
  mods: null,
  signes: null,
  async chargeSignes() { if (!this.signes) { try { this.signes = new Map((await Store.readJSON("syndromes/signes_courts/signes_courts.json")).signes.map(x => [x.id, x.label])); } catch (e) { this.signes = new Map(); } } },
  async charge() { if (!this.mods) { try { this.mods = (await Store.readJSON("formules/modifications/modifications.json")).formules; } catch (e) { this.mods = {}; } } },
  async remplir(racine, f) {
    const sec = racine.querySelector("section.modifs");
    if (!sec) return;
    await this.charge(); await this.chargeSignes();
    await SubstanceNature.ensureLoaded(); await Animaux.ensureLoaded();
    const liste = CarteMentale.fusion(f.id, (this.mods[f.id] || {}).modifications).filter(m => m.ajouts.length || m.retraits.length || m.condition);
    if (!liste.length) return;
    const k = a => CarteMentale.cleAjout(a);
    // clé = plante + sens : une plante ajoutée dans une modification et retirée dans une autre donne deux nœuds
    const subs = new Map();
    const noter = (a, sens, i) => { const c = k(a) + ":" + sens; if (!subs.has(c)) subs.set(c, { nom: String(a).replace(/\(.*?\)/g, "").replace(/\s+\d.*$/, "").trim(), sens, liens: [] }); subs.get(c).liens.push(i); };
    liste.forEach((m, i) => { m.ajouts.forEach(a => noter(a, "+", i)); m.retraits.forEach(a => noter(a, "-", i)); });
    const gauche = liste.map((m, i) => `<div class="pm-cond" data-id="m${i}" data-liens="${[...m.ajouts.map(a => k(a) + ":+"), ...m.retraits.map(a => k(a) + ":-")].join(",")}">` +
      `<div class="pm-si"><span class="pm-si-t">Si</span><span class="pm-cond-t">${escapeHtml(m.condition || m.texte.slice(0, 120))}</span>${m.source === "carte" ? ' <span class="pm-src">carte mentale</span>' : m.source === "personnel" ? ' <span class="pm-src">ajout personnel</span>' : ""}</div>` +
      ((m.signes || []).length ? `<div class="pm-sigs">${m.signes.map(i => `<span>${escapeHtml(this.signes.get(i) || i)}</span>`).join("")}</div>` : "") +
      (m.principe ? `<div class="pm-principe">→ ${escapeHtml(m.principe)}</div>` : "") +
      (m.donne ? `<div class="pm-principe">= ${escapeHtml(m.donne)}</div>` : "") +
      (m.renforcer ? `<div class="pm-principe">à renforcer : ${escapeHtml(m.renforcer)}</div>` : "") + `</div>`).join("");
    const noeud = ([c, x]) => {
      const fake = { substance_pinyin: x.nom }, ajout = x.sens === "+";
      return `<div class="pm-sub ${ajout ? "pm-ajout" : "pm-retrait"}" data-id="s${c}" data-cle="${c}">${Animaux.marque(x.nom)}<span class="pm-sens">${ajout ? "+ ajouter" : "− retirer"}</span> <strong>${SubstanceNature.nom(fake, escapeHtml(x.nom))}</strong> ${SubstanceNature.pastille(fake)} ${SubstanceNature.pastilleDose(fake)}</div>`;
    };
    const ajoutes = [...subs.entries()].filter(([c, x]) => x.sens === "+"), retires = [...subs.entries()].filter(([c, x]) => x.sens === "-");
    const droite = (ajoutes.length ? `<div class="pm-groupe">On ajoute</div>${ajoutes.map(noeud).join("")}` : "") + (retires.length ? `<div class="pm-groupe">On retire</div>${retires.map(noeud).join("")}` : "");
    const texte = sec.querySelector(".modifs-texte") ? sec.querySelector(".modifs-texte").outerHTML : "";
    sec.querySelector(".modifs-corps").innerHTML =
      `<div class="pf-onglets"><button type="button" class="cat-chip active" data-v="arbre">Arbre</button><button type="button" class="cat-chip" data-v="texte">Texte du cours</button></div>` +
      `<div class="pm-vue" data-v="arbre"><p class="muted pf-legende">Trait plein = on ajoute la plante · trait pointillé = on la retire. Survole une condition ou une plante pour voir ses liens.</p>` +
      `<div class="pm-mm"><svg class="pf-traits" aria-hidden="true"></svg><div class="pm-gauche">${gauche}</div><div class="pm-droite">${droite}</div></div></div>` +
      `<div class="pm-vue" data-v="texte" style="display:none">${texte}</div>`;
    const montrer = v => { sec.querySelectorAll(".pm-vue").forEach(d => d.style.display = d.dataset.v === v ? "" : "none"); sec.querySelectorAll(".pf-onglets button").forEach(b => b.classList.toggle("active", b.dataset.v === v)); if (v === "arbre") this.tracer(sec); };
    sec.querySelectorAll(".pf-onglets button").forEach(b => b.addEventListener("click", () => montrer(b.dataset.v)));
    this.survol(sec);
    window.addEventListener("resize", () => { if (sec.isConnected) this.tracer(sec); });
    this.tracer(sec);
  },
  tracer(sec) {
    const mm = sec.querySelector(".pm-mm"), svg = mm && mm.querySelector("svg.pf-traits");
    if (!svg || mm.offsetParent === null) return;
    const r = mm.getBoundingClientRect();
    svg.setAttribute("width", r.width); svg.setAttribute("height", r.height);
    const noeuds = {};
    mm.querySelectorAll(".pm-sub").forEach(n => { noeuds[n.dataset.cle] = n.getBoundingClientRect(); });
    let h = "";
    mm.querySelectorAll(".pm-cond").forEach(c => {
      const b = c.getBoundingClientRect(), x1 = b.right - r.left, y1 = b.top + Math.min(20, b.height / 2) - r.top;
      (c.dataset.liens || "").split(",").filter(Boolean).forEach(l => {
        const sens = l.split(":")[1], n = noeuds[l];
        if (!n) return;
        const x2 = n.left - r.left, y2 = n.top + n.height / 2 - r.top, mx = (x1 + x2) / 2;
        h += `<path class="pf-trait" data-cond="${c.dataset.id}" data-sub="${l}" d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" fill="none" stroke="currentColor" stroke-width="1.4" ${sens === "-" ? 'stroke-dasharray="5 4"' : ""} opacity="0.55"/>`;
      });
    });
    svg.innerHTML = h;
  },
  survol(sec) {
    const mm = sec.querySelector(".pm-mm"); if (!mm) return;
    const allumer = (cond, sub) => {
      mm.classList.add("pf-focus");
      const lies = new Set();
      mm.querySelectorAll(".pf-trait").forEach(t => { const on = (cond && t.dataset.cond === cond) || (sub && t.dataset.sub === sub); t.style.opacity = on ? 0.95 : 0.06; if (on) { lies.add("c" + t.dataset.cond); lies.add("s" + t.dataset.sub); } });
      mm.querySelectorAll(".pm-cond, .pm-sub").forEach(n => n.classList.toggle("pf-lie", lies.has(n.dataset.id) || (n.dataset.id === cond) || (n.dataset.id === "s" + sub)));
    };
    const eteindre = () => { mm.classList.remove("pf-focus"); mm.querySelectorAll(".pf-lie").forEach(n => n.classList.remove("pf-lie")); this.tracer(sec); };
    mm.querySelectorAll(".pm-cond").forEach(n => { n.addEventListener("mouseenter", () => allumer(n.dataset.id, null)); n.addEventListener("mouseleave", eteindre); });
    mm.querySelectorAll(".pm-sub").forEach(n => { n.addEventListener("mouseenter", () => allumer(null, n.dataset.cle)); n.addEventListener("mouseleave", eteindre); });
  }
};

const Formules = {
  index: [],
  byId: new Map(),
  activeCategory: null,
  _ouverts: new Set(),
  _tout: false,
  variations: [],
  varParId: new Map(),
  cartes: null,
  fonctions: null,
  fonctionsImages: null,

  async load() {
    try {
      this.index = await Store.readJSON("formules/index.json");
      this.index.forEach(f => this.byId.set(f.id, f));
    } catch (e) {
      document.getElementById("formule-list").innerHTML =
        `<li class="muted">Base pas encore prête (${e.message}). L'extraction tourne peut-être encore en tâche de fond — recharge la page dans un instant.</li>`;
      return;
    }
    try {
      this.variations = (await Store.readJSON("formules/variations/variations.json")).variations;
      this.varParId = new Map(this.variations.map(v => [v.id, v]));
    } catch (e) { /* pas de variations : la liste reste celle des formules */ }
    try { this.fonctions = new Map((await Store.readJSON("reference/pharmacopee_fonctions/fonctions.json")).substances.map(x => [x.id, x])); } catch (e) { /* pas de pharmacopée : seules les fonctions des cartes s'affichent */ }
    try { this.fonctionsImages = (await Store.readJSON("formules/cartes_mentales/fonctions_images.json")).formules; } catch (e) { /* pas de transcription des images */ }
    try { this.cartes = await Store.readJSON("formules/cartes_mentales/cartes.json"); } catch (e) { /* pas de cartes : les fiches restent celles du cours */ }
    this.renderCategories();
    this.renderList(this.index);
    Animaux.ensureLoaded().then(() => { if (Animaux.data) this.applyFilters(); });
  },

  categories() {
    const map = new Map();
    this.index.forEach(f => map.set(f.categorie_id, f.categorie_nom));
    return [...map.entries()];
  },

  renderCategories() {
    const el = document.getElementById("formule-categories");
    el.innerHTML = "";
    const all = document.createElement("button");
    all.className = "cat-chip active";
    all.textContent = "Toutes (" + this.index.reduce((n, f) => n + 1 + this.nbVariations(f.id), 0) + ")";
    all.addEventListener("click", () => { this.activeCategory = null; this.applyFilters(); this.highlightCategory(all); });
    el.appendChild(all);
    this.categories().forEach(([id, nom]) => {
      const chip = document.createElement("button");
      chip.className = "cat-chip";
      const n = this.nbDansCategorie(id);
      chip.textContent = this.court(nom) + " (" + n + ")";
      chip.title = nom;
      chip.addEventListener("click", () => { this.activeCategory = id; this.applyFilters(); this.highlightCategory(chip); });
      el.appendChild(chip);
    });
  },

  // « Prescriptions qui tonifient le yīn » -> « Tonifient le yīn »
  court(nom) {
    const t = String(nom || "").replace(/^(?:pr[eé]scriptions|formules)\s+(?:qui\s+)?(?:les\s+)?/i, "");
    return t.charAt(0).toUpperCase() + t.slice(1);
  },

  highlightCategory(chip) {
    document.querySelectorAll("#formule-categories .cat-chip").forEach(c => c.classList.remove("active"));
    chip.classList.add("active");
  },

  applyFilters() {
    const q = document.getElementById("formule-search").value;
    this.renderList(this.search(q));
  },

  search(query) {
    let pool = this.index;
    if (this.activeCategory) pool = pool.filter(f => f.categorie_id === this.activeCategory);
    const q = dsNorm((query || "").trim());
    if (!q) return pool;
    // une variation qui correspond fait apparaître sa formule parente
    const parents = new Set(this.variations.filter(v => dsNorm([v.nom, ...v.alias, v.texte].join(" ")).includes(q)).map(v => v.parent));
    return pool.filter(f => parents.has(f.id) || dsNorm([f.pinyin, f.nom_fr, f.indications_syndrome, f.categorie_nom].join(" ")).includes(q));
  },

  renderList(list) {
    const ul = document.getElementById("formule-list");
    const q = document.getElementById("formule-search").value.trim();
    const m = new Map();
    list.forEach(f => {
      if (!m.has(f.categorie_id)) m.set(f.categorie_id, { nom: f.categorie_nom, items: [] });
      const g = m.get(f.categorie_id);
      g.items.push(f);
      // variations de la formule, listées juste dessous comme sous-formules
      this.variations.filter(v => v.parent === f.id).forEach(v => g.items.push({ ...v, estVariation: true, categorie_id: f.categorie_id, parentPinyin: f.pinyin }));
    });
    const groupes = [...m.entries()].map(([id, g]) => ({ id, nom: g.nom, total: g.items.length, items: g.items }));
    barreGroupes(ul, ouvrir => { this._tout = ouvrir; if (!ouvrir) this._ouverts.clear(); this.applyFilters(); });
    listeGroupee(ul, groupes, {
      tout: !!q || !!this.activeCategory || groupes.length < 2 || this._tout, ouverts: this._ouverts,
      item: (li, f) => {
        if (f.estVariation) {
          li.classList.add("fl-sous");
          li.innerHTML = `<span class="fl-pinyin">${dsMarque(f.nom, q)}</span><span class="fl-syndrome">${dsMarque(sansChinois(this.indicationVariation(f)), q)}</span>`;
          li.addEventListener("click", () => this.showVariation(f, li));
          return;
        }
        li.innerHTML = `<span class="fl-pinyin">${dsMarque(f.pinyin || f.id, q)}</span>` +
          (f.nom_fr ? `<span class="fl-nomfr">${dsMarque(f.nom_fr, q)}</span>` : "") +
          `<span class="fl-syndrome">${dsMarque(sansChinois(f.indications_syndrome), q)}</span>`;
        li.addEventListener("click", () => this.showDetail(f, li));
      }
    });
    const nVar = list.reduce((n, f) => n + this.nbVariations(f.id), 0);
    document.getElementById("formule-count").textContent = (list.length + nVar) + " formule(s)" + (nVar ? " dont " + nVar + " variation(s)" : "");
  },

  // indication d'une variation, pour la liste : phrase du cours, sinon syndrome de ta carte mentale (avant les deux-points), sinon carte de la famille, sinon celui de la formule d'origine
  indicationVariation(v) {
    if (v.indication) return v.indication;
    const c = this.cartes || {};
    const cv = c.variations && c.variations[v.id];
    if (cv && cv.sections && cv.sections.syndromes) {
      const t = cv.sections.syndromes.replace(/^(?:[A-Za-z]{1,5},)+[A-Za-z]{1,5}\s+/, "").replace(/\s+/g, " ").split(/\s*:\s+/)[0].trim();
      if (t) return t;
    }
    const sf = c.syndromes_famille && c.syndromes_famille.variations && c.syndromes_famille.variations[v.id];
    if (sf && sf.texte) return sf.texte;
    const p = (this.index || []).find(x => x.id === v.parent);
    return (p && p.indications_syndrome) || "";
  },

  // nombre de variations (sous-formules) rattachées à une formule
  nbVariations(id) { return this.variations.filter(v => v.parent === id).length; },

  // formules d'une famille, sous-formules comprises
  nbDansCategorie(id) {
    const fs = this.index.filter(f => f.categorie_id === id);
    return fs.length + fs.reduce((n, f) => n + this.nbVariations(f.id), 0);
  },

  // après l'enregistrement d'une formule : met à jour l'index et les listes (appelé aussi depuis les onglets de travail)
  async apresSauvegarde(entry, parsed) {
    const i = this.index.findIndex(e => e.id === entry.id);
    const summary = {
      id: parsed.id || entry.id, pinyin: parsed.pinyin, nom_fr: parsed.nom_fr,
      categorie_id: parsed.categorie_id || entry.categorie_id, categorie_nom: parsed.categorie_nom || entry.categorie_nom,
      indications_syndrome: parsed.indications_syndrome, chemin: entry.chemin
    };
    if (i >= 0) Object.assign(this.index[i], summary); else this.index.push(summary);
    await Store.writeJSON("formules/index.json", this.index);
    this.renderCategories();
    this.applyFilters();
  },

  async showDetail(entry, liEl) {
    document.querySelectorAll("#formule-list li").forEach(li => li.classList.remove("selected"));
    if (liEl) liEl.classList.add("selected");
    const detail = document.getElementById("formule-detail");
    detail.innerHTML = "<p class='muted'>Chargement...</p>";
    try {
      const f = await Store.readJSON("formules/" + entry.chemin);
      await SubstanceNature.ensureLoaded();
      await Sinolux.ensureLoaded();
      await Animaux.ensureLoaded();
      detail.innerHTML = this.renderFormule(f);
      Store.hydrateImages(detail);
      ProchesFormules.remplir(detail, f);
      ModifArbre.remplir(detail, f);
      detail.prepend(Comparateur.bouton("", () => Comparateur.ajouterFormule(entry.id)));
      if (typeof Reseau !== "undefined") detail.prepend(Reseau.bouton(() => Reseau.ajouterFormule(entry.id)));
      addEditControls(detail, "formules/" + entry.chemin, f, {
        onSaved: async (parsed) => { await this.apresSauvegarde(entry, parsed); await this.showDetail(entry, liEl); }
      });
    } catch (e) {
      detail.innerHTML = `<p class="muted">Impossible de charger la fiche (${e.message}).</p>`;
    }
  },

  // Affiche l'image "Analyse de la formule" extraite telle quelle de la documentation de cours (schéma
  // des substances groupées par fonction, avec leurs doses/actions et les flèches d'interaction) —
  // un vrai screenshot de la page, pas une reconstruction : plus fidèle et plus rapide à lire.
  renderSchemaImage(relPathFromFormule, categorieId) {
    if (!relPathFromFormule) return "";
    const rel = "formules/" + categorieId + "/" + relPathFromFormule;
    const vide = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
    const src = Store.mode === "github" ? vide : "data/" + rel;       // en mode GitHub, remplie ensuite par Store.hydrateImages
    return `<section><h3>Analyse de la formule</h3>
      <a href="${escapeHtml(src)}" target="_blank" rel="noopener" class="schema-image-link" data-gh-rel="${Store.mode === "github" ? escapeHtml(rel) : ""}">
        <img src="${escapeHtml(src)}" alt="Analyse de la formule : rôles et interactions des substances" class="schema-image">
      </a>
      <p class="muted" data-aide>Clique sur l'image pour l'agrandir dans un nouvel onglet.</p>
    </section>`;
  },

  // ---- variations (sous-formules)
  // composition d'une variation = composition de la formule d'origine, moins les retraits, plus les ajouts du cours
  compositionVariation(v, fichesParent) {
    const base = v.base !== v.parent && this.varParId.get(v.base) ? this.compositionVariation(this.varParId.get(v.base), fichesParent).filter(l => l.statut !== "retire").map(l => ({ c: l.c, statut: "garde" })) : (fichesParent.composition || []).map(c => ({ c, statut: "garde" }));
    const k = t => SubstanceNature.cle(String(t || "").replace(/\(.*?\)/g, ""));
    (v.retraits || []).forEach(r => {
      const cr = k(r), l = base.find(x => ProchesFormules.clesSubstance(x.c).includes(cr) || k(x.c.substance_pinyin) === cr);
      if (l) l.statut = "retire";
    });
    (v.ajouts || []).forEach(a => {
      const m = String(a).match(/^(.*?)\s+(\d.*)$/);
      base.push({ c: { substance_pinyin: (m ? m[1] : a).replace(/^\w/, ch => ch.toUpperCase()), dose: m ? m[2] : "" }, statut: "ajoute" });
    });
    return base;
  },

  async showVariation(v, liEl) {
    document.querySelectorAll("#formule-list li").forEach(li => li.classList.remove("selected"));
    if (liEl) liEl.classList.add("selected");
    const detail = document.getElementById("formule-detail");
    detail.innerHTML = "<p class='muted'>Chargement...</p>";
    try {
      const parent = this.byId.get(v.parent);
      const fp = await Store.readJSON("formules/" + parent.chemin);
      await SubstanceNature.ensureLoaded(); await Sinolux.ensureLoaded(); await Animaux.ensureLoaded();
      detail.innerHTML = this.renderVariation(v, parent, fp);
      detail.querySelectorAll("[data-parent]").forEach(b => b.addEventListener("click", () => this.showDetail(parent)));
    } catch (e) { detail.innerHTML = `<p class="muted">Impossible d'afficher cette variation (${escapeHtml(e.message)}).</p>`; }
  },

  renderVariation(v, parent, fp) {
    const lignes = ((v.non_detaillee && !v.ajouts.length && !v.retraits.length) || v.composition_deduite === false) ? [] : this.compositionVariation(v, fp);
    const base = v.base !== v.parent && this.varParId.get(v.base) ? this.varParId.get(v.base) : null;
    const chips = [...v.ajouts.map(a => `<span class="pf-chip pf-moi">+ ${SubstanceNature.nomTexte(a)}</span>`), ...v.retraits.map(a => `<span class="pf-chip pf-autre">− ${SubstanceNature.nomTexte(a)}</span>`)].join(" ");
    const tableau = lignes.length ? `<table><thead><tr><th>Substance</th><th>Dose</th><th>Nature</th><th>Fonction</th><th>Écart</th></tr></thead><tbody>${lignes.map(l => `<tr class="${l.statut === "retire" ? "prop-sorti" : ""}"><td>${Animaux.marque(l.c.substance_pinyin)}${SubstanceNature.nom(l.c, escapeHtml(String(l.c.substance_pinyin || "").replace(/\(.*?\)/g, "").trim()))}</td><td>${escapeHtml(l.c.dose || "")}</td><td>${SubstanceNature.pastille(l.c)}</td><td>${CarteMentale.celluleFonction(v.parent, l.c)}</td><td>${l.statut === "ajoute" ? "ajoutée" : l.statut === "retire" ? "retirée" : ""}</td></tr>`).join("")}</tbody></table>` : "";
    const carteVar = CarteMentale.carte(v.id, true);
    const an = Animaux.depuisLignes(lignes.length ? lignes.filter(l => l.statut !== "retire").map(l => l.c) : (v.non_detaillee && !v.ajouts.length ? [] : fp.composition), v.ajouts, fp.mode_de_preparation_posologie, v.nom);
    return `<h2>${escapeHtml(v.nom)} ${v.hanzi ? `<span class="hanzi">${escapeHtml(v.hanzi)}</span>` : ""}</h2>
      <p class="muted">${v.type === "variation" ? "Variation" : escapeHtml(v.type)} de <button type="button" class="edit-toggle-btn" data-parent="1">${escapeHtml(parent.pinyin)}</button>${base ? ` (à partir de ${escapeHtml(base.nom)})` : ""}${v.alias.length ? ` · aussi appelée ${v.alias.map(escapeHtml).join(", ")}` : ""}</p>
      ${v.non_detaillee && !carteVar ? `<p class="sx-alerte">Variation seulement citée par le cours : sa composition n'y est pas détaillée.</p>` : ""}
      ${v.non_detaillee && carteVar ? `<p class="muted">Le cours ne détaille pas cette variation ; sa composition vient de ta carte mentale.</p>` : ""}
      ${v.note ? `<p class="muted">${escapeHtml(v.note)}</p>` : ""}
      ${Sinolux.entete(v.sinolux)}
      ${typeof Circuits !== "undefined" ? Circuits.blocFormule(v.id) : ""}
      ${Sinolux.blocCodes(v.sinolux, v.nom, v.sinolux_proches)}
      ${Animaux.bloc(an)}
      ${chips ? `<section><h3>Ce qui change par rapport à ${escapeHtml(base ? base.nom : parent.pinyin)}</h3><div>${chips}</div>${v.doses_citees ? `<p class="muted">Doses citées : ${escapeHtml(v.doses_citees)}</p>` : ""}</section>` : (v.doses_citees ? `<section><h3>Doses citées</h3><p>${escapeHtml(v.doses_citees)}</p></section>` : "")}
      ${carteVar ? `<section><h3>Composition (ta carte mentale)</h3>${CarteMentale.tableauIngredients(carteVar)}</section>` : ""}
      ${CarteMentale.bloc(v.id, true)}
      ${tableau && !carteVar ? `<section><h3>Composition déduite</h3>${tableau}<p class="muted">Déduite : formule d'origine − retraits + ajouts énoncés par le cours. Les doses des plantes conservées sont celles de la formule d'origine ; les ajouts n'ont une dose que si le cours l'écrit.</p>${v.doses_citees ? `<p class="sx-alerte">Le cours donne d'autres doses pour cette variation : voir « Doses citées » ci-dessus.</p>` : ""}</section>` : ""}
      <section><h3>Selon le cours</h3><div class="tcm-text">${formatFormuleField(v.texte)}</div></section>
      <p class="muted">Source : fiche de ${escapeHtml(parent.pinyin)} (${v.champ === "modifications_courantes" ? "modifications courantes" : "comparaison avec formules proches"}). La fiche du cours fait foi.</p>`;
  },

  renderFormule(f) {
    const comp = (f.composition || []).map(c =>
      `<tr${Animaux.trouver(c.substance_pinyin) ? ' class="an-ligne"' : ""}><td>${Animaux.marque(c.substance_pinyin)}${SubstanceNature.nom(c, escapeHtml(c.substance_pinyin || ""))}</td><td>${CarteMentale.celluleFonction(f.id, c)}</td><td>${escapeHtml(c.dose || "")}</td><td>${escapeHtml(c.role_hierarchique || "")}</td><td>${SubstanceNature.pastille(c)}</td><td>${SubstanceNature.celluleDose(c)}</td><td>${Sinolux.cellule(c)}</td></tr>`
    ).join("");
    const verif = (f.a_verifier && f.a_verifier.length)
      ? `<section><h3>À vérifier contre la source</h3>${f.a_verifier.map(v => `<span class="tag-verifier">⚠ ${escapeHtml(v)}</span>`).join("")}</section>`
      : "";
    const section = (title, content, extra) => content || extra ? `<section><h3>${title}</h3>${content ? `<div class="tcm-text">${formatFormuleField(content)}</div>` : ""}${extra || ""}</section>` : "";
    return `
      <h2>${escapeHtml(f.pinyin || f.id)} <span class="hanzi">${escapeHtml(f.hanzi || "")}</span></h2>
      <p class="muted">${escapeHtml(f.categorie_nom || "")}${f.sous_type ? " · " + escapeHtml(f.sous_type) : ""}</p>
      ${f.nom_fr ? `<p><em>${escapeHtml(f.nom_fr)}</em></p>` : ""}
      ${CarteMentale.natSav(f)}
      ${typeof Circuits !== "undefined" ? Circuits.blocFormule(f.id) : ""}
      ${(i => Sinolux.entete(i && i.codes, i && i.statut === "plusieurs_codes"))(Sinolux.infoFormule(f.id))}
      ${Sinolux.blocFormule(f.id)}
      ${Animaux.bloc(Animaux.depuisFiche(f))}
      ${comp ? `<section><h3>Composition</h3><div class="comp-defile"><table><thead><tr><th>Substance</th><th>Fonction dans la formule</th><th>Dose</th><th>Rôle</th><th>Nature</th><th>Dose de référence</th><th>Code SINOLUX</th></tr></thead><tbody>${comp}</tbody></table></div><p class="muted poso-legende">⚠ à côté d'un code = l'équivalence avec le catalogue SINOLUX n'est pas stricte (survole le signe). Dose de référence : jeu Connections MTC. ▲ ▼ ≈ = la dose de la fiche sort (ou déborde) de cette fourchette : pas forcément une erreur (dose classique, pilules, valeur propre à la formule). * = précisions dans l'info-bulle.</p></section>` : ""}
      ${this.renderSchemaImage(f.schema_image, f.categorie_id)}
      ${section("Préparation / posologie", f.mode_de_preparation_posologie, CarteMentale.plus(f.id, ["preparation"]))}
      ${section("Actions thérapeutiques", f.actions_therapeutiques, CarteMentale.plus(f.id, ["action"]))}
      ${section("Description", f.description, CarteMentale.plus(f.id, ["description"]))}
      ${section("Indications / syndrome", f.indications_syndrome, CarteMentale.plus(f.id, ["syndromes"]))}
      ${section("Tableau clinique", f.tableau_clinique, CarteMentale.plus(f.id, ["indications"]))}
      ${f.contre_indications_precautions || CarteMentale.plus(f.id, ["contre_indications"]) ? `<section><h3>Contre-indications / précautions</h3>${f.contre_indications_precautions ? `<div class="tdah-contre-ind">${formatFormuleField(f.contre_indications_precautions)}</div>` : ""}${CarteMentale.plus(f.id, ["contre_indications"])}</section>` : ""}
      ${section("Variation", f.variation, CarteMentale.plus(f.id, ["variation"]))}
      ${f.modifications_courantes || (Formules.cartes && CarteMentale.modifications(f.id).length) ? `<section class="modifs"><h3>Modifications courantes</h3><div class="modifs-corps"><div class="tcm-text modifs-texte">${f.modifications_courantes ? formatFormuleField(f.modifications_courantes) : '<p class="muted">Le cours ne donne pas de modifications pour cette formule : celles de ta carte mentale sont dans l\'arbre.</p>'}</div></div></section>` : ""}
      ${f.comparaison_formules_proches ? `<section class="proches"><h3>Comparaison avec formules proches</h3><div class="proches-corps"><div class="tcm-text">${formatFormuleField(f.comparaison_formules_proches)}</div></div></section>` : ""}
      ${f.remarques ? section("Remarques", f.remarques) : ""}
      ${verif}
      <p class="muted">Source : ${escapeHtml(f.source && f.source.fichier || "?")}</p>
    `;
  }
};

document.getElementById("formule-search").addEventListener("input", () => Formules.applyFilters());
Formules.load().then(() => Ajout.populateCategories());

/* ============ SINOLUX : codes de commande, formats et budget ============
   Données : reference/sinolux/{correspondances,formules,tarifs,posologie_age_poids}.json (extraites des documents du fournisseur,
   voir reference/sinolux/generer.py et rapport_ecarts.txt). Tout cas d'équivalence qui n'est pas strict est signalé. */
/* ============ Substances d'origine animale + substitutions indiquées par les cours ============
   Données : reference/substances_animales/animales.json (voir generer.py). Les substitutions sont des passages de cours copiés tels quels ;
   sans passage, l'interface écrit qu'aucune substitution n'est indiquée. */
const Animaux = {
  data: null, parCle: new Map(), _p: null,
  async ensureLoaded() {
    if (!this._p) this._p = Store.readJSON("reference/substances_animales/animales.json").then(d => { this.data = d; d.substances.forEach(a => a.cles.forEach(c => this.parCle.set(c, a))); }).catch(() => { /* pas de liste */ });
    await this._p;
  },
  cleNom(t) { return SubstanceNature.cle(String(t || "").replace(/\(.*?\)/g, "").replace(/\s+\d.*$/, "")); },
  trouver(nom) { return this.data ? this.parCle.get(this.cleNom(nom)) || null : null; },
  composee(nom) { if (!this.data) return null; const k = this.cleNom(nom); return (this.data.formules_composees || []).find(x => x.cles.includes(k)) || null; },
  // petite tortue (couleur du texte), placée à gauche de la ligne d'une substance animale pour attirer l'attention
  icone(titre) {
    return `<svg class="an-tortue" viewBox="0 0 24 24" role="img" aria-label="Substance animale"><title>${escapeHtml(titre || "Substance animale")}</title>` +
      `<path fill="currentColor" d="M3 16.5C3 11.3 7 8 11.5 8S20 11.3 20 16.5z"/><path fill="currentColor" d="M19.5 12.2c2.6-.9 4.3.6 4.3 2.2 0 1.4-1 2.1-2.3 2.1H19z"/>` +
      `<rect fill="currentColor" x="5" y="16" width="3.2" height="4" rx="1.2"/><rect fill="currentColor" x="14.2" y="16" width="3.2" height="4" rx="1.2"/><path fill="currentColor" d="M3.2 15.2.6 16.2l2.6 1z"/>` +
      `<path stroke="var(--bg)" stroke-width="1.1" fill="none" d="M11.5 8.4v8M6.3 11.3l5.2 2.4 5.2-2.4"/></svg>`;
  },
  marque(nom) {
    const a = this.trouver(nom), c = a ? null : this.composee(nom);
    if (!a && !c) return "";
    return this.icone((a ? a.origine + (a.substitutions_cours.length ? " — substitution selon le cours : voir le cadre « Substances animales »" : " — aucune substitution indiquée dans les cours") : c.remarque));
  },
  // éléments animaux d'une liste de lignes de composition (+ ajouts écrits en texte, + nom de la formule si c'est une formule composée) ;
  // le miel cité dans la préparation et les plantes préparées au miel sont ajoutés à part
  depuisLignes(composition, ajouts, prepa, nomFormule) {
    const vus = new Set(), out = [];
    const ajouter = (nom, a, c, dose) => { const k = a ? a.id : c.cles[0]; if (vus.has(k)) return; vus.add(k); out.push({ nom: String(nom).replace(/\(.*?\)/g, "").trim(), a, c, dose }); };
    (composition || []).forEach(l => { const a = this.trouver(l.substance_pinyin); if (a) ajouter(l.substance_pinyin, a, null, l.dose); });
    (ajouts || []).forEach(x => { const nom = String(x).split(/\s+ou\s+/)[0], a = this.trouver(nom), c = a ? null : this.composee(nom); if (a || c) ajouter(nom, a, c, ""); });
    if (nomFormule) { const c = this.composee(nomFormule); if (c) ajouter(nomFormule, null, c, ""); }
    let miel = null;
    if (prepa && !vus.has("TE4")) { const m = String(prepa).match(/[^.;]*(?:(?<![a-zà-ÿ])miel(?![a-zà-ÿ])|fēng mì)[^.;]*/i); if (m) miel = m[0].trim().slice(0, 240); }
    // zhì gān cǎo, huáng qí (mì zhì) : préparations au miel (convention d'usage)
    const prepMiel = (composition || []).filter(l => /m[ìi] zh[ìi]/i.test(l.substance_pinyin) || /^zh[ìi] g[āa]n c[ǎa]o/i.test(l.substance_pinyin)).map(l => String(l.substance_pinyin).trim());
    return { lignes: out, miel, prepMiel };
  },
  depuisFiche(f) { return this.depuisLignes(f.composition, [], f.mode_de_preparation_posologie); },
  substitution(a) {
    if (!a || !a.substitutions_cours.length) return null;
    return a.substitutions_cours.map(u => ({ t: u.texte.replace(/^\w+ \([^)]*\) — /, "").replace(/^Substitution : /, ""), s: u.source || "" }));
  },
  bloc(an) {
    if (!an || (!an.lignes.length && !an.miel && !(an.prepMiel && an.prepMiel.length))) return "";
    const li = an.lignes.map(x => {
      const sub = x.a ? this.substitution(x.a) : null;
      return `<li class="an-li">${this.icone(x.a ? x.a.origine : x.c.remarque)}<div><strong>${escapeHtml(x.nom)}</strong> <span class="muted">${escapeHtml(x.a ? x.a.origine : x.c.remarque)}</span>` +
        (x.c ? "" : sub ? `<div class="an-sub">Substitutions indiquées dans tes cours et tes cartes :<ul class="an-subs">${sub.map(u => `<li>${escapeHtml(u.t)}${u.s ? ` <span class="muted">(${escapeHtml(u.s)})</span>` : ""}</li>`).join("")}</ul></div>` : `<div class="an-sub an-aucune">Aucune substitution indiquée dans les cours.</div>`) +
        (x.a && x.a.remarque ? `<div class="an-sub an-note">À noter : ${escapeHtml(x.a.remarque)}</div>` : "") + `</div></li>`;
    }).join("");
    const miel = an.miel ? `<li class="an-li">${this.icone("Miel (produit de la ruche)")}<div><strong>Miel</strong> <span class="muted">(produit de la ruche) cité dans la préparation du cours : « ${escapeHtml(an.miel)} »</span><div class="an-sub an-aucune">Aucune substitution indiquée dans les cours.</div></div></li>` : "";
    const prep = an.prepMiel && an.prepMiel.length ? `<li class="an-li an-li-sans"><strong>Préparé au miel</strong> <span class="muted">(« zhì » / « mì zhì » : grillé au miel, convention d'usage) : ${an.prepMiel.map(escapeHtml).join(", ")}</span><div class="an-sub an-aucune">Aucune substitution indiquée dans les cours.</div></li>` : "";
    return `<section class="animaux"><h3>${an.lignes.length ? "Substances animales" : "Produits de la ruche (miel)"}</h3><ul>${li}${miel}${prep}</ul></section>`;
  }
};

const Sinolux = {
  corr: null, formules: null, tarifs: null, poso: null, _p: null,
  LIBELLE_CAT: { incontournable: "formule « toute prête » (incontournable)", femmes: "soins des femmes (sur mesure)", peau: "soins de la peau (sur mesure, usage externe)" },

  async ensureLoaded() {
    if (!this._p) {
      this._p = Promise.all([
        Store.readJSON("reference/sinolux/correspondances.json"), Store.readJSON("reference/sinolux/formules.json"),
        Store.readJSON("reference/sinolux/tarifs.json"), Store.readJSON("reference/sinolux/posologie_age_poids.json")
      ]).then(([c, f, t, p]) => { this.corr = c; this.formules = new Map(f.formules.map(x => [x.code, x])); this.tarifs = t; this.poso = p; })
        .catch(() => { /* données absentes : les fiches s'affichent sans codes */ });
    }
    await this._p;
  },
  pret() { return !!this.corr; },

  // ---- formule : un ou plusieurs codes, formats disponibles, avertissements
  infoFormule(id) {
    const c = this.corr && this.corr.formules[id];
    if (!c) return null;
    const codes = (c.codes || []).map(x => ({ ...x, ...(this.formules.get(x.code) || {}) }));
    return { ...c, codes };
  },
  formatsTexte(x) { return [x.cp_caps && "CP / gélules", x.wan && "WAN (pilules)", x.pian && "PIAN (comprimés)", x.onguent && "onguent"].filter(Boolean); },
  // ligne d'en-tête de la fiche : le ou les codes de commande (à retenir par cœur), ou l'absence de code
  entete(codes, plusieurs) {
    if (!this.pret()) return "";
    if (!codes || !codes.length) return `<p class="sx-entete"><span class="cm-etiq">Code SINOLUX</span> <span class="muted">aucun code de ce nom : composition sur mesure</span></p>`;
    return `<p class="sx-entete"><span class="cm-etiq">Code SINOLUX</span> ${codes.map(x => `<span class="sx-code" title="${escapeHtml(x.nom || "")}">${escapeHtml(x.code)}</span>`).join(" ")}${plusieurs ? ` <span class="muted">(plusieurs codes pour ce nom : voir « Commande SINOLUX »)</span>` : ""}</p>`;
  },
  blocFormule(id) {
    const i = this.infoFormule(id);
    if (!i) return "";
    let h = `<section class="sinolux"><h3>Commande SINOLUX</h3>`;
    if (i.codes.length) {
      h += i.codes.map(x => `<div class="sx-ligne"><span class="sx-code" title="Code à indiquer sur le bon de commande">${escapeHtml(x.code)}</span> ` +
        `<span>${escapeHtml(x.nom || i.pinyin)}</span> <span class="muted">· ${escapeHtml(this.LIBELLE_CAT[x.categorie] || x.categorie)} · ${this.formatsTexte(x).map(escapeHtml).join(", ") || "format non précisé"}</span>` +
        `${x.incoherence_catalogue ? `<div class="sx-alerte">Le catalogue se contredit : ${escapeHtml(x.incoherence_catalogue)}</div>` : ""}</div>`).join("");
      if (i.statut === "plusieurs_codes") h += `<p class="sx-alerte">Plusieurs codes portent ce nom (catégories différentes) : choisis selon l'usage voulu.</p>`;
      if (i.avertissement) h += `<p class="sx-alerte">${escapeHtml(i.avertissement)}</p>`;
    } else {
      h += `<p class="muted">Aucun code de même nom dans le catalogue SINOLUX : ${escapeHtml(i.note || "")}</p>`;
      if ((i.proches_a_confirmer || []).length) h += `<p>Voisins à confirmer : ${i.proches_a_confirmer.map(x => `<span class="sx-code">${escapeHtml(x.code)}</span> ${escapeHtml(x.nom)}`).join(" · ")}</p>`;
      h += `<p class="muted">Une composition sur mesure reste possible (tarif « composition de votre choix »).</p>`;
    }
    return h + `</section>`;
  },

  // codes déjà connus (par exemple ceux d'une variation) -> même bloc que pour une formule
  blocCodes(codes, nom, proches) {
    let h = `<section class="sinolux"><h3>Commande SINOLUX</h3>`;
    if (codes && codes.length) {
      h += codes.map(x => `<div class="sx-ligne"><span class="sx-code">${escapeHtml(x.code)}</span> <span class="muted">${escapeHtml(this.LIBELLE_CAT[x.categorie] || x.categorie)} · ${this.formatsTexte(x).map(escapeHtml).join(", ") || "format non précisé"}${x.via && x.via !== "nom exact" ? " · code trouvé par l'" + escapeHtml(x.via) : ""}</span></div>`).join("");
      if (codes.some(x => x.via && x.via !== "nom exact")) h += `<p class="sx-alerte">Code trouvé sous un autre nom de la même formule : à valider avec le fournisseur.</p>`;
    } else {
      h += `<p class="muted">Aucun code SINOLUX de même nom que « ${escapeHtml(nom)} » : composition sur mesure à commander (formule de départ + ajouts).</p>`;
      if (proches && proches.length) h += `<p>Voisin(s) à confirmer : ${proches.map(x => `<span class="sx-code">${escapeHtml(x.code)}</span> ${escapeHtml(x.nom)}`).join(" · ")} <span class="muted">(même nom avec un autre suffixe : à vérifier, ce n'est pas toujours la même formule)</span></p>`;
    }
    return h + `</section>`;
  },

  // ---- substance : code(s) et statut de l'équivalence
  infoSubstance(c) {
    const r = SubstanceNature.trouver(c);
    return r && this.corr ? this.corr.substances[r.s.id] || null : null;
  },
  cellule(c) {
    const i = this.infoSubstance(c);
    if (!this.pret()) return "";
    if (!i) return '<span class="muted">—</span>';
    const alerte = i.statut === "exact" ? "" : i.statut;
    const note = [i.note, (i.variantes_preparees || []).length ? "Variante préparée : " + i.variantes_preparees.map(v => v.code + (v.qualificatifs && v.qualificatifs.length ? " (" + v.qualificatifs.join(", ") + ")" : "")).join(", ") + "." : ""].filter(Boolean).join(" ");
    const codes = i.codes.length ? i.codes.slice(0, 3).map(x => `<span class="sx-code">${escapeHtml(x)}</span>`).join(" ") + (i.codes.length > 3 ? " …" : "") : '<span class="muted">absent</span>';
    const signe = alerte ? ` <span class="sx-signe" title="${escapeHtml(`${{ equivalent: "Équivalent sous un autre nom", ambigu: "Plusieurs possibilités", plusieurs_formes: "Plusieurs formes au catalogue", exact_avec_qualificatif: "Forme précisée par le catalogue", variante_seulement: "Seule une variante préparée existe", absent: "Absent du catalogue" }[alerte] || alerte} — ${note}`)}">⚠</span>` : "";
    return codes + signe;
  },

  // ---- budget : coût d'un traitement selon le format
  ligneDose(poids) {
    const lignes = this.poso.lignes.map(l => { const m = l.poids.match(/(\d+)\D+(\d+)/); return { min: +m[1], max: +m[2], v: l.valeurs.map(x => parseInt(String(x).replace("*", ""), 10)) }; });
    return lignes.find(l => poids >= l.min && poids < l.max + 1) || (poids < lignes[0].min ? lignes[0] : lignes[lignes.length - 1]);
  },
  // prix patient = prix thérapeute + 15 %, arrondi au centime (comme dans les tarifs SINOLUX)
  patient(p) { return Math.round(p * 115 + 1e-6) / 100; },
  // meilleure combinaison de boîtes de comprimés pour couvrir n comprimés
  pian(n) {
    const tailles = [[28, "PIAN_28"], [100, "PIAN_100"], [200, "PIAN_200"]].map(([t, id]) => ({ t, f: this.tarifs.formats.find(x => x.id === id) }));
    let meilleur = null;
    for (let a = 0; a <= Math.ceil(n / 28) + 1; a++) for (let b = 0; b <= Math.ceil(n / 100) + 1; b++) for (let c = 0; c <= Math.ceil(n / 200) + 1; c++) {
      if (a * 28 + b * 100 + c * 200 < n) continue;
      const p = a * tailles[0].f.prix_therapeute + b * tailles[1].f.prix_therapeute + c * tailles[2].f.prix_therapeute;
      if (!meilleur || p < meilleur.p - 1e-9) meilleur = { a, b, c, p };
    }
    const pat = meilleur.a * tailles[0].f.prix_patient + meilleur.b * tailles[1].f.prix_patient + meilleur.c * tailles[2].f.prix_patient;
    const txt = [meilleur.a && `${meilleur.a} × 28`, meilleur.b && `${meilleur.b} × 100`, meilleur.c && `${meilleur.c} × 200`].filter(Boolean).join(" + ");
    return { txt, p: meilleur.p, pat };
  },
  // formats possibles pour une formule (surMesure : composition modifiée ou formule sans code « toute prête »)
  calcul(id, poids, jours, surMesure, codesImposes) {
    const t = this.tarifs, f = id => t.formats.find(x => x.id === id), d = this.ligneDose(poids).v, info = codesImposes ? { codes: codesImposes } : this.infoFormule(id);
    const code = info && info.codes.find(x => x.categorie === "incontournable") || (info && info.codes[0]) || null;
    const pret = !!code && !surMesure;
    const prix = (fm, n) => ({ p: n * fm.prix_therapeute, pat: this.patient(n * fm.prix_therapeute) });
    const L = [];
    const grammes = (fm, g, lib, dose) => { const n = Math.ceil(g * jours / 100); L.push({ format: fm.format, lib, dose, qte: `${n} × 100 g (${n * 100} g)`, ...prix(fm, n), couvre: Math.floor(n * 100 / g) }); };
    grammes(f("DH_100g"), d[0], "Herbes séchées (DH)", `${d[0]} g`);
    if (d[0] === 30) { const fm = f("DH_sachet"); L.push({ format: "DH", lib: "Herbes séchées, sachets journaliers", dose: "1 sachet (30 g)", qte: `${jours} sachets`, ...prix(fm, jours), couvre: jours }); }
    grammes(f("RP_100g"), d[1], "Poudre fine non concentrée (RP)", `${d[1]} g`);
    grammes(f(pret ? "CP_standard_100g" : "CP_surmesure_100g"), d[2], pret ? "Poudre concentrée (CP), formule standard" : "Poudre concentrée (CP), sur mesure", `${d[2]} g`);
    if (pret ? code.cp_caps : true) {
      [["CAPS_250", 3, "Gélules 250 mg", 100], ["CAPS_500", 4, "Gélules 500 mg", 100], ["CAPS_840", 5, "Gélules 840 mg", 120]].forEach(([fid, k, lib, boite]) => {
        const fm = f(fid), n = Math.ceil(d[k] * jours / boite);
        L.push({ format: "CAPS", lib, dose: `${d[k]} gélules`, qte: `${n} boîte(s) de ${boite}`, ...prix(fm, n), couvre: Math.floor(n * boite / d[k]) });
      });
    }
    if (pret && code.wan) { const fm = f("WAN_200"), n = Math.ceil(d[6] * jours / 200); L.push({ format: "WAN", lib: "Pilules (WAN)", dose: `${d[6]} pilules`, qte: `${n} boîte(s) de 200`, ...prix(fm, n), couvre: Math.floor(n * 200 / d[6]) }); }
    if (pret && code.pian) { const r = this.pian(d[7] * jours); L.push({ format: "PIAN", lib: "Comprimés (PIAN)", dose: `${d[7]} comprimés`, qte: `boîtes ${r.txt}`, p: r.p, pat: this.patient(r.p), couvre: jours }); }
    return { lignes: L.sort((a, b) => a.p - b.p), code, pret, surMesure: !pret };
  }
};

/* ============ Fiche de formule : « Comparaison avec formules proches » en cartes ============
   Le texte du cours (champ comparaison_formules_proches) est lu pour repérer les formules citées :
   - formule de la base : carte avec la différence de composition calculée sur les fiches (jamais déduite du texte),
     barre de proximité, boutons Fiche / Comparer, extrait du cours qui dit ce qui les distingue ;
   - formule hors base : carte « variante citée » avec l'extrait et les ajouts « + substance » lus dans le texte.
   Le texte intégral reste disponible sous les cartes. */
const ProchesFormules = {
  TYPE: "(?:T[āáǎà]ng|S[āáǎà]n|W[āáǎà]n|Y[īíǐì]n|D[āáǎà]n|G[āáǎà]o|Ji[āáǎà]n|Pi[āáǎà]n|Tang|San|Wan|Yin|Dan|Gao|Jian|Pian)",
  MOTS_VIDES: new Set(["Variation", "Variations", "Note", "Par", "Peut", "Voir", "Comparer", "Contrairement", "Selon", "Cette", "Cet", "Ce", "La", "Le", "Les", "Une", "Un", "Aussi", "Ainsi", "Alors", "Dans", "Pour", "Avec", "Sans", "Autre", "Proche", "Contient", "Contiennent", "Citée", "Cité", "Voir"]),
  NON_FORMULES: new Set(["yizongjinjian", "jingguiyaolue", "shanghanlun"]),     // titres de livres
  idCle: t => dsNorm(String(t || "")).replace(/[^a-z]/g, ""),

  // noms de formules cités, dans l'ordre d'apparition
  noms(texte) {
    const rx = new RegExp("(?:[A-ZÀ-Ý][a-zàâāáǎèéēěêìíīǐòóōǒùúūǔǖǘǚǜüûîô]+\\s+){2,9}" + this.TYPE + "\\b", "g");
    const connues = new Map((Formules.index || []).map(f => [this.idCle(f.pinyin), f]));
    const vus = new Map();
    [...texte.matchAll(rx)].forEach(m => {
      // nom donné comme alias (« sous le nom de … (Dà Bǔ Wán) », « aussi appelée … ») : ce n'est pas une autre formule
      const avant = texte.slice(Math.max(0, m.index - 110), m.index);
      if (/(sous le nom|aussi appel|également appel|encore appel|connue? sous|alias|anciennement)[^.;]*$/i.test(avant)) return;
      let mots = m[0].trim().split(/\s+/);
      while (mots.length > 3 && this.MOTS_VIDES.has(mots[0])) mots = mots.slice(1);       // « Variation », « Contient »… en tête de phrase
      const k = this.idCle(mots.join(" "));
      if (!k || this.NON_FORMULES.has(k) || vus.has(k)) return;
      const c = connues.get(k);
      vus.set(k, c ? { nom: c.pinyin, base: c } : { nom: mots.join(" "), base: null });
    });
    return [...vus.values()];
  },

  // phrases du cours qui parlent de cette formule
  extraits(texte, nom) {
    const k = this.idCle(nom);
    const phrases = texte.split(/(?<=[.;])\s+(?=[A-ZÀ-Ý])/);
    const pris = phrases.filter(p => this.idCle(p).includes(k));
    const t = pris.join(" ");
    return t.length > 420 ? t.slice(0, 420).replace(/\s+\S*$/, "") + " …" : t;
  },

  // une ligne de composition peut citer plusieurs substances (« A ou B », « A, B ») : une clé par substance
  clesSubstance(c) {
    const f = t => dsNorm(String(t || "").replace(/\(.*?\)/g, "")).replace(/[^a-z0-9]/g, "");
    const noms = String(c.substance_pinyin || "").replace(/\(.*?\)/g, "").split(/\s+ou\s+|\s*,\s*|\s+et\s+/).map(f).filter(Boolean);
    if (noms.length > 1) return noms;
    return [f(c.hanzi || c.substance_pinyin) || noms[0]].filter(Boolean);
  },
  lignes(f) { return (f.composition || []).map(c => ({ c, cles: this.clesSubstance(c) })).filter(x => x.cles.length); },
  memes: (a, b) => a.cles.some(k => b.cles.includes(k)),
  chip(c, classe, titre) {
    const nom = String(c.substance_pinyin || "").replace(/\(.*?\)/g, "").trim();
    return `<span class="pf-chip ${classe}" title="${escapeHtml(titre || "")}">${SubstanceNature.nom(c, escapeHtml(nom))}${c.dose ? ` <small>${escapeHtml(String(c.dose).split("(")[0].trim())}</small>` : ""} ${SubstanceNature.pastille(c)}</span>`;
  },
  premierNombre(d) { const m = String(d || "").match(/(\d+(?:[.,]\d+)?)/); return m ? parseFloat(m[1].replace(",", ".")) : null; },

  async remplir(racine, f) {
    const sec = racine.querySelector("section.proches");
    if (!sec || !f.comparaison_formules_proches) return;
    const texte = String(f.comparaison_formules_proches);
    const liste = this.noms(texte).filter(e => this.idCle(e.nom) !== this.idCle(f.pinyin));
    if (!liste.length) return;                                   // rien à représenter : le texte reste tel quel
    const enBase = liste.filter(e => e.base), horsBase = liste.filter(e => !e.base);
    const fiches = [];
    for (const e of enBase) { try { fiches.push({ e, g: await Store.readJSON("formules/" + e.base.chemin) }); } catch (err) { horsBase.push(e); } }
    if (!Comparateur._norm) { try { Comparateur._norm = await Store.readJSON("formules/tableaux/normalisation.json"); } catch (err) { Comparateur._norm = {}; } }
    let html = "";
    if (fiches.length) html += `<div class="pf-vues"><div class="pf-onglets"><button type="button" class="cat-chip" data-vue="mm">Arbre signes → formules</button><button type="button" class="cat-chip" data-vue="mat">Matrice</button></div>` +
      `<div class="pf-vue" data-vue="mm">${this.mindmap(f, fiches, texte)}</div><div class="pf-vue" data-vue="mat">${this.matrice(f, fiches, texte)}</div></div>`;
    if (horsBase.length) html += `<details class="proches-horsbase"><summary>Variantes citées dans le cours (${horsBase.length})</summary><div class="proches-grille">${horsBase.map(e => this.carteHorsBase(e, texte)).join("")}</div></details>`;
    html += `<details class="proches-texte"><summary>Texte intégral du cours</summary><div class="tcm-text">${formatFormuleField(texte)}</div></details>`;
    sec.querySelector(".proches-corps").innerHTML = html;
    sec.querySelectorAll("[data-pf-fiche]").forEach(b => b.addEventListener("click", () => { const e = Formules.index.find(x => x.id === b.dataset.pfFiche); if (e) Formules.showDetail(e); }));
    sec.querySelectorAll("[data-pf-cmp]").forEach(b => b.addEventListener("click", () => Comparateur.ajouterFormule(b.dataset.pfCmp)));
    sec.querySelectorAll("[data-pf-var]").forEach(b => b.addEventListener("click", () => { const v = Formules.varParId.get(b.dataset.pfVar); if (v) Formules.showVariation(v); }));
    sec.querySelectorAll(".pf-clamp").forEach(d => d.addEventListener("click", () => d.classList.toggle("ouvert")));
    const cases = sec.querySelector("#pf-diff");
    if (cases) cases.addEventListener("change", () => sec.querySelector(".pf-matrice").classList.toggle("pf-sans-commun", cases.checked));
    Comparateur.brancherReplis(sec.querySelector(".pf-matrice") || sec);
    let vue = "mm"; try { vue = localStorage.getItem("mtc_proches_vue") || "mm"; } catch (err) { /* vue par défaut */ }
    const montrer = v => {
      sec.querySelectorAll(".pf-vue").forEach(d => d.style.display = d.dataset.vue === v ? "" : "none");
      sec.querySelectorAll(".pf-onglets button").forEach(b => b.classList.toggle("active", b.dataset.vue === v));
      try { localStorage.setItem("mtc_proches_vue", v); } catch (err) { /* ignoré */ }
      if (v === "mm") this.tracer(sec);
    };
    sec.querySelectorAll(".pf-onglets button").forEach(b => b.addEventListener("click", () => montrer(b.dataset.vue)));
    sec.querySelectorAll(".pf-mm details").forEach(d => d.addEventListener("toggle", () => this.tracer(sec)));
    this.survol(sec);
    window.addEventListener("resize", () => { if (sec.isConnected) this.tracer(sec); });
    if (!fiches.length) return;
    montrer(sec.querySelector('.pf-vue[data-vue="' + vue + '"]') ? vue : "mm");
  },

  // traits de l'arbre : du syndrome (trait foncé) et de chaque signe (trait clair) vers les formules concernées
  tracer(sec) {
    const mm = sec.querySelector(".pf-mm"), svg = mm && mm.querySelector("svg.pf-traits");
    if (!svg || mm.offsetParent === null) return;
    const r = mm.getBoundingClientRect();
    svg.setAttribute("width", r.width); svg.setAttribute("height", r.height);
    const noeuds = {};
    mm.querySelectorAll(".pf-noeud[data-forme]").forEach(n => { noeuds[n.dataset.forme] = n.getBoundingClientRect(); });
    let h = "";
    mm.querySelectorAll("[data-formes]").forEach(src => {
      const b = src.getBoundingClientRect(), x1 = b.right - r.left, y1 = b.top + b.height / 2 - r.top, syn = src.classList.contains("pf-syn-t");
      src.dataset.formes.split(",").filter(x => x !== "").forEach(fi => {
        const n = noeuds[fi]; if (!n) return;
        const x2 = n.left - r.left, y2 = n.top + 20 - r.top, mx = (x1 + x2) / 2;
        h += `<path class="pf-trait ${syn ? "pf-t-syn" : "pf-t-sig"}" data-src="${escapeHtml(src.dataset.id || "")}" data-forme="${fi}" d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" fill="none" stroke="currentColor" stroke-width="${syn ? 1.8 : 1}" opacity="${syn ? 0.7 : 0.28}"/>`;
      });
    });
    svg.innerHTML = h;
  },

  // survol : met en avant les traits et les formules reliés à un signe, un syndrome ou une formule
  survol(sec) {
    const mm = sec.querySelector(".pf-mm"); if (!mm) return;
    const allumer = (id, forme) => {
      mm.classList.add("pf-focus");
      mm.querySelectorAll(".pf-trait").forEach(t => { const on = (id && t.dataset.src === id) || (forme != null && t.dataset.forme === forme); t.style.opacity = on ? 0.95 : 0.06; t.style.strokeWidth = on ? 2.2 : ""; });
      mm.querySelectorAll(".pf-noeud").forEach(n => { const lies = id ? [...mm.querySelectorAll(`.pf-trait[data-src="${id}"]`)].some(t => t.dataset.forme === n.dataset.forme) : n.dataset.forme === forme; n.classList.toggle("pf-lie", lies); });
    };
    const eteindre = () => { mm.classList.remove("pf-focus"); this.tracer(sec); mm.querySelectorAll(".pf-noeud").forEach(n => n.classList.remove("pf-lie")); };
    mm.querySelectorAll("[data-id]").forEach(el => { el.addEventListener("mouseenter", () => allumer(el.dataset.id, null)); el.addEventListener("mouseleave", eteindre); });
    mm.querySelectorAll(".pf-noeud[data-forme]").forEach(n => { n.addEventListener("mouseenter", () => allumer(null, n.dataset.forme)); n.addEventListener("mouseleave", eteindre); });
  },

  // arbre : syndromes -> signes qui les distinguent -> formules (reliées par des traits) ; les plantes en petit dans chaque formule
  mindmap(f, fiches, texte) { return this.arbre([{ g: f, moi: true }].concat(fiches.map(x => ({ g: x.g, id: x.e.base.id, nom: x.e.nom }))), texte); },
  // colonnes = [{ g (fiche), id, nom, moi? }] ; texte du cours facultatif (extraits « Ce que dit le cours »)
  arbre(cols, texte) {
    const norm = g => ((Comparateur._norm || {})[g.categorie_id] || {})[g.id] || {};
    cols.forEach(c => { c.n = norm(c.g); c.lig = this.lignes(c.g); c.sig = c.n.signes || []; });
    const cs = t => dsNorm(String(t)).replace(/[^a-z0-9]/g, "");
    const nomHerbe = c => String(c.substance_pinyin || "").replace(/\(.*?\)/g, "").trim();
    // signes : quelles formules les citent
    const signes = new Map();
    cols.forEach((c, ci) => c.sig.forEach(t => { const k = cs(t); if (!signes.has(k)) signes.set(k, { t, formes: new Set() }); signes.get(k).formes.add(ci); }));
    const communs = [...signes.values()].filter(x => x.formes.size === cols.length);
    // pour chaque formule : 3 signes qui n'appartiennent qu'à elle + 2 signes partagés avec d'autres formules (reliés à chacune)
    cols.forEach((c, ci) => {
      const siens = [...signes.entries()].filter(([k, x]) => x.formes.has(ci) && x.formes.size < cols.length);
      c.choisis = siens.filter(([k, x]) => x.formes.size === 1).slice(0, 3).concat(siens.filter(([k, x]) => x.formes.size > 1).slice(0, 2)).map(([k]) => k);
    });
    // syndromes (regroupés par nom) : chacun porte les signes choisis par ses formules, sans doublon
    const syn = new Map();
    cols.forEach((c, ci) => {
      let noms = (c.n.syndromes || []).map(x => x.nom);
      if (!noms.length) noms = [c.n.syndrome_court || String(c.g.indications_syndrome || "").slice(0, 90) || "Syndrome non renseigné"];
      noms.forEach(nm => { const k = cs(nm); if (!syn.has(k)) syn.set(k, { nom: nm, formes: new Set(), signes: [] }); syn.get(k).formes.add(ci); });
    });
    const places = new Set();
    syn.forEach(sy => [...sy.formes].forEach(ci => cols[ci].choisis.forEach(k => { if (!places.has(k)) { places.add(k); sy.signes.push(k); } })));
    const nomForme = ci => cols[ci].g.pinyin;
    const gauche = [...syn.entries()].sort((a, b) => Math.min(...a[1].formes) - Math.min(...b[1].formes)).map(([k, sy]) =>
      `<div class="pf-syn"><div class="pf-syn-t" data-id="syn:${k}" data-formes="${[...sy.formes].join(",")}"><span class="pf-tit">Syndrome</span>${escapeHtml(sy.nom)}</div>` +
      (sy.signes.length ? `<ul class="pf-sigl">${sy.signes.map(sk => { const x = signes.get(sk); return `<li data-id="sig:${sk}" data-formes="${[...x.formes].join(",")}"><span>${escapeHtml(x.t)}</span> <span class="pf-vers">→ ${[...x.formes].map(nomForme).map(escapeHtml).join(", ")}</span></li>`; }).join("")}</ul>` : "") + `</div>`).join("");
    const noeuds = cols.map((c, ci) => {
      const autres = cols.filter((_, k) => k !== ci);
      const herbes = c.lig.map(l => {
        const distincte = !c.moi && !cols[0].lig.some(b => this.memes(l, b));
        return `<span class="pf-plante${distincte ? " pf-dist" : ""}" title="${escapeHtml(l.c.dose || "")}">${escapeHtml(nomHerbe(l.c))}</span>`;
      }).join(" ");
      const sans = c.moi ? [] : cols[0].lig.filter(l => !c.lig.some(b => this.memes(l, b)));
      const ex = c.moi || !texte ? "" : this.extraits(texte, c.nom || c.g.pinyin);
      return `<article class="pf-noeud${c.moi ? " pf-moi" : ""}" data-forme="${ci}">` +
        `<header><strong>${escapeHtml(c.g.pinyin)}</strong> <span class="hanzi">${escapeHtml(c.g.hanzi || "")}</span>${c.moi ? ' <span class="pf-etiq-moi">cette formule</span>' : ` <button type="button" class="edit-toggle-btn" data-pf-fiche="${escapeHtml(c.id)}">Fiche</button> <button type="button" class="cmp-add cmp-mini" data-pf-cmp="${escapeHtml(c.id)}" title="Ajouter au comparateur">⇄</button>`}</header>` +
        ((c.n.actions || []).length ? `<div class="pf-bloc pf-b-act"><span class="pf-tit">Actions</span>${escapeHtml(c.n.actions.slice(0, 4).join(" · "))}</div>` : "") +
        ((c.n.contre_indications || []).length ? `<div class="pf-bloc pf-b-ci"><span class="pf-tit">Attention</span>${escapeHtml(c.n.contre_indications.slice(0, 2).join(" ; "))}</div>` : "") +
        (ex ? `<details class="pf-cours"><summary>Ce que dit le cours</summary><div>${escapeHtml(ex)}</div></details>` : "") +
        `</article>`;
    }).join("");
    return `<div class="pf-mm"><svg class="pf-traits" aria-hidden="true"></svg>` +
      `<div class="pf-arbre">${communs.length ? `<div class="pf-commun-box"><span class="pf-tit">Signes communs à toutes ces formules</span>${communs.map(x => `<span class="pf-plante">${escapeHtml(x.t)}</span>`).join(" · ")}</div>` : ""}${gauche}</div>` +
      `<div class="pf-branches">${noeuds}</div></div>`;
  },

  // maquette B : une ligne par substance, une colonne par formule, puis les textes du cours (actions, indications, contre-indications…)
  matrice(f, fiches, texte) {
    const cols = [{ g: f, moi: true, ex: this.extraits(texte, f.pinyin) }].concat(fiches.map(x => ({ g: x.g, ex: this.extraits(texte, x.e.nom), id: x.e.base.id })));
    const nom = c => String(c.substance_pinyin || "").replace(/\(.*?\)/g, "").trim();
    // lignes de substances : d'abord celles de cette formule, puis celles qui n'existent que dans les formules proches
    const subs = [];
    cols.forEach((col, ci) => this.lignes(col.g).forEach(l => {
      let s = subs.find(x => this.memes(x, l));
      if (!s) { s = { cles: l.cles.slice(), c: l.c, cells: new Array(cols.length).fill(null) }; subs.push(s); }
      s.cells[ci] = l.c;
    }));
    const nb = s => s.cells.filter(Boolean).length;
    subs.sort((a, b) => (b.cells[0] ? 1 : 0) - (a.cells[0] ? 1 : 0) || nb(b) - nb(a));
    const communs = cols.map((col, ci) => subs.filter(s => s.cells[0] && s.cells[ci]).length);
    const total = ci => subs.filter(s => s.cells[0] || s.cells[ci]).length;
    const entete = cols.map((col, ci) => `<th scope="col" class="cmp-col${col.moi ? " pf-moi-col" : ""}"><div class="cmp-nom">${escapeHtml(col.g.pinyin)}</div><div class="hanzi">${escapeHtml(col.g.hanzi || "")}</div>` +
      (col.moi ? `<div class="muted">cette formule</div>` : `<div class="cmp-actions"><button type="button" class="edit-toggle-btn" data-pf-fiche="${escapeHtml(col.id)}">Fiche</button> <button type="button" class="cmp-add cmp-mini" data-pf-cmp="${escapeHtml(col.id)}" title="Ajouter au comparateur">⇄</button></div>`) + `</th>`).join("");
    const lignesSubs = subs.map(s => {
      const tous = s.cells.every(Boolean);
      return `<tr class="cmp-sub-compo${tous ? " cmp-ligne-commune" : ""}"><th scope="row">${Animaux.marque(s.c.substance_pinyin)}${SubstanceNature.nom(s.c, escapeHtml(nom(s.c)))} ${SubstanceNature.pastille(s.c)}</th>` + s.cells.map((c, ci) => {
        if (!c) return "<td></td>";
        return `<td><span class="pf-pt" title="${escapeHtml("Dose : " + (c.dose || "?"))}"></span></td>`;
      }).join("") + `</tr>`;
    }).join("");
    // lignes de texte (repliables) : l'information vient des fiches et du cours
    const coupe = (t, n) => { t = String(t || "").replace(/\s+/g, " ").trim(); return t; };
    const ligneTexte = (titre, fn) => {
      const vals = cols.map(col => coupe(fn(col)));
      if (!vals.some(Boolean)) return "";
      return `<tr class="cmp-cat"><th scope="row">${titre}</th>` + vals.map(v => `<td data-n="${v ? "texte" : "—"}"><div class="cmp-cell">${v ? `<div class="pf-clamp" title="Clique pour lire tout le texte">${escapeHtml(v)}</div>` : '<span class="muted">—</span>'}</div></td>`).join("") + `</tr>`;
    };
    if (!Comparateur._tcInit) { Comparateur.replies.add("Tableau clinique"); Comparateur._tcInit = true; }   // le plus long : replié au départ, un clic l'ouvre
    return `<div class="pf-barre"><label><input type="checkbox" id="pf-diff"> Seulement ce qui diffère</label>` +
      `<span class="muted pf-legende">● = la substance est dans la formule (survole le point pour la dose)</span></div>` +
      `<div class="pf-matrice"><div class="cmp-defile"><table class="cmp-table pf-table"><thead><tr><th></th>${entete}</tr></thead><tbody>` +
      `<tr><th scope="row" colspan="${cols.length + 1}" class="cmp-section">Composition</th></tr>${lignesSubs}` +
      ligneTexte("Actions", c => c.g.actions_therapeutiques) +
      ligneTexte("Indication", c => c.g.indications_syndrome) +
      ligneTexte("Contre-indications", c => c.g.contre_indications_precautions) +
      ligneTexte("Ce que dit le cours", c => c.ex) +
      ligneTexte("Tableau clinique", c => c.g.tableau_clinique) +
      `</tbody></table></div></div>`;
  },

  carteHorsBase(e, texte) {
    const ex = this.extraits(texte, e.nom);
    const k = this.idCle(e.nom);
    const v = (Formules.variations || []).find(x => this.idCle(x.nom) === k || (x.alias || []).some(a => this.idCle(a) === k));
    if (v) {
      const parent = Formules.byId.get(v.parent);
      const chips = [...v.ajouts.map(a => `<span class="pf-chip pf-autre">+ ${SubstanceNature.nomTexte(a)}</span>`), ...v.retraits.map(a => `<span class="pf-chip pf-retire">− ${SubstanceNature.nomTexte(a)}</span>`)].join(" ");
      return `<article class="pf-carte pf-var">
      <header><strong>${escapeHtml(v.nom)}</strong>${v.hanzi ? ` <span class="hanzi">${escapeHtml(v.hanzi)}</span>` : ""}<div class="pf-meta">${v.type === "variation" ? "Variation" : escapeHtml(v.type)} de ${escapeHtml(parent ? parent.pinyin : v.parent)} · sa fiche est dans la liste des formules</div></header>
      ${chips ? `<div class="pf-ligne"><span class="pf-etiq">Ce qui change</span>${chips}</div>` : ""}
      ${v.doses_citees ? `<div class="pf-ligne"><span class="pf-etiq">Doses citées</span><span class="pf-valeur">${escapeHtml(v.doses_citees)}</span></div>` : ""}
      ${ex ? `<blockquote class="pf-extrait"><span class="pf-etiq">Selon le cours</span>${escapeHtml(ex)}</blockquote>` : ""}
      <footer><button type="button" class="edit-toggle-btn" data-pf-var="${escapeHtml(v.id)}">Fiche de la variation</button></footer>
    </article>`;
    }
    const plus = [...ex.matchAll(/\+\s*([^,+;()]+?)(?=\s*(?:,|\+|;|\)|\.|$))/g)].map(m => m[1].trim()).filter(Boolean);
    return `<article class="pf-carte pf-hors">
      <header><strong>${escapeHtml(e.nom)}</strong><div class="pf-meta">variante citée dans le cours · pas dans ta base</div></header>
      ${plus.length ? `<div class="pf-ligne"><span class="pf-etiq">Ajouts cités</span>${plus.map(p => `<span class="pf-chip pf-autre">+ ${escapeHtml(p)}</span>`).join(" ")}</div>` : ""}
      ${ex ? `<blockquote class="pf-extrait"><span class="pf-etiq">Selon le cours</span>${escapeHtml(ex)}</blockquote>` : ""}
    </article>`;
  }
};

/* ============ Tableaux comparatifs de formules (une famille à la fois) ============
   Données : formules/tableaux/tableaux.json, produit par formules/tableaux/generer_tableaux.py
   (mêmes tableaux que les fichiers Excel du dossier formules/tableaux/xlsx). */
const FormuleTableaux = {
  data: null,
  famille: null,
  champs: new Set(["syndrome", "plantes", "actions"]),
  masquees: new Set(), // ids de formules masquées dans la famille courante
  CHAMPS: [
    ["syndrome", "Syndrome (court)"],
    ["description", "Syndromes (description)"],
    ["plantes", "Plantes + doses"],
    ["actions", "Actions"],
    ["signes", "Signes cliniques"],
    ["ci", "Contre-indications"]
  ],
  PRESETS: [
    ["Plantes + actions", ["syndrome", "plantes", "actions"]],
    ["Syndromes + signes", ["syndrome", "description", "signes", "ci"]],
    ["Tout", ["syndrome", "description", "plantes", "actions", "signes", "ci"]]
  ],

  async ensureLoaded() {
    if (this.data) return;
    const wrap = document.getElementById("tab-comp-wrap");
    try {
      this.data = await Store.readJSON("formules/tableaux/tableaux.json");
      this.famille = this.famille || Object.keys(this.data)[0];
    } catch (e) {
      wrap.innerHTML = `<p class="muted">Tableaux pas encore générés (${escapeHtml(e.message)}).</p>`;
      return;
    }
    this.renderControls();
    this.render();
  },

  chip(host, label, active, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cat-chip" + (active ? " active" : "");
    b.textContent = label;
    b.addEventListener("click", onClick);
    host.appendChild(b);
  },

  renderControls() {
    const fam = this.data[this.famille];
    const familles = document.getElementById("tab-comp-familles");
    familles.innerHTML = "";
    Object.entries(this.data).forEach(([id, f]) =>
      this.chip(familles, `${f.titre.charAt(0)}${f.titre.slice(1).toLowerCase()} (${f.formules.length})`, id === this.famille, () => {
        this.famille = id; this.masquees.clear(); this.renderControls(); this.render();
      }));
    const champs = document.getElementById("tab-comp-champs");
    champs.innerHTML = "";
    this.CHAMPS.forEach(([id, label]) =>
      this.chip(champs, (this.champs.has(id) ? "☑ " : "☐ ") + label, this.champs.has(id), () => {
        if (this.champs.has(id)) this.champs.delete(id); else this.champs.add(id);
        this.renderControls(); this.render();
      }));
    const presets = document.getElementById("tab-comp-presets");
    presets.innerHTML = "";
    this.PRESETS.forEach(([label, ids]) =>
      this.chip(presets, label, false, () => { this.champs = new Set(ids); this.renderControls(); this.render(); }));
    const choix = document.getElementById("tab-comp-formules-choix");
    choix.innerHTML = "";
    fam.formules.forEach(f =>
      this.chip(choix, (this.masquees.has(f.id) ? "☐ " : "☑ ") + f.pinyin, !this.masquees.has(f.id), () => {
        if (this.masquees.has(f.id)) this.masquees.delete(f.id); else this.masquees.add(f.id);
        this.renderControls(); this.render();
      }));
  },

  render() {
    const fam = this.data[this.famille];
    if (!fam) return;
    const cols = fam.formules.map((f, i) => i).filter(i => !this.masquees.has(fam.formules[i].id));
    const ncol = cols.length;
    const wrap = document.getElementById("tab-comp-wrap");
    const titre = document.getElementById("tab-comp-print-titre");
    const champsTxt = this.CHAMPS.filter(([id]) => this.champs.has(id)).map(([, l]) => l).join(" · ");
    titre.textContent = `${fam.titre} — ${champsTxt || "aucun champ sélectionné"}`;
    if (!ncol || !this.champs.size) {
      wrap.innerHTML = `<p class="muted">${!ncol ? "Aucune formule affichée." : "Coche au moins un champ à comparer."}</p>`;
      return;
    }
    const head = cols.map(i => {
      const f = fam.formules[i];
      return `<th class="tab-comp-formule" data-id="${escapeHtml(f.id)}" title="Ouvrir la fiche">${escapeHtml(f.pinyin)}${f.hanzi ? `<br><span class="hanzi">${escapeHtml(f.hanzi)}</span>` : ""}</th>`;
    }).join("");
    const section = (t) => `<tr class="tab-comp-section"><th colspan="${ncol + 1}">${escapeHtml(t)}</th></tr>`;
    const xRows = (rows) => rows
      .filter(r => cols.some(i => r.cellules[i]))
      .map(r => `<tr><th>${escapeHtml(r.label)}</th>${cols.map(i => `<td class="tab-comp-x">${r.cellules[i] ? "X" : ""}</td>`).join("")}</tr>`).join("");
    const plantRows = (rows) => rows
      .filter(r => cols.some(i => r.cellules[i]))
      .map(r => `<tr><th>${escapeHtml(r.label)}${r.hanzi ? ` <span class="hanzi">${escapeHtml(r.hanzi)}</span>` : ""}</th>${cols.map(i => `<td class="tab-comp-dose">${escapeHtml(r.cellules[i]).replace(/\n/g, "<br>")}</td>`).join("")}</tr>`).join("");

    let body = "";
    if (this.champs.has("syndrome")) {
      body += `<tr><th>Syndrome</th>${cols.map(i => `<td class="tab-comp-syndrome">${escapeHtml(fam.formules[i].syndrome || "")}</td>`).join("")}</tr>`;
    }
    if (this.champs.has("description")) {
      const cell = (i) => (fam.syndromes && fam.syndromes[i] ? fam.syndromes[i] : [])
        .map(s => `<p><strong>${escapeHtml(s.nom)}</strong>${s.description ? `<br>${escapeHtml(s.description)}` : ""}</p>`).join("");
      body += `<tr><th>Description</th>${cols.map(i => `<td class="tab-comp-syndrome">${cell(i)}</td>`).join("")}</tr>`;
    }
    if (this.champs.has("plantes")) body += section("Plantes — dose  [J = jun, C = chen, Z = zuo, S = shi]") + plantRows(fam.plantes);
    if (this.champs.has("actions") && fam.actions.length) body += section("Actions") + xRows(fam.actions);
    if (this.champs.has("signes") && fam.signes.length) body += section("Signes cliniques") + xRows(fam.signes);
    if (this.champs.has("ci") && fam.contre_indications.length) body += section("Contre-indications / précautions") + xRows(fam.contre_indications);

    wrap.innerHTML = `<table class="tab-comp"><thead><tr><th class="tab-comp-corner">${escapeHtml(fam.code)}</th>${head}</tr></thead><tbody>${body}</tbody></table>`;
    wrap.querySelectorAll("th.tab-comp-formule").forEach(th => th.addEventListener("click", () => {
      const entry = Formules.index.find(f => f.id === th.dataset.id && f.categorie_id === this.famille);
      if (!entry) return;
      document.querySelector('.tab-btn[data-tab="formules"]').click();
      Formules.showDetail(entry);
    }));
  }
};

// Impression : on n'imprime que le tableau (voir @media print dans style.css), y compris avec Ctrl+P.
function tabCompPrintable() { return ["formules-view-tableaux-panel", "cmp-tabsyn-panel"].some(id => document.getElementById(id).style.display !== "none") && document.getElementById("tab-comparer").classList.contains("active"); }
window.addEventListener("beforeprint", () => { if (tabCompPrintable()) document.body.classList.add("print-tab-comp"); });
window.addEventListener("afterprint", () => document.body.classList.remove("print-tab-comp"));
document.getElementById("tab-comp-print").addEventListener("click", () => window.print());

/* ============================= Réf. Psy (Farrell) ============================= */
const Psy = {
  entries: [], // {id, kind: "niveau"|"vaisseau", nom, chemin}
  activeSysteme: null,
  rawIndex: null,
  _deepIndexed: false,
  _deepIndexing: false,

  ensureDeepIndexed() {
    if (this._deepIndexed || !this.entries.length) return Promise.resolve();
    if (!this._deepP) {
      this._deepIndexing = true;
      this._deepP = (async () => {
        await Promise.all(this.entries.filter(e => e._searchText === undefined).map(async e => {
          try {
            const d = await Store.readJSON("psycho_emotionnel/" + e.chemin);
            e._searchText = flattenDetailText(d);
          } catch (err) { /* fiche indisponible pour l'instant — la recherche restera limitée au résumé */ }
        }));
        this._deepIndexing = false;
        if (this.entries.some(e => e._searchText === undefined)) this._deepP = null; else this._deepIndexed = true;
      })();
    }
    return this._deepP;
  },

  async load() {
    try {
      const idx = await Store.readJSON("psycho_emotionnel/index.json");
      this.rawIndex = idx;
      document.querySelector(".psy-status").textContent = idx.statut || "";
      this.entries = [
        ...(idx.niveaux || []).map(n => ({ ...n, kind: "niveau" })),
        ...(idx.vaisseaux || []).map(v => ({ ...v, kind: "vaisseau" }))
      ];
    } catch (e) {
      document.getElementById("psy-list").innerHTML =
        `<li class="muted">Base pas encore prête (${e.message}).</li>`;
      return;
    }
    try {
      const stermanIdx = await Store.readJSON("psycho_emotionnel/sterman_principes/index.json");
      this.stermanRawIndex = stermanIdx;
      this.entries.push(...(stermanIdx.principes || []).map(p => ({ ...p, kind: "sterman", chemin: "sterman_principes/" + p.chemin })));
    } catch (e) { /* pas encore extrait — silencieux, cette section n'apparaît que quand elle existe */ }
    try {
      const yuenIdx = await Store.readJSON("psycho_emotionnel/jeffrey_yuen_principes/index.json");
      this.yuenRawIndex = yuenIdx;
      this.entries.push(...(yuenIdx.principes || []).map(p => ({ ...p, kind: "yuen", chemin: "jeffrey_yuen_principes/" + p.chemin })));
    } catch (e) { /* pas encore distillé — silencieux */ }
    this.renderGroups();
    this.renderList(this.entries);
  },

  // Les 4 systèmes classiques (Sinews / Luo / Divergents / 8 Merveilleux Vaisseaux) — Farrell et
  // Sterman y sont tous deux rattachés, quelle que soit l'autrice, pour retrouver un point d'entrée
  // unique par système plutôt que de garder les deux corpus dans des silos séparés.
  systeme(e) {
    if (e.kind === "niveau") {
      const map = { tendino_musculaire: "Sinews", luo: "Luo", meridiens_distincts: "Divergents", merveilleux_vaisseaux: "8EV" };
      return map[e.id] || "Autre";
    }
    if (e.kind === "vaisseau") return (e.id || "").startsWith("confluence_") ? "Divergents" : "8EV";
    if (e.kind === "sterman" || e.kind === "yuen") {
      const map = { Sinew: "Sinews", Luo: "Luo", Divergent: "Divergents", "8EV": "8EV" };
      return map[e.categorie_source] || "Autre";
    }
    return "Autre";
  },

  // Sous-catégorisation heuristique (mots-clés du titre/résumé) — les fiches Farrell (niveau/vaisseau)
  // sont des profils complets couvrant diagnostic ET traitement, donc regroupées à part ; les principes
  // Sterman/Yuen, plus atomiques, se prêtent mieux à un tri diagnostic vs traitement vs autre.
  sousCategorie(e) {
    if (e.kind === "niveau" || e.kind === "vaisseau") return "Profil clinique (diagnostic + traitement)";
    const hay = [(e.nom || ""), (e.resume_court || "")].join(" ");
    if (/diagnostic|pouls|signe|critère|critere|différenci|differenci|décision|decision|choisir|distinguer/i.test(hay)) return "Diagnostic";
    if (/traitement|protocole|technique|point|piquer|aiguille|puncture|cure|séquence|sequence|ordre d[e']/i.test(hay)) return "Traitement";
    return "Autre";
  },

  renderGroups() {
    const el = document.getElementById("psy-groups");
    el.innerHTML = "";
    const mk = (label, systeme) => {
      const chip = document.createElement("button");
      chip.className = "cat-chip" + (this.activeSysteme === systeme ? " active" : "");
      chip.textContent = label;
      chip.addEventListener("click", () => { this.activeSysteme = systeme; this.renderGroups(); this.applyFilters(); });
      return chip;
    };
    el.appendChild(mk("Tous (" + this.entries.length + ")", null));
    ["Sinews", "Luo", "Divergents", "8EV"].forEach(sys => {
      const n = this.entries.filter(e => this.systeme(e) === sys).length;
      if (n) el.appendChild(mk(sys + " (" + n + ")", sys));
    });
    if (this.activeSysteme === null) el.firstChild.classList.add("active");
  },

  applyFilters() {
    document.getElementById("psy-search").dispatchEvent(new Event("input"));
  },

  search(query) {
    let pool = this.entries;
    if (this.activeSysteme) pool = pool.filter(e => this.systeme(e) === this.activeSysteme);
    const q = (query || "").trim().toLowerCase();
    if (!q) return pool;
    return pool.filter(e => (e.nom || "").toLowerCase().includes(q) || (e.categorie_source || "").toLowerCase().includes(q) || (e.resume_court || "").toLowerCase().includes(q) || (e._searchText || "").includes(q));
  },

  renderList(list) {
    const ul = document.getElementById("psy-list");
    ul.innerHTML = "";
    const bySousCat = new Map();
    list.forEach(e => {
      const sc = this.sousCategorie(e);
      if (!bySousCat.has(sc)) bySousCat.set(sc, []);
      bySousCat.get(sc).push(e);
    });
    const order = ["Profil clinique (diagnostic + traitement)", "Diagnostic", "Traitement", "Autre"];
    [...bySousCat.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b)).forEach(sc => {
      const items = bySousCat.get(sc);
      if (bySousCat.size > 1) {
        const header = document.createElement("li");
        header.className = "psy-list-subheader";
        header.textContent = sc + " (" + items.length + ")";
        ul.appendChild(header);
      }
      items.forEach(e => {
        const li = document.createElement("li");
        const seenKey = e.kind + ":" + e.id;
        const kindLabel = e.kind === "niveau" ? "Farrell — Niveau de latence" : e.kind === "vaisseau" ? "Farrell — Vaisseau / confluence" : e.kind === "yuen" ? "Jeffrey Yuen — " + (e.categorie_source || "Principe clinique") : "Sterman — " + (e.categorie_source || "Principe clinique");
        const unseen = !SeenTracker.isSeen("psy", seenKey);
        li.innerHTML = `${unseen ? '<span class="unseen-dot" title="Jamais ouverte">●</span>' : ""}<span class="fl-pinyin">${escapeHtml(e.nom)}</span>
          <span class="fl-syndrome">${escapeHtml(kindLabel)}</span>`;
        li.addEventListener("click", () => this.showDetail(e, li));
        ul.appendChild(li);
      });
    });
    document.getElementById("psy-count").textContent = list.length + " entrée(s)";
  },

  async showDetail(entry, liEl) {
    document.querySelectorAll("#psy-list li").forEach(li => li.classList.remove("selected"));
    if (liEl) liEl.classList.add("selected");
    const detail = document.getElementById("psy-detail");
    detail.innerHTML = "<p class='muted'>Chargement...</p>";
    detail.scrollIntoView({ behavior: "smooth", block: "start" });
    try {
      const d = await Store.readJSON("psycho_emotionnel/" + entry.chemin);
      detail.innerHTML = entry.kind === "niveau" ? this.renderNiveau(d) : entry.kind === "vaisseau" ? this.renderVaisseau(d) : this.renderSterman(d);
      SeenTracker.markSeen("psy", entry.kind + ":" + entry.id);
      if (liEl) liEl.querySelector(".unseen-dot")?.remove();
      this.attachSeenToggle(detail, entry, liEl);
      addEditControls(detail, "psycho_emotionnel/" + entry.chemin, d, {
        onSaved: async (parsed) => {
          if (entry.kind === "sterman" || entry.kind === "yuen") {
            const rawIdx = entry.kind === "sterman" ? this.stermanRawIndex : this.yuenRawIndex;
            const indexPath = entry.kind === "sterman" ? "psycho_emotionnel/sterman_principes/index.json" : "psycho_emotionnel/jeffrey_yuen_principes/index.json";
            const cheminPrefix = entry.kind === "sterman" ? "sterman_principes/" : "jeffrey_yuen_principes/";
            const arr = (rawIdx && rawIdx.principes) || [];
            const i = arr.findIndex(x => x.id === entry.id);
            const summary = { id: parsed.id || entry.id, nom: parsed.nom, categorie_source: parsed.categorie_source, resume_court: parsed.resume_court, chemin: entry.chemin.replace(new RegExp("^" + cheminPrefix), "") };
            if (i >= 0) Object.assign(arr[i], summary); else arr.push(summary);
            await Store.writeJSON(indexPath, rawIdx);
            const eIdx = this.entries.findIndex(e => e.id === entry.id && e.kind === entry.kind);
            if (eIdx >= 0) Object.assign(this.entries[eIdx], summary);
            this.renderGroups();
            this.applyFilters();
            await this.showDetail(entry, liEl);
            return;
          }
          const key = entry.kind === "niveau" ? "niveaux" : "vaisseaux";
          if (!this.rawIndex[key]) this.rawIndex[key] = [];
          const arr = this.rawIndex[key];
          const i = arr.findIndex(x => x.id === entry.id);
          const summary = { id: parsed.id || entry.id, nom: parsed.nom, chemin: entry.chemin };
          if (i >= 0) Object.assign(arr[i], summary); else arr.push(summary);
          await Store.writeJSON("psycho_emotionnel/index.json", this.rawIndex);
          const eIdx = this.entries.findIndex(e => e.id === entry.id && e.kind === entry.kind);
          if (eIdx >= 0) Object.assign(this.entries[eIdx], summary);
          this.renderGroups();
          this.applyFilters();
          await this.showDetail(entry, liEl);
        }
      });
    } catch (e) {
      detail.innerHTML = `<p class="muted">Impossible de charger la fiche (${e.message}).</p>`;
    }
  },

  // Ajoute un petit bouton dans l'en-tête sticky pour re-marquer une fiche comme "non-vue"
  // (fait réapparaître le point rouge dans la liste) — pour y revenir volontairement plus tard.
  attachSeenToggle(detail, entry, liEl) {
    const header = detail.querySelector(".psy-sticky-header");
    if (!header) return;
    const seenKey = entry.kind + ":" + entry.id;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "seen-toggle-btn";
    btn.textContent = "○ Marquer comme non-vue";
    btn.addEventListener("click", () => {
      SeenTracker.markUnseen("psy", seenKey);
      if (liEl && !liEl.querySelector(".unseen-dot")) {
        liEl.insertAdjacentHTML("afterbegin", '<span class="unseen-dot" title="Jamais ouverte">●</span>');
      }
      btn.textContent = "✅ Marquée non-vue";
      btn.disabled = true;
    });
    header.appendChild(btn);
  },

  renderNiveau(d) {
    const list = (arr) => arr && arr.length ? `<ul class="tcm-list">${arr.map(x => `<li>${formatArrayEntry(x)}</li>`).join("")}</ul>` : "";
    const dec = d.decision_liberer_vs_maintenir || {};
    const verif = (d.a_verifier && d.a_verifier.length)
      ? `<section><h3>À vérifier contre la source</h3>${d.a_verifier.map(v => `<span class="tag-verifier">⚠ ${escapeHtml(v)}</span>`).join("")}</section>`
      : "";
    return `
      <div class="psy-sticky-header"><h2>${escapeHtml(d.nom)}</h2></div>
      ${d.description_generale ? `<section><h3>Description</h3><div class="tcm-text">${formatTcmText(d.description_generale)}</div></section>` : ""}
      ${d.indications_cliniques ? `<section><h3>Indications cliniques</h3>${list(d.indications_cliniques)}</section>` : ""}
      ${(dec.critere || dec.technique_maintenir || dec.technique_liberer) ? `
      <section class="psy-decision">
        <h3>Maintenir ou libérer la latence ?</h3>
        ${dec.critere ? `<div class="tcm-text">${formatTcmText(dec.critere)}</div>` : ""}
        <div class="psy-retention-grid">
          <div class="psy-box psy-box-maintenir">
            <h4>🔧 Astuces pour MAINTENIR (ressources insuffisantes)</h4>
            <div class="tcm-text">${dec.technique_maintenir ? formatTcmText(dec.technique_maintenir) : '<p class="muted">Non formulé explicitement dans le livre pour ce niveau (voir à_vérifier).</p>'}</div>
          </div>
          <div class="psy-box psy-box-liberer">
            <h4>LIBÉRER (ressources suffisantes)</h4>
            <div class="tcm-text">${dec.technique_liberer ? formatTcmText(dec.technique_liberer) : '<p class="muted">Non formulé explicitement dans le livre pour ce niveau.</p>'}</div>
          </div>
        </div>
      </section>` : ""}
      ${d.points_ou_structures_cles ? `<section><h3>Points / structures clés</h3>${formatPointsTable(d.points_ou_structures_cles)}</section>` : ""}
      ${d.avertissements_precautions ? `<section><h3>Avertissements / précautions</h3><div class="tcm-text">${formatTcmText(d.avertissements_precautions)}</div></section>` : ""}
      ${verif}
      <p class="muted">Source : ${escapeHtml((d.source && d.source.livre) || "?")}${d.source && (d.source.chapitre_ou_page || d.source.chapitre_ou_section) ? " — " + escapeHtml(d.source.chapitre_ou_page || d.source.chapitre_ou_section) : ""}</p>
    `;
  },

  renderVaisseau(d) {
    const list = (arr) => arr && arr.length ? `<ul class="tcm-list">${arr.map(x => `<li>${formatArrayEntry(x)}</li>`).join("")}</ul>` : "";
    const verif = (d.a_verifier && d.a_verifier.length)
      ? `<section><h3>À vérifier contre la source</h3>${d.a_verifier.map(v => `<span class="tag-verifier">⚠ ${escapeHtml(v)}</span>`).join("")}</section>`
      : "";
    const citations = (d.citations_notables && d.citations_notables.length)
      ? `<section><h3>Citations notables</h3>${d.citations_notables.map(c => `<blockquote>${escapeHtml(c)}</blockquote>`).join("")}</section>`
      : "";
    return `
      <div class="psy-sticky-header"><h2>${escapeHtml(d.nom)}</h2></div>
      ${d.signature_emotionnelle ? `<section><h3>Signature émotionnelle</h3><div class="tcm-text">${formatTcmText(d.signature_emotionnelle)}</div></section>` : ""}
      ${d.pathologies_indications ? `<section><h3>Pathologies / indications</h3>${list(d.pathologies_indications)}</section>` : ""}
      ${d.points_cles ? `<section><h3>Points clés</h3>${formatPointsTable(d.points_cles)}</section>` : ""}
      ${citations}
      ${verif}
      <p class="muted">Source : ${escapeHtml((d.source && d.source.livre) || "?")}${d.source && (d.source.chapitre_ou_page || d.source.chapitre_ou_section) ? " — " + escapeHtml(d.source.chapitre_ou_page || d.source.chapitre_ou_section) : ""}</p>
    `;
  },

  renderSterman(d) {
    const list = (arr) => arr && arr.length ? `<ul class="tcm-list">${arr.map(x => `<li>${formatArrayEntry(x)}</li>`).join("")}</ul>` : "";
    const verif = (d.a_verifier && d.a_verifier.length)
      ? `<section><h3>À vérifier contre la source</h3>${d.a_verifier.map(v => `<span class="tag-verifier">⚠ ${escapeHtml(v)}</span>`).join("")}</section>`
      : "";
    return `
      <div class="psy-sticky-header">
        <h2>${escapeHtml(d.nom)}</h2>
        <p class="muted">${escapeHtml(d.categorie_source || "")}${d.source && d.source.livre ? " · " + escapeHtml(d.source.livre) : ""}</p>
      </div>
      ${d.principe_pratiquable ? `<section><h3>Principe</h3><div class="tcm-text">${formatTcmText(d.principe_pratiquable)}</div></section>` : ""}
      ${(d.instructions_mise_en_pratique || d.contexte_utilisation) ? `
      <section class="psy-decision">
        <h3>Mise en pratique</h3>
        <div class="psy-retention-grid">
          <div class="psy-box psy-box-liberer">
            <h4>Dans quel contexte l'utiliser</h4>
            <div class="tcm-text">${d.contexte_utilisation ? formatTcmText(d.contexte_utilisation) : '<p class="muted">Non précisé.</p>'}</div>
          </div>
          <div class="psy-box psy-box-maintenir">
            <h4>🔧 Comment l'appliquer</h4>
            <div class="tcm-text">${d.instructions_mise_en_pratique ? formatTcmText(d.instructions_mise_en_pratique) : '<p class="muted">Non précisé.</p>'}</div>
          </div>
        </div>
      </section>` : ""}
      ${d.points_ou_structures_cles ? `<section><h3>Points / structures clés</h3>${formatPointsTable(d.points_ou_structures_cles)}</section>` : ""}
      ${d.avertissements_precautions ? `<section><h3>Avertissements / précautions</h3><div class="tcm-text">${formatTcmText(d.avertissements_precautions)}</div></section>` : ""}
      ${verif}
      <p class="muted">Source : ${escapeHtml((d.source && d.source.livre) || "?")}${d.source && d.source.chapitre_ou_page ? " — " + escapeHtml(d.source.chapitre_ou_page) : ""}</p>
    `;
  }
};

document.getElementById("psy-search").addEventListener("input", (e) => Psy.renderList(Psy.search(e.target.value)));
Psy.load().then(() => Psy.ensureDeepIndexed());

/* ============================= Tuteur Farrell (quiz) ============================= */
function shuffleArray(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const Tuteur = {
  pool: [],
  score: { correct: 0, total: 0 },
  current: null,
  history: [],
  historyIndex: -1,
  STORAGE_KEY: "mtc_tuteur_state_v1",

  loadPersisted() {
    try {
      const raw = localStorage.getItem(this.STORAGE_KEY);
      if (!raw) return false;
      const saved = JSON.parse(raw);
      if (!saved || !Array.isArray(saved.history) || !saved.history.length) return false;
      this.history = saved.history;
      this.historyIndex = Number.isInteger(saved.historyIndex) ? saved.historyIndex : this.history.length - 1;
      this.score = saved.score || { correct: 0, total: 0 };
      this.current = this.history[this.historyIndex] || this.history[this.history.length - 1];
      return true;
    } catch (e) { return false; }
  },

  persist() {
    try {
      if (this.history.length > 200) { this.history = this.history.slice(-200); this.historyIndex = this.history.length - 1; }
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify({ history: this.history, historyIndex: this.historyIndex, score: this.score }));
    } catch (e) { /* quota dépassé ou navigation privée — silencieux */ }
  },

  async ensureLoaded() {
    if (this.pool.length) return;
    const details = await Promise.all((Psy.entries || []).map(async e => {
      try {
        const d = await Store.readJSON("psycho_emotionnel/" + e.chemin);
        return Object.assign({}, e, { detail: d });
      } catch (err) { return null; }
    }));
    this.pool = details.filter(Boolean);
  },

  aliasesFor(entry) {
    const nom = entry.detail.nom || entry.nom || "";
    const aliases = [entry.nom];
    const m = nom.match(/^([^(]+)\(([^)]*)\)?/);
    let primary = nom.trim();
    if (m) {
      primary = m[1].trim();
      aliases.push(primary);
      (m[2] || "").split(/[,/]/).forEach(a => {
        const t = a.replace(/^alias\s*:\s*/i, "").trim();
        if (t) aliases.push(t);
      });
    } else {
      aliases.push(primary);
      const colonIdx = primary.indexOf(" : ");
      if (colonIdx > 0) aliases.push(primary.slice(0, colonIdx).trim());
    }
    // noms de vaisseaux de type "X Mai" sont souvent cités dans le texte sans le "Mai" (ex: "le Yang Qiao amène...")
    const stem = primary.replace(/\s+Mai$/i, "").trim();
    if (stem && stem !== primary) aliases.push(stem);
    return [...new Set(aliases.filter(Boolean))].sort((a, b) => b.length - a.length);
  },

  mask(text, entry) {
    let out = text;
    const placeholder = entry.kind === "niveau" ? "[ce niveau]" : entry.kind === "vaisseau" ? "[ce vaisseau/cette confluence]" : "[ce principe]";
    this.aliasesFor(entry).forEach(alias => {
      if (alias.length < 3) return;
      const esc = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(new RegExp(esc, "gi"), placeholder);
    });
    return out;
  },

  pickSnippet(entry) {
    const d = entry.detail;
    const candidates = (entry.kind === "sterman" || entry.kind === "yuen")
      ? [d.principe_pratiquable].filter(Boolean)
      : [d.signature_emotionnelle, d.description_generale].filter(Boolean);
    if (!candidates.length) return null;
    const text = candidates[Math.floor(Math.random() * candidates.length)];
    const sentences = text.split(/(?<=[.!?])\s+/).slice(0, 3).join(" ");
    return this.mask(sentences, entry);
  },

  buildIdentifyQuestion() {
    const candidates = this.pool.filter(e => e.detail.signature_emotionnelle || e.detail.description_generale || e.detail.principe_pratiquable);
    if (!candidates.length) return null;
    const target = candidates[Math.floor(Math.random() * candidates.length)];
    const snippet = this.pickSnippet(target);
    if (!snippet) return null;
    let distractors = shuffleArray(this.pool.filter(p => p.kind === target.kind && p.id !== target.id)).slice(0, 3);
    if (distractors.length < 3) {
      const chosenIds = new Set([target.id, ...distractors.map(d => d.id)]);
      const extra = shuffleArray(this.pool.filter(p => !chosenIds.has(p.id))).slice(0, 3 - distractors.length);
      distractors = distractors.concat(extra);
    }
    const options = shuffleArray([target, ...distractors]).map(o => ({ id: o.id, label: o.nom }));
    const promptLabel = (target.kind === "sterman" || target.kind === "yuen") ? "Quel principe clinique correspond à cet énoncé" : "Quel niveau de latence / vaisseau / confluence correspond à cette description";
    return {
      type: "identify",
      prompt: `${promptLabel} ?\n\n« ${snippet} »`,
      options,
      correctId: target.id,
      sourceLabel: (target.detail.source && target.detail.source.livre) || "",
      target
    };
  },

  buildMaintenirLibererQuestion() {
    const candidates = this.pool.filter(e => e.kind === "niveau" && e.detail.decision_liberer_vs_maintenir &&
      e.detail.decision_liberer_vs_maintenir.technique_maintenir && e.detail.decision_liberer_vs_maintenir.technique_liberer);
    if (!candidates.length) return null;
    const target = candidates[Math.floor(Math.random() * candidates.length)];
    const dec = target.detail.decision_liberer_vs_maintenir;
    const isMaintenir = Math.random() < 0.5;
    const rawText = isMaintenir ? dec.technique_maintenir : dec.technique_liberer;
    const sentences = rawText.split(/(?<=[.!?])\s+/).slice(0, 2).join(" ");
    return {
      type: "maintenir_liberer",
      prompt: `Niveau : ${target.detail.nom}\n\nCette technique s'applique-t-elle quand on doit MAINTENIR ou LIBÉRER la latence ?\n\n« ${sentences} »`,
      options: [{ id: "maintenir", label: "Maintenir" }, { id: "liberer", label: "Libérer" }],
      correctId: isMaintenir ? "maintenir" : "liberer",
      target,
      criteriaText: dec.critere
    };
  },

  buildContexteApplicationQuestion() {
    const candidates = this.pool.filter(e => (e.kind === "sterman" || e.kind === "yuen") && e.detail.contexte_utilisation && e.detail.instructions_mise_en_pratique);
    if (!candidates.length) return null;
    const target = candidates[Math.floor(Math.random() * candidates.length)];
    const isContexte = Math.random() < 0.5;
    const rawText = isContexte ? target.detail.contexte_utilisation : target.detail.instructions_mise_en_pratique;
    const sentences = this.mask(rawText.split(/(?<=[.!?])\s+/).slice(0, 2).join(" "), target);
    return {
      type: "contexte_application",
      prompt: `Principe : ${target.detail.nom}\n\nCe texte décrit-il le CONTEXTE d'utilisation (quand s'en servir) ou les INSTRUCTIONS de mise en pratique (comment l'appliquer) ?\n\n« ${sentences} »`,
      options: [{ id: "contexte", label: "Contexte d'utilisation" }, { id: "application", label: "Instructions de mise en pratique" }],
      correctId: isContexte ? "contexte" : "application",
      target,
      criteriaText: null
    };
  },

  // Teste le contenu clinique lui-même plutôt que la forme d'un paragraphe : à partir d'une
  // indication de point (sans son code ni son nom), il faut retrouver à quel niveau/vaisseau
  // ce point appartient — nécessite de connaître le sens clinique, pas juste reconnaître un style de texte.
  buildPointOriginQuestion() {
    const candidates = this.pool.filter(e => (e.kind === "niveau" || e.kind === "vaisseau") &&
      Array.isArray(e.detail.points_ou_structures_cles || e.detail.points_cles) &&
      (e.detail.points_ou_structures_cles || e.detail.points_cles).length);
    if (!candidates.length) return null;
    const target = candidates[Math.floor(Math.random() * candidates.length)];
    const pointsArr = target.detail.points_ou_structures_cles || target.detail.points_cles;
    const rawPoint = pointsArr[Math.floor(Math.random() * pointsArr.length)];
    const idx = rawPoint.indexOf(":");
    if (idx < 0) return null;
    const indicationRaw = rawPoint.slice(idx + 1).trim();
    const sentence = this.mask(indicationRaw.split(/(?<=[.!?;])\s+/).slice(0, 2).join(" "), target);
    if (!sentence) return null;
    let distractors = shuffleArray(this.pool.filter(p => p.kind === target.kind && p.id !== target.id)).slice(0, 3);
    if (distractors.length < 3) {
      const chosenIds = new Set([target.id, ...distractors.map(d => d.id)]);
      const extra = shuffleArray(this.pool.filter(p => p.kind === target.kind && !chosenIds.has(p.id)));
      distractors = distractors.concat(extra).slice(0, 3);
    }
    if (!distractors.length) return null;
    const options = shuffleArray([target, ...distractors]).map(o => ({ id: o.id, label: o.nom }));
    const label = target.kind === "niveau" ? "niveau de latence" : "vaisseau/confluence";
    return {
      type: "point_origin",
      prompt: `Ce point et son sens clinique appartiennent à quel ${label} ?\n\n« ${sentence} »`,
      options,
      correctId: target.id,
      target,
      sourceLabel: (target.detail.source && target.detail.source.livre) || ""
    };
  },

  async nextQuestion() {
    const quizEl = document.getElementById("tut-quiz");
    quizEl.innerHTML = `<p class="muted">Chargement...</p>`;
    await this.ensureLoaded();
    if (!this.pool.length) { quizEl.innerHTML = `<p class="muted">Base Réf. Psy pas encore prête.</p>`; return; }
    const r = Math.random();
    let q = r < 0.30 ? this.buildIdentifyQuestion()
      : r < 0.50 ? this.buildMaintenirLibererQuestion()
      : r < 0.85 ? this.buildPointOriginQuestion()
      : this.buildContexteApplicationQuestion();
    if (!q) q = this.buildPointOriginQuestion() || this.buildIdentifyQuestion() || this.buildMaintenirLibererQuestion() || this.buildContexteApplicationQuestion();
    if (!q) { quizEl.innerHTML = `<p class="muted">Pas assez de contenu vérifié pour générer une question.</p>`; return; }
    this.history.push(q);
    this.historyIndex = this.history.length - 1;
    this.current = q;
    this.persist();
    this.render(q);
  },

  goTo(index) {
    if (index < 0 || index >= this.history.length) return;
    this.historyIndex = index;
    this.current = this.history[index];
    this.render(this.current);
  },

  goPrev() { this.goTo(this.historyIndex - 1); },
  goNext() { this.goTo(this.historyIndex + 1); },

  render(q) {
    const quizEl = document.getElementById("tut-quiz");
    const isLatest = this.historyIndex === this.history.length - 1;
    const optsHtml = q.options.map(o => `<button type="button" class="tut-option" data-id="${escapeHtml(o.id)}">${escapeHtml(o.label)}</button>`).join("");
    quizEl.innerHTML = `
      <div class="tut-nav">
        <button type="button" id="tut-prev" ${this.historyIndex <= 0 ? "disabled" : ""}>◀ Précédente</button>
        <span class="muted">Question ${this.historyIndex + 1} / ${this.history.length}</span>
        <button type="button" id="tut-next-inline" ${isLatest ? "disabled" : ""}>Suivante ▶</button>
      </div>
      <div class="tut-prompt">${escapeHtml(q.prompt).replace(/\n/g, "<br>")}</div>
      <div class="tut-options">${optsHtml}</div>
      <div id="tut-feedback"></div>
    `;
    document.getElementById("tut-prev").addEventListener("click", () => this.goPrev());
    document.getElementById("tut-next-inline").addEventListener("click", () => this.goNext());
    quizEl.querySelectorAll(".tut-option").forEach(btn => {
      if (!q.answered) btn.addEventListener("click", () => this.answer(btn.dataset.id));
    });
    if (q.answered) this.showFeedback(q);
  },

  answer(chosenId) {
    const q = this.current;
    if (!q || q.answered) return;
    q.answered = true;
    q.chosenId = chosenId;
    q.wasCorrect = chosenId === q.correctId;
    this.score.total++;
    if (q.wasCorrect) this.score.correct++;
    document.getElementById("tut-score").textContent = `Score : ${this.score.correct}/${this.score.total}`;
    this.persist();
    this.showFeedback(q);
  },

  showFeedback(q) {
    document.querySelectorAll(".tut-option").forEach(btn => {
      btn.disabled = true;
      if (btn.dataset.id === q.correctId) btn.classList.add("tut-correct");
      else if (btn.dataset.id === q.chosenId) btn.classList.add("tut-wrong");
    });
    const fb = document.getElementById("tut-feedback");
    let extra = "";
    if (q.type === "identify") {
      extra = `<p class="muted">Réponse : ${escapeHtml(q.target.nom)} — source : ${escapeHtml(q.sourceLabel)}</p>`;
    } else if (q.type === "maintenir_liberer" && q.criteriaText) {
      extra = `<h4 class="sec-sub">Critère de décision (texte source)</h4><div class="tcm-text">${formatTcmText(q.criteriaText)}</div>`;
    } else if (q.type === "contexte_application") {
      const src = q.target.detail.source && q.target.detail.source.livre;
      extra = `<p class="muted">Principe : ${escapeHtml(q.target.nom)}${src ? " — source : " + escapeHtml(src) : ""}</p>`;
    } else if (q.type === "point_origin") {
      extra = `<p class="muted">Réponse : ${escapeHtml(q.target.nom)}${q.sourceLabel ? " — source : " + escapeHtml(q.sourceLabel) : ""}</p>`;
    }
    fb.innerHTML = `<p class="${q.wasCorrect ? "tut-feedback-ok" : "tut-feedback-ko"}">${q.wasCorrect ? "✅ Correct !" : "❌ Pas la bonne réponse."}</p>${extra}`;
  }
};

document.getElementById("tut-next").addEventListener("click", () => Tuteur.nextQuestion());
document.querySelector('.tab-btn[data-tab="tuteur"]').addEventListener("click", () => {
  if (!Tuteur.current && Tuteur.loadPersisted()) {
    document.getElementById("tut-score").textContent = `Score : ${Tuteur.score.correct}/${Tuteur.score.total}`;
    Tuteur.render(Tuteur.current);
  }
});

/* ============================= Syndromes ============================= */
const Syndromes = {
  entries: [], // {id, domaine, nom, sousLabel, chemin}
  activeDomaine: null,
  _ouverts: new Set(),
  _tout: false,
  domaineLabels: { organes: "Organes", externes: "Externes", qi_sang_liquides: "Qi / Sang / Liquides", canaux: "Canaux", merveilleux_vaisseaux: "Merveilleux vaisseaux" },
  rawIndexByDomaine: {},
  _deepIndexed: false,
  _deepIndexing: false,

  // lit le texte de toutes les fiches pour la recherche ; un seul passage à la fois (les appels suivants attendent le même), les fiches non lues sont retentées à l'appel suivant
  ensureDeepIndexed() {
    if (this._deepIndexed || !this.entries.length) return Promise.resolve();
    if (!this._deepP) {
      this._deepIndexing = true;
      this._deepP = (async () => {
        await Promise.all(this.entries.filter(e => e._searchText === undefined).map(async e => {
          try {
            const d = await Store.readJSON(`syndromes/${e.domaine}/${e.chemin}`);
            e._searchText = flattenDetailText(d);
          } catch (err) { /* fiche indisponible pour l'instant */ }
        }));
        this._deepIndexing = false;
        if (this.entries.some(e => e._searchText === undefined)) this._deepP = null; else this._deepIndexed = true;
        const champ = document.getElementById("syn-search");
        if (champ && champ.value.trim()) this.applyFilters();       // une recherche déjà saisie profite de l'index complet
      })();
    }
    return this._deepP;
  },

  async loadDomaine(domaine, relPath) {
    try {
      const arr = await Store.readJSON(relPath);
      this.rawIndexByDomaine[domaine] = arr;
      return arr.map(e => ({
        id: e.id,
        domaine,
        nom: e.nom_syndrome || e.id,
        chemin: e.chemin || e.chemin_relatif,
        sousLabel: e.organe || e.niveau_ou_couche || e.sous_categorie || e.vaisseau || ""
      }));
    } catch (e) { return []; }
  },

  async load() {
    const [organes, externes, qsl, canaux, mv] = await Promise.all([
      this.loadDomaine("organes", "syndromes/organes/index.json"),
      this.loadDomaine("externes", "syndromes/externes/index.json"),
      this.loadDomaine("qi_sang_liquides", "syndromes/qi_sang_liquides/index.json"),
      this.loadDomaine("canaux", "syndromes/canaux/index.json"),
      this.loadDomaine("merveilleux_vaisseaux", "syndromes/merveilleux_vaisseaux/index.json")
    ]);
    this.entries = [...organes, ...externes, ...qsl, ...canaux, ...mv];
    // commentaires que tu rattaches à une ligne d'un tableau de canal (explication tirée des cours sur les points) : facultatifs
    try { this._comm = await Store.readJSON("syndromes/canaux/commentaires_lignes.json"); } catch (e) { this._comm = {}; }
    if (this.entries.length === 0) {
      document.getElementById("syn-list").innerHTML = `<li class="muted">Base pas encore prête — l'extraction tourne peut-être encore en tâche de fond.</li>`;
      return;
    }
    this.renderGroups();
    this.renderList(this.entries);
  },

  renderGroups() {
    const el = document.getElementById("syn-groups");
    el.innerHTML = "";
    const mk = (label, domaine) => {
      const chip = document.createElement("button");
      chip.className = "cat-chip" + (this.activeDomaine === domaine ? " active" : "");
      chip.textContent = label;
      chip.addEventListener("click", () => { this.activeDomaine = domaine; this.renderGroups(); this.applyFilters(); });
      return chip;
    };
    el.appendChild(mk("Tous (" + this.entries.length + ")", null));
    Object.entries(this.domaineLabels).forEach(([id, label]) => {
      el.appendChild(mk(label + " (" + this.entries.filter(e => e.domaine === id).length + ")", id));
    });
    if (this.activeDomaine === null) el.firstChild.classList.add("active");
  },

  applyFilters() {
    document.getElementById("syn-search").dispatchEvent(new Event("input"));
  },

  search(query) {
    let pool = this.entries;
    if (this.activeDomaine) pool = pool.filter(e => e.domaine === this.activeDomaine);
    const q = dsNorm((query || "").trim());
    if (!q) return pool;
    // nom, sous-titre, puis texte complet de la fiche (signes, mécanismes, traitement…) une fois les fiches indexées
    return pool.filter(e => dsNorm(e.nom).includes(q) || dsNorm(e.sousLabel).includes(q) || this.texteNorm(e).includes(q));
  },

  // texte complet de la fiche, normalisé une seule fois (sans accents, minuscules)
  texteNorm(e) {
    if (!e._searchText) return "";
    if (e._searchNormSrc !== e._searchText) { e._searchNorm = dsNorm(e._searchText); e._searchNormSrc = e._searchText; }
    return e._searchNorm;
  },

  // extrait du texte de la fiche autour du mot cherché (null si le mot est déjà dans le nom)
  extrait(e, query) {
    const q = dsNorm((query || "").trim());
    if (!q || dsNorm(e.nom).includes(q) || dsNorm(e.sousLabel).includes(q)) return null;
    const i = this.texteNorm(e).indexOf(q);
    if (i < 0) return null;
    const t = e._searchText;
    const avant = t.slice(Math.max(0, i - 35), i), mot = t.slice(i, i + q.length), apres = t.slice(i + q.length, i + q.length + 45);
    return (i > 35 ? "… " : "") + escapeHtml(avant) + '<mark class="surlignage">' + escapeHtml(mot) + "</mark>" + escapeHtml(apres) + " …";
  },

  // souligne le mot cherché dans la fiche affichée et amène la première occurrence à l'écran
  surligner(racine, query) {
    const q = dsNorm((query || "").trim());
    if (!q) return;
    const noeuds = [];
    const marche = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT);
    while (marche.nextNode()) noeuds.push(marche.currentNode);
    noeuds.forEach(n => {
      const t = n.nodeValue;
      if (!dsNorm(t).includes(q)) return;
      const frag = document.createElement("span");
      frag.innerHTML = dsMarque(t, query).replace(/<mark class="surlignage">/g, '<mark class="surlignage trouve">');
      n.replaceWith(...frag.childNodes);
    });
    const premier = racine.querySelector("mark.trouve");
    if (premier) premier.scrollIntoView({ block: "center", behavior: "smooth" });
  },

  // un canal = plusieurs sous-catégories de syndromes : canal principal, vaisseau liaison (luo), canal distinct, canal tendineux (+ grand luo pour l'Estomac et la Rate)
  SECTIONS_CANAL: [["regulier", "Canal principal"], ["luo", "Vaisseau liaison (luo)"], ["grand_luo", "Grand vaisseau liaison (grand luo)"], ["distinct", "Canal distinct"], ["tendineux", "Canal tendineux"]],
  developperCanaux(list) {
    const out = [];
    list.forEach(e => {
      if (e.domaine !== "canaux" || e._vue) { out.push(e); return; }
      this.SECTIONS_CANAL.forEach(([k, nom]) => {
        if (k === "grand_luo" && !["estomac", "rate"].includes(e.id)) return;
        const v = Object.create(e);   // hérite de la fiche du canal (texte indexé, chemin…)
        v.nom = nom; v._vue = k; v.parent = e;
        out.push(v);
      });
    });
    return out;
  },

  renderList(list, query) {
    const ul = document.getElementById("syn-list");
    const q = (query || "").trim();
    const nSyndromes = list.length;
    list = this.developperCanaux(list);
    const parDomaine = new Map();
    list.forEach(e => { if (!parDomaine.has(e.domaine)) parDomaine.set(e.domaine, []); parDomaine.get(e.domaine).push(e); });
    const groupes = [...parDomaine.entries()].map(([dom, items]) => {
      const m = new Map();
      items.forEach(e => { const k = e.sousLabel || "—"; if (!m.has(k)) m.set(k, []); m.get(k).push(e); });
      const g = { id: dom, nom: this.domaineLabels[dom] || dom, total: new Set(items.map(e => (e.parent || e).id)).size, couleur: DOM_COUL[dom] };
      // un deuxième niveau (organe, vaisseau, niveau…) seulement s'il regroupe réellement plusieurs syndromes
      if ([...m.values()].some(v => v.length > 1) && m.size > 1) g.sous = [...m.entries()].map(([k, v]) => ({ id: k, nom: k, total: v.length, items: v }));
      else g.items = items;
      return g;
    });
    barreGroupes(ul, ouvrir => { this._tout = ouvrir; if (!ouvrir) this._ouverts.clear(); this.applyFilters(); });
    listeGroupee(ul, groupes, {
      tout: !!q || !!this.activeDomaine || groupes.length < 2 || this._tout, ouverts: this._ouverts,
      item: (li, e) => {
        const ex = this.extrait(e, query);
        li.innerHTML = `<span class="fl-pinyin">${dsMarque(e.nom, q)}</span>` + (ex ? `<span class="fl-extrait">${ex}</span>` : "");
        li.addEventListener("click", () => this.showDetail(e, li));
      }
    });
    document.getElementById("syn-count").textContent = nSyndromes + " syndrome(s)";
  },

  // après l'enregistrement d'un syndrome : met à jour l'index de recherche et les listes (appelé aussi depuis les onglets de travail)
  async apresSauvegarde(entry, parsed) {
    const arr = this.rawIndexByDomaine[entry.domaine] || (this.rawIndexByDomaine[entry.domaine] = []);
    const i = arr.findIndex(x => x.id === entry.id);
    const patch = { nom_syndrome: parsed.nom_syndrome, organe: parsed.organe, niveau_ou_couche: parsed.niveau_ou_couche, sous_categorie: parsed.sous_categorie };
    if (i >= 0) Object.assign(arr[i], patch); else arr.push({ id: parsed.id || entry.id, chemin: entry.chemin, ...patch });
    await Store.writeJSON(`syndromes/${entry.domaine}/index.json`, arr);
    const eIdx = this.entries.findIndex(e => e.id === entry.id && e.domaine === entry.domaine);
    if (eIdx >= 0) Object.assign(this.entries[eIdx], { nom: parsed.nom_syndrome || entry.nom, sousLabel: parsed.organe || parsed.niveau_ou_couche || parsed.sous_categorie || "" });
    this.renderGroups();
    this.applyFilters();
  },

  async showDetail(entry, liEl) {
    document.querySelectorAll("#syn-list li").forEach(li => li.classList.remove("selected"));
    if (liEl) liEl.classList.add("selected");
    const detail = document.getElementById("syn-detail");
    detail.style.setProperty("--ombre-teinte", DOM_COUL[entry.domaine] || "var(--accent)");
    detail.innerHTML = "<p class='muted'>Chargement...</p>";
    try {
      const fiche = entry.parent || entry;   // une sous-catégorie de canal pointe vers la fiche du canal
      const d = await Store.readJSON(`syndromes/${fiche.domaine}/${fiche.chemin}`);
      detail.innerHTML = this.renderSyndrome(d, fiche.domaine, entry._vue);
      detail.prepend(Comparateur.bouton("", () => Comparateur.ajouterSyndrome(fiche)));
      if (typeof Reseau !== "undefined") detail.prepend(Reseau.bouton(() => Reseau.ajouterDiagnostic(fiche)));
      this.surligner(detail, document.getElementById("syn-search").value);
      addEditControls(detail, "syndromes/" + fiche.domaine + "/" + fiche.chemin, d, {
        onSaved: async (parsed) => { await this.apresSauvegarde(fiche, parsed); await this.showDetail(entry, liEl); }
      });
    } catch (e) {
      detail.innerHTML = `<p class="muted">Impossible de charger la fiche (${e.message}).</p>`;
    }
  },

  renderClinicalTable(rows) {
    if (!rows || !rows.length) return "";
    const body = rows.map(r => `<tr><td>${tcmHighlightInline(escapeHtml(r.symptome || ""))}</td><td>${tcmHighlightInline(escapeHtml(r.mecanisme || ""))}</td></tr>`).join("");
    return `<section><h3>Tableau clinique</h3><table><thead><tr><th>Symptôme</th><th>Mécanisme</th></tr></thead><tbody>${body}</tbody></table></section>`;
  },

  renderList_(arr, title) {
    if (!arr || !arr.length) return "";
    return `<section><h3>${title}</h3><ul class="tcm-list">${arr.map(x => `<li>${formatArrayEntry(x)}</li>`).join("")}</ul></section>`;
  },

  renderTraitement(t) {
    if (!t) return "";
    // même présentation que dans les documents : une ligne par rubrique, et pour l'acupuncture classique le circuit à gauche avec le petit tableau mains / pieds
    const estPoint = x => /^[A-Za-z]{1,3}\s?\d{1,2}$/.test(String(x).trim());
    const pt = x => estPoint(x) ? `<a href="#" class="circ-ptlien" data-pt-fiche="${escapeHtml(String(x).trim())}" title="Ouvrir la fiche du point">${escapeHtml(x)}</a>` : tcmHighlightInline(escapeHtml(x));
    const ligne = (lib, corps) => `<div class="aj-row"><div class="aj-lab">${lib}</div><div class="aj-val">${corps}</div></div>`;
    const acZangFu = (t.acupuncture_zang_fu && t.acupuncture_zang_fu.length)
      ? ligne("Acupuncture des zàng fǔ", t.acupuncture_zang_fu.map(x => `<p class="aj-ligne">${tcmHighlightInline(escapeHtml(x))}</p>`).join("")) : "";
    const acClassique = (t.acupuncture_classique && t.acupuncture_classique.length)
      ? ligne("Acupuncture classique", t.acupuncture_classique.map(c => {
          const grille = (c.groupes || []).map(g => {
            const l = Array.isArray(g) ? g : [g];
            return `<div class="aj-case">${l.map(x => `<div>${pt(x)}</div>`).join("")}</div>`;
          }).join("");
          return `<div class="aj-res"><div class="aj-circ"><span data-couple="${escapeHtml(c.couple_canaux || "")}">${escapeHtml(c.couple_canaux || "")}</span></div><div class="aj-grille">${grille}</div></div>` +
            (c.pour_toutes_situations_associe ? `<p class="aj-pied"><span class="muted">Pour toutes les situations, avec ce circuit :</span> ${escapeHtml(c.pour_toutes_situations_associe)}</p>` : "");
        }).join("")) : "";
    const commun = (t.pour_toutes_situations && t.pour_toutes_situations.length)
      ? ligne("Pour toutes les situations", `<p class="aj-ligne aj-centre">${tcmHighlightInline(escapeHtml(t.pour_toutes_situations.join(", ")))}</p>`) : "";
    const pharma = (t.pharmacopee && t.pharmacopee.length)
      ? `<h4 class="sec-sub">Pharmacopée</h4><ul class="tcm-list">${t.pharmacopee.map(p => `<li><span class="tcm-formule">${escapeHtml(p.nom_pinyin || "")}</span>${p.nom_fr ? " — " + escapeHtml(p.nom_fr) : ""}</li>`).join("")}</ul>` : "";
    const tab = acZangFu + acClassique + commun;
    if (!tab && !pharma) return "";
    return `<section class="psy-decision"><h3>Traitement${t.principe ? " — " + escapeHtml(t.principe) : ""}</h3>${tab ? `<div class="aj-tab">${tab}</div>` : ""}${pharma}</section>`;
  },

  renderPointsSourced(list) {
    if (!list || !list.length) return "";
    return `<ul class="tcm-list">${list.map(p => {
      const label = [p.groupe, p.points].filter(Boolean).join(" — ");
      const src = p.source_precise ? `<span class="muted"> — source : ${escapeHtml(p.source_precise)}</span>` : "";
      return `<li><strong>${escapeHtml(label)}</strong> — ${tcmHighlightInline(escapeHtml(p.justification || ""))}${src}</li>`;
    }).join("")}</ul>`;
  },

  renderFormulesSourced(list) {
    if (!list || !list.length) return "";
    return `<ul class="tcm-list">${list.map(p => {
      const src = p.source_precise ? `<span class="muted"> — source : ${escapeHtml(p.source_precise)}</span>` : "";
      return `<li><span class="tcm-formule">${escapeHtml(p.nom_pinyin || "")}</span> — ${tcmHighlightInline(escapeHtml(p.justification || ""))}${src}</li>`;
    }).join("")}</ul>`;
  },

  renderTraitementSynthese(t) {
    if (!t) return "";
    const synthese = t.synthese_des_points && t.synthese_des_points.length
      ? `<h4 class="sec-sub">Synthèse des points</h4>${this.renderPointsSourced(t.synthese_des_points)}` : "";
    const baseJeu = t.base_jeu && t.base_jeu.length
      ? `<h4 class="sec-sub">Base Jeu (points des canaux)</h4>${this.renderPointsSourced(t.base_jeu)}` : "";
    const reseau = t.reseau_wang_ju_yi && t.reseau_wang_ju_yi.length
      ? `<h4 class="sec-sub">Réseau (Wang Ju Yi)</h4>${this.renderPointsSourced(t.reseau_wang_ju_yi)}` : "";
    const maciocia = t.maciocia && t.maciocia.length
      ? `<h4 class="sec-sub">Maciocia</h4>${this.renderPointsSourced(t.maciocia)}` : "";
    const pharma = t.pharmacopee_classique && t.pharmacopee_classique.length
      ? `<h4 class="sec-sub">Pharmacopée classique</h4>${this.renderFormulesSourced(t.pharmacopee_classique)}` : "";
    if (!synthese && !baseJeu && !reseau && !maciocia && !pharma) return "";
    const verif = (t.a_verifier && t.a_verifier.length)
      ? t.a_verifier.map(v => `<span class="tag-verifier">⚠ ${escapeHtml(v)}</span>`).join("") : "";
    return `<section class="psy-decision syn-synthese"><h3>Propositions de traitement (plusieurs sources, gardées séparées)${t.principe ? " — " + escapeHtml(t.principe) : ""}</h3>
      <p class="muted"><em>${escapeHtml(t.avertissement || "Chaque proposition est indépendante et indique précisément d'où elle vient — à valider avant usage clinique ou d'examen.")}</em></p>
      ${synthese}${baseJeu}${reseau}${maciocia}${pharma}${verif}</section>`;
  },

  // traitements propres à un signe (ex. apnées du sommeil) : substances et points Tung, rangés sous le tableau des propositions
  renderComplements(liste) {
    if (!liste || !liste.length) return "";
    return liste.map(b => `<section class="psy-decision"><h3>${escapeHtml(b.titre || "Compléments")} : traitement</h3><ul class="tcm-list">` +
      ((b.pharmacopee || []).length ? `<li><strong>Pharmacopée</strong> : ${b.pharmacopee.map(s => SubstanceNature.nomTexte(s)).join(" + ")}</li>` : "") +
      (b.points || []).map(p => `<li><strong>Acupuncture Tung</strong> : <a href="#" class="circ-ptlien" data-pt-fiche="${escapeHtml(p.nom)}" title="Ouvrir la fiche de ${escapeHtml(p.nom)}">${escapeHtml(p.nom)}</a>${p.note ? " " + escapeHtml(p.note) : ""}</li>`).join("") +
      `</ul></section>`).join("");
  },

  /* ---- Canaux : fiche issue du carnet « Syndromes des canaux » (régulier, luo + shen, tendineux) ---- */
  signeGras(l) {
    const hl = t => tcmHighlightInline(escapeHtml(t));
    const texte = l.symptome || "";
    if (l.cle) return `<strong>${hl(texte)}</strong>`;
    let reste = texte, html = "";
    (l.gras || []).forEach(f => {
      const i = reste.indexOf(f);
      if (i < 0) return;
      html += hl(reste.slice(0, i)) + `<strong>${hl(f)}</strong>`;
      reste = reste.slice(i + f.length);
    });
    return html + hl(reste);
  },

  // commentaires rattachés à une ligne (fichier syndromes/canaux/commentaires_lignes.json) : { canal: [{ section, symptome (début de la ligne), commentaire, points, source }] }
  commentairesDe(ctx, l) {
    if (!ctx || !this._comm) return "";
    return (this._comm[ctx.canal] || []).filter(c => c.section === ctx.section && String(l.symptome || "").startsWith(c.symptome)).map(c =>
      `<div class="syn-comm"><span class="syn-comm-t">Cours</span> ${tcmHighlightInline(escapeHtml(c.commentaire))}${(c.points || []).map(p => ` <a href="#" class="circ-ptlien" data-pt-fiche="${escapeHtml(p)}" title="Ouvrir la fiche de ${escapeHtml(p)}">${escapeHtml(p)}</a>`).join("")}${c.source ? ` <span class="muted">(${escapeHtml(c.source)})</span>` : ""}</div>`).join("");
  },

  tableCanal(lignes, ctx) {
    if (!lignes || !lignes.length) return "";
    const corps = lignes.map(l => `<tr${l.generique ? ' class="syn-generique"' : ""}><td>${this.signeGras(l)}${l.generique ? ` <span class="tag-gen" title="Signe générique : il décrit le trajet du canal, pas un syndrome précis">trajet</span>` : ""}</td>` +
      `<td>${tcmHighlightInline(escapeHtml(l.mecanisme || "")).replace(/\n/g, "<br>")}${this.commentairesDe(ctx, l)}</td></tr>`).join("");
    return `<table><thead><tr><th>Symptôme</th><th>Mécanisme pathologique</th></tr></thead><tbody>${corps}</tbody></table>`;
  },

  renderShen(s) {
    if (!s) return "";
    const patho = (s.pathologique || []).map(p => `<p>${tcmHighlightInline(escapeHtml(p))}</p>`).join("");
    const pv = (s.plenitude ? `<p><strong>Plénitude</strong> : ${tcmHighlightInline(escapeHtml(s.plenitude))}</p>` : "") +
      (s.vide ? `<p><strong>Vide</strong> : ${tcmHighlightInline(escapeHtml(s.vide))}</p>` : "");
    return `<table class="syn-shen"><thead><tr><th>Canal luo sain (shen)</th><th>Canal luo pathologique (shen)</th></tr></thead>` +
      `<tbody><tr><td>${tcmHighlightInline(escapeHtml(s.sain || ""))}</td><td>${patho}${pv}</td></tr></tbody></table>`;
  },

  renderTraitementCanal(sec) {
    const cases = ((sec.acupuncture_classique || {}).cases || []).flat().filter(Boolean);
    const toutes = (sec.pour_toutes_situations || []).filter(Boolean);
    if (!cases.length && !toutes.length) return "";
    return `<div class="syn-trait">${cases.length ? `<p><strong>Acupuncture classique</strong> : ${escapeHtml(cases.join(" · "))}</p>` : ""}` +
      `${toutes.length ? `<p><strong>Pour toutes les situations</strong> : ${escapeHtml(toutes.join(" · "))}</p>` : ""}</div>`;
  },

  // sections d'une fiche de canal (regulier, luo, grand_luo, tendineux) dont une ligne correspond à l'un des signes cochés
  sectionsPourSignes(d, cles) {
    return ["regulier", "luo", "grand_luo", "tendineux"].filter(k => ((d[k] || {}).lignes || []).some(l => {
      if (l.generique || !l.symptome) return false;
      const [txt] = dsSplitSigns(l.symptome);
      return txt && cles.has(dsNormalizeKey(txt));
    }));
  },

  renderCanal(d, vue) {
    const noms = { regulier: "Canal régulier", luo: "Vaisseau liaison (luo)", grand_luo: "Grand vaisseau liaison (grand luo)", distinct: "Canal distinct", tendineux: "Canal tendineux" };
    const sections = ["regulier", "luo", "grand_luo", "distinct", "tendineux"].filter(k => (!vue || k === vue) && d[k] && (d[k].lignes || d[k].shen)).map(k => {
      const sec = d[k];
      if (k === "distinct" && !(sec.lignes || []).length) {
        return `<section class="syn-canal-section" data-section="distinct"><h3>${noms[k]} <span class="muted">(jīng bié)</span></h3><p class="muted">Pas encore de tableau pour ce canal distinct dans ton livret.</p></section>`;
      }
      // plan en texte du trajet (arbre : zones, points, croisements) ; à défaut, la description en texte
      const trajet = (sec.plan && sec.plan.length)
        ? `<details class="syn-trajet"${vue ? " open" : ""}><summary>Plan du trajet</summary><pre class="syn-plan">${escapeHtml(sec.plan.join("\n"))}</pre>` +
          `<p class="muted syn-plan-leg">○ zone · ● point · ◉ point de croisement (↔ canaux) · ▲ yáng / ▼ yīn (vaisseaux extraordinaires) · * selon certain·es auteur·ices · [ ] organe interne</p></details>`
        : (sec.trajet && sec.trajet.length)
          ? `<details class="syn-trajet"><summary>${escapeHtml(sec.trajet_titre || "Trajet")}</summary><ul class="tcm-list">${sec.trajet.map(t => `<li>${tcmHighlightInline(escapeHtml(t))}</li>`).join("")}</ul></details>` : "";
      return `<section class="syn-canal-section" data-section="${k}"><h3>${noms[k]} <span class="muted">${escapeHtml((sec.titre || "").replace(/^[^(]*/, ""))}</span></h3>` +
        `${trajet}${this.tableCanal(sec.lignes, { canal: d.id, section: k })}${this.renderShen(sec.shen)}${this.renderTraitementCanal(sec)}</section>`;
    }).join("");
    const gen = (d.signes_de_trajet && d.signes_de_trajet.length)
      ? `<p class="muted">Signes génériques de trajet (non discriminants, exclus du diagnostic par signes) : ${d.signes_de_trajet.map(s => escapeHtml(s.symptome)).join(" ; ")}</p>` : "";
    return `<h2>${escapeHtml(d.nom_syndrome || d.id)}</h2>` +
      `<p class="muted">${escapeHtml(d.hanzi || "")} · ${escapeHtml(d.pinyin || "")}</p>${sections}${gen}`;
  },

  /* ---- Merveilleux vaisseaux : une rubrique du tableau validé (symptômes, mécanisme, références) ---- */
  PINYIN_OUVERTURES: { Rt4: "gōng sūn", EC6: "nèi guān", IG3: "hòu xī", V62: "shēn mài", TF5: "wài guān", VB41: "zú lín qì", P7: "liè quē", Rn6: "zhào hǎi" },

  // traitement d'une fiche de merveilleux vaisseau : son point d'ouverture et le point couplé (table commune avec les circuits)
  renderOuverture(vaisseau) {
    if (typeof Circuits === "undefined") return "";
    const nom = String(vaisseau || "").normalize("NFC").toLowerCase();
    const cle = Object.keys(Circuits.OUVERTURES).find(k => Circuits.OUVERTURES[k][0] === nom);
    if (!cle) return "";
    const [, couple] = Circuits.OUVERTURES[cle];
    const [, autre, point] = couple.match(/^(.*) \((.*)\)$/);
    const lien = p => `<a href="#" class="circ-ptlien" data-pt-fiche="${escapeHtml(p)}" title="Ouvrir la fiche de ${escapeHtml(p)}">${escapeHtml(p)}</a> (${this.PINYIN_OUVERTURES[p.replace(" ", "")]})`;
    return `<section class="psy-decision"><h3>Traitement : points d'ouverture et couplé</h3><ul class="tcm-list">` +
      `<li><strong>Point d'ouverture</strong> : ${lien(cle.replace(/(\d)/, " $1"))}</li>` +
      `<li><strong>Point couplé</strong> : ${lien(point)}, qui ouvre le ${escapeHtml(autre)}</li></ul></section>`;
  },

  // fiche de synthèse d'un vaisseau : une suite de rubriques (texte, liste ou tableau)
  renderSyntheseVaisseau(d) {
    const t = x => tcmHighlightInline(escapeHtml(x || "")).replace(/\n/g, "<br>");
    const corps = s => s.type === "texte" ? `<p>${t(s.texte)}</p>`
      : s.type === "liste" ? `<ul class="tcm-list">${s.items.map(i => `<li>${t(i)}</li>`).join("")}</ul>`
      : `<div class="sx-defile"><table><thead><tr>${s.colonnes.map(c => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead><tbody>${s.lignes.map(l => `<tr>${l.map(c => `<td>${t(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    return `<h2>${escapeHtml(d.nom_syndrome || d.id)}</h2>` +
      `<p class="muted">${escapeHtml(d.pinyin || "")}</p>` +
      d.sections.map(s => `<section><h3>${escapeHtml(s.titre)}</h3>${corps(s)}</section>`).join("") +
      `<p class="muted">Source : ${escapeHtml((d.source && d.source.fichier) || "?")}</p>`;
  },

  renderMerveilleux(d) {
    if (d.sections) return this.renderSyntheseVaisseau(d);
    const lignes = (d.tableau_clinique || []).map(l => `<tr><td>${tcmHighlightInline(escapeHtml(l.symptome || ""))}</td></tr>`).join("");
    const plan = d.plan ? ` <span class="tag-gen" title="Plan : classique (textes classiques), psycho-émotionnel (Farrell) ou mixte">${escapeHtml(d.plan)}</span>` : "";
    const leg = d.source && d.source.legende ? Object.entries(d.source.legende).map(([k, v]) => `<strong>${escapeHtml(k)}</strong> : ${escapeHtml(v)}`).join("<br>") : "";
    const verif = (d.a_verifier && d.a_verifier.length) ? `<section><h3>À vérifier contre la source</h3>${d.a_verifier.map(v => `<span class="tag-verifier">⚠ ${escapeHtml(v)}</span>`).join("")}</section>` : "";
    return `<h2>${escapeHtml(d.nom_syndrome || d.id)}</h2>` +
      `<p class="muted"><strong>${escapeHtml(d.vaisseau || "")}</strong>${d.titre_vaisseau ? " — " + escapeHtml(d.titre_vaisseau) : ""}${plan}</p>` +
      (d.image_fonction ? `<p class="muted">Image / fonction : ${escapeHtml(d.image_fonction)}</p>` : "") +
      `<section><h3>Symptômes</h3><table><thead><tr><th>Symptôme</th></tr></thead><tbody>${lignes}</tbody></table></section>` +
      (d.mecanisme_pathologique ? `<section><h3>Mécanisme pathologique</h3><div class="tcm-text">${formatTcmText(d.mecanisme_pathologique)}</div></section>` : "") +
      this.renderOuverture(d.vaisseau_court) +
      (d.references ? `<p class="muted">Références : ${escapeHtml(d.references)}</p>` : "") +
      verif +
      `<details class="syn-legende"><summary>Source et sigles des références</summary><p class="muted">${leg}</p></details>`;
  },

  renderSyndrome(d, domaine, vue) {
    if (domaine === "merveilleux_vaisseaux") return this.renderMerveilleux(d);
    if (domaine === "canaux") {
      const v = (d.a_verifier && d.a_verifier.length) ? `<section><h3>À vérifier contre la source</h3>${d.a_verifier.map(x => `<span class="tag-verifier">⚠ ${escapeHtml(x)}</span>`).join("")}</section>` : "";
      return this.renderCanal(d, vue) + v + `<p class="muted">Source : ${escapeHtml((d.source && d.source.fichier) || "?")}</p>`;
    }
    const verif = (d.a_verifier && d.a_verifier.length)
      ? `<section><h3>À vérifier contre la source</h3>${d.a_verifier.map(v => `<span class="tag-verifier">⚠ ${escapeHtml(v)}</span>`).join("")}</section>`
      : "";
    let subtitle = "";
    let clinicalTable = "";
    let mecanismeParagraphe = "";
    if (domaine === "organes") {
      subtitle = `${escapeHtml(d.organe || "")} · ${escapeHtml(d.categorie || "")}`;
      clinicalTable = this.renderClinicalTable(d.tableau_clinique);
    } else if (domaine === "qi_sang_liquides") {
      subtitle = `${escapeHtml(d.categorie_generale || "")} · ${escapeHtml(d.sous_categorie || "")}`;
      clinicalTable = this.renderClinicalTable(d.tableau_clinique);
    } else if (domaine === "externes") {
      subtitle = `${escapeHtml(d.systeme_diagnostique || "")} · ${escapeHtml(d.niveau_ou_couche || "")}${d.sous_categorie ? " · " + escapeHtml(d.sous_categorie) : ""}`;
      clinicalTable = this.renderList_(d.symptomes, "Symptômes");
      mecanismeParagraphe = d.mecanisme ? `<section><h3>Mécanisme</h3><div class="tcm-text">${formatTcmText(d.mecanisme)}</div></section>` : "";
    }
    return `
      <h2>${escapeHtml(d.nom_syndrome || d.id)}</h2>
      <p class="muted">${subtitle}${d.pinyin ? " · " + escapeHtml(d.pinyin) : ""}</p>
      ${clinicalTable}
      ${mecanismeParagraphe}
      ${this.renderList_(d.causes, "Causes")}
      ${this.renderList_(d.exemples_cliniques, "Exemples cliniques")}
      ${d.correspondances_organes ? `<section><h3>Correspondances des organes</h3><div class="tcm-text">${formatTcmText(d.correspondances_organes)}</div></section>` : ""}
      ${this.renderTraitement(d.traitement)}
      ${this.renderTraitementSynthese(d.propositions_traitement)}
      ${this.renderComplements(d.complements)}
      ${verif}
      <p class="muted">Source : ${escapeHtml((d.source && d.source.livre) || "?")}</p>
    `;
  }
};

document.getElementById("syn-search").addEventListener("input", (e) => Syndromes.renderList(Syndromes.search(e.target.value), e.target.value));
Syndromes.load().then(() => Syndromes.ensureDeepIndexed());

/* ============================= Diagnostic par signes (pourcentage) ============================= */
function dsSplitSigns(rawText) {
  // Tried splitting on commas/semicolons to get atomic signs, but French clinical prose
  // uses commas both to separate distinct signs AND to list adjectives modifying one
  // shared noun ("selles molles, pâteuses") — no reliable mechanical rule tells these
  // apart, and the false splits (orphan adjectives) weren't worth it. Each documented
  // "symptome" entry is now kept whole, exactly as written in the source.
  const s = rawText.trim().replace(/^[-•]\s*/, "").replace(/[.\s]+$/, "").replace(/\.{2,}$/, "");
  return s.length > 1 ? [s] : [];
}

function dsNormalizeKey(s) {
  // Grouping key only (never used for display) — lowercases and strips a simple
  // trailing French plural "s" so "Insomnie" and "Insomnies" merge into one clickable sign.
  let t = s.trim().toLowerCase();
  if (t.length > 4 && t.endsWith("s") && !t.endsWith("ss")) t = t.slice(0, -1);
  return t;
}

// Keyword-based categorization (mechanical, transparent — not a clinical judgment call).
// A sign that matches no keyword stays honestly in "Autres signes" rather than being force-fit.
const DS_CATEGORIES = [
  ["Langue", /\blangue\b|enduit|lingual/i],
  ["Pouls", /\bpouls\b/i],
  ["Sommeil", /insomnie|sommeil|réveil|cauchemar|endormir|endormissement|somnolence/i],
  ["Respiration", /respirat|essoufl|dyspnée|\btoux\b|asthme|souffle court|oppression thoracique/i],
  ["Selles & urines", /\bselles\b|diarrhée|constipation|\burines?\b|miction|défécation|émission d'urine/i],
  ["Transpiration", /transpiration|sueur|sudation/i],
  ["Soif", /\bsoif\b|bouche sèche|gorge sèche/i],
  ["Digestion / appétit", /digestion|appétit|ballonnement|nausée|vomissement|indigestion|estomac|distension abdominale/i],
  ["Douleur", /douleur/i],
  ["Tête / vertiges", /vertige|céphalée|\btête\b|migraine/i],
  ["Teint / peau", /teint|\bpeau\b|éruption|dermatose|démangeaison/i],
  ["Émotionnel / Shén", /shén|esprit|anxiété|dépression|agitation|dysphorie|irritabilité|colère|peur|frayeur|manie|pleurs|crainte|confusion|conscience|connaissance|mémoire|mentale?\b|psychose|phobie|\brires?\b|délire/i],
  ["Gynéco / génital", /règles|menstru|gynéco|ménorragie|éjaculation|spermat|impuissance|libido|stérilité|testicule|génita|leucorrh|érection|priapisme|vagin|hernie|prostat|pubis|périnée|\boge\b/i],
  ["Fièvre / chaleur / froid", /fi[eè]vre|frilosit|frisson|refroidiss|\bfroids?\b|chaleur|chaud|brûlure|bouffée/i],
  ["Convulsions / raideurs", /convuls|spasme|crampe|contracture|tremblement|paralysie|raideur|opisthotonos|trismus|tressaut|\btics?\b|rigidité/i],
  ["Membres / dos", /\bmembres?\b|\bbras\b|\bmains?\b|\bpieds?\b|jambe|genou|cuisse|coude|épaule|orteil|doigt|articulation|tendon|courbature|engourdissement|\blombes?\b|lombaire|\bdos\b|colonne|nuque|hanche|fessier|sciatique/i],
  ["Bouche / gorge / nez", /bouche|gorge|gencive|\bdents?\b|dentaire|lèvres?|pharyn|larynx|aphonie|\bvoix\b|\bnez\b|nasale|rhinorrh|épistaxis|salive|goût|parler|parole|mucosit/i],
  ["Yeux / oreilles", /yeux|\bœil|\boeil|vision|paupière|sourcil|canthus|oreille|surdité|acouphène|audition|\bbruits?\b/i],
  ["Cœur / thorax", /palpitation|tachycardie|cœur|coeur|cardiaque|poitrine|thorax|thoracique|oppression|\bseins?\b|hypocondre|diaphragme|épigastr/i],
  ["Saignements", /hémorragie|saignement|hémoptysie|épistaxis|hématurie|ecchymose|macules/i],
  ["Œdèmes / mucosités", /[eé]d[eè]me|gonflement|tuméfaction|mucosit|expectoration|écoulement|rhinorrh|glaires|crachat/i],
  ["Fatigue / énergie", /fatigue|épuisement|faiblesse|manque de force|apathie|abattement|asthénie|amaigrissement|\bpoids\b/i],
];

function dsCategorize(sign) {
  for (const [label, re] of DS_CATEGORIES) {
    if (re.test(sign)) return label;
  }
  return "Autres signes";
}

// Toutes les catégories d'un signe : un signe mixte (« langue rouge, pouls rapide ») figure dans chacune de ses catégories.
function dsCategories(sign) {
  const r = DS_CATEGORIES.filter(([, re]) => re.test(sign)).map(c => c[0]);
  return r.length ? r : ["Autres signes"];
}

// Texte d'un signe pour une catégorie donnée : si le signe est mixte (plusieurs catégories),
// les morceaux (séparés par virgule, point-virgule, « / », tiret long) qui relèvent de la catégorie sont en gras.
// Seul un morceau de continuation (« et gras », « voire inexistant », « ou sec »), sans mot d'aucune catégorie, suit le morceau qui le précède ;
// les autres morceaux sans catégorie (« révulsion des yeux », « spasmes »…) restent en maigre.
// Normalisation caractère par caractère (même longueur que le texte) : minuscules, sans accents
function dsNorm(t) {
  return Array.from(String(t || ""), c => (c.normalize("NFD")[0] || c).toLowerCase()).join("");
}

// Texte échappé, avec le mot recherché surligné (<mark>), sans tenir compte des accents ni de la casse
// retire les passages chinois entre parenthèses (« (fēng hán biǎo zhèng 风寒表证) ») pour que les lignes des listes restent lisibles
function sansChinois(t) {
  return String(t || "").replace(/\s*[(（][^()（）]*[一-鿿][^()（）]*[)）]\s*/g, " ").replace(/\s+([,;.:])/g, "$1").replace(/\s{2,}/g, " ").trim();
}

function dsMarque(texte, q) {
  const nq = dsNorm((q || "").trim());
  if (!nq) return escapeHtml(texte);
  const chars = Array.from(texte), nt = Array.from(dsNorm(texte));
  if (chars.length !== nt.length) return escapeHtml(texte);
  const nts = nt.join("");
  let html = "", i = 0, j;
  while ((j = nts.indexOf(nq, i)) >= 0) {
    html += escapeHtml(chars.slice(i, j).join("")) + '<mark class="surlignage">' + escapeHtml(chars.slice(j, j + nq.length).join("")) + "</mark>";
    i = j + nq.length;
  }
  return html + escapeHtml(chars.slice(i).join(""));
}

// plusieurs mots : chacun est surligné en fluo (accents et casse ignorés)
function dsMarqueMots(texte, mots) {
  const m = (mots || []).map(x => dsNorm(x)).filter(Boolean);
  if (!m.length) return escapeHtml(texte);
  const chars = Array.from(texte), nt = Array.from(dsNorm(texte));
  if (chars.length !== nt.length) return escapeHtml(texte);
  const nts = nt.join(""), marque = new Array(chars.length).fill(false);
  m.forEach(w => { let j, i = 0; while ((j = nts.indexOf(w, i)) >= 0) { for (let k = j; k < j + w.length; k++) marque[k] = true; i = j + w.length; } });
  let html = "", k = 0;
  while (k < chars.length) {
    let e = k; while (e < chars.length && marque[e] === marque[k]) e++;
    const s = escapeHtml(chars.slice(k, e).join(""));
    html += marque[k] ? `<mark class="surlignage">${s}</mark>` : s;
    k = e;
  }
  return html;
}
// extrait du texte autour du premier mot trouvé (le champ qui contient le plus de mots est choisi)
function dsExtrait(champs, mots, avant = 60, apres = 130, titre = "") {
  const nt = dsNorm(String(titre || "")).trim();
  const m = (mots || []).map(x => dsNorm(x)).filter(Boolean);
  let meilleur = null;
  (champs || []).forEach(c => {
    let t = String(c == null ? "" : c).replace(/\S*_\S*/g, " ").replace(/\s+/g, " ").trim();      // sans les identifiants (froid_humidite…)
    if (nt.length > 3) for (let g = 0; g < 4; g++) { const p = dsNorm(t).indexOf(nt); if (p < 0 || p > 300) break; t = (t.slice(0, p) + " " + t.slice(p + nt.length)).replace(/\s+/g, " ").trim(); }      // le titre de la fiche n'est pas un contexte
    if (!t) return;
    const n = dsNorm(t); let nb = 0, idx = -1;
    m.forEach(w => { const j = n.indexOf(w); if (j >= 0) { nb++; if (idx < 0 || j < idx) idx = j; } });
    if (nb && (!meilleur || nb > meilleur.nb)) meilleur = { t, idx, nb };
  });
  if (!meilleur) return "";
  const { t, idx } = meilleur;
  let d = Math.max(0, idx - avant), f = Math.min(t.length, idx + apres);
  if (d > 0) { const e = t.indexOf(" ", d); if (e >= 0 && e < idx) d = e + 1; }
  if (f < t.length) { const e = t.lastIndexOf(" ", f); if (e > idx) f = e; }
  return (d > 0 ? "… " : "") + t.slice(d, f).trim() + (f < t.length ? " …" : "");
}
// surligne les mots cherchés dans la fiche qui vient de s'ouvrir (et la fait défiler jusqu'au premier)
function dsSurlignerOuvert(mots, essai = 0) {
  const m = (mots || []).map(x => dsNorm(x)).filter(Boolean);
  if (!m.length) return;
  const actif = typeof Onglets !== "undefined" && Onglets.actif ? Onglets.liste.find(o => o.id === Onglets.actif) : null;
  const racine = actif ? actif.zone : document.querySelector(".tab-panel.active");
  if (!racine) return;
  racine.querySelectorAll("mark.gsr-fluo").forEach(x => { const p = x.parentNode; p.replaceChild(document.createTextNode(x.textContent), x); p.normalize(); });
  const SAUTE = "mark, script, style, textarea, input, select, svg, aside, .formules-sidebar, .gsr-filtres, #global-search-results, #reseau-fenetre, #cmp-barre, #cmp-plateau, .menu-onglets";
  const noeuds = [], tw = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) { if (n.nodeValue.trim() && !(n.parentElement && n.parentElement.closest(SAUTE))) noeuds.push(n); }
  let premier = null;
  noeuds.forEach(n => {
    const txt = n.nodeValue, nt = dsNorm(txt);
    if (Array.from(txt).length !== Array.from(nt).length) return;
    const plages = [];
    m.forEach(w => { let j, i = 0; while ((j = nt.indexOf(w, i)) >= 0) { plages.push([j, j + w.length]); i = j + w.length; } });
    if (!plages.length) return;
    plages.sort((x, y) => x[0] - y[0]);
    const fus = []; plages.forEach(p => { const l = fus[fus.length - 1]; if (l && p[0] <= l[1]) l[1] = Math.max(l[1], p[1]); else fus.push([...p]); });
    const frag = document.createDocumentFragment(); let i = 0;
    fus.forEach(([d, f]) => {
      if (d > i) frag.appendChild(document.createTextNode(txt.slice(i, d)));
      const mk = document.createElement("mark"); mk.className = "surlignage gsr-fluo"; mk.textContent = txt.slice(d, f); frag.appendChild(mk); if (!premier) premier = mk; i = f;
    });
    if (i < txt.length) frag.appendChild(document.createTextNode(txt.slice(i)));
    n.parentNode.replaceChild(frag, n);
  });
  if (premier) premier.scrollIntoView({ block: "center", behavior: "auto" });
  else if (essai < 5) setTimeout(() => dsSurlignerOuvert(mots, essai + 1), 700);          // la fiche se charge encore
}

function dsEnGras(sign, cat, q) {
  const def = DS_CATEGORIES.find(c => c[0] === cat);
  if (!def || DS_CATEGORIES.filter(([, re]) => re.test(sign)).length < 2) return dsMarque(sign, q);
  const parts = sign.split(/(\s*[,;]\s*|\.?\s+\/\s+|\s+—\s+|\.\s+)/);
  const ok = [];
  for (let i = 0; i < parts.length; i += 2) {
    const suite = !DS_CATEGORIES.some(([, re]) => re.test(parts[i])) && /^\s*(?:et|ou|voire|mais|même|puis|ainsi que|parfois)\b/i.test(parts[i]);
    ok[i] = def[1].test(parts[i]) || (suite && i > 0 && ok[i - 2] === true);
  }
  let html = "", i = 0;
  while (i < parts.length) {
    if (i % 2 === 0 && ok[i]) {
      let j = i;
      while (j + 2 < parts.length && ok[j + 2]) j += 2;
      html += "<strong>" + parts.slice(i, j + 1).map(p => dsMarque(p, q)).join("") + "</strong>";
      i = j + 1;
    } else { html += dsMarque(parts[i], q); i++; }
  }
  return html;
}

// Types de syndromes parmi lesquels chercher (filtre de « Diagnostic par signes »)
const DS_FILTRES = [
  ["tous", "Tous"], ["canaux", "Canaux"], ["organes", "Organes"],
  ["qi_sang_liquides", "Qi, sang, liquides"], ["externes", "Syndromes externes"],
  ["merveilleux_vaisseaux", "Merveilleux vaisseaux"],
];

const DiagSignes = {
  portee: new Set(),      // types de syndromes retenus (vide = tous)
  _clesFiltre: {},
  loaded: false,
  syndromesData: [], // [{entry, detail, signKeys: Set<normalizedKey>}]
  signIndex: new Map(), // normalizedKey -> display text (first-seen original wording)
  selected: new Set(), // normalized keys
  selectedCourts: new Set(),   // signes courts cochés (« Langue rouge », « Pouls rapide »…)
  exclus: new Set(),           // syndromes écartés des résultats (« domaine/id »)
  courtsData: null,            // syndromes/signes_courts/signes_courts.json
  courtsInfo: new Map(),       // id -> {id, label, categorie, sous}

  cleSynd(sd) { return `${sd.entry.domaine}/${sd.entry.chemin}`; },     // unique : plusieurs organes ont un syndrome de même id (vide_qi, vide_yin…)

  async ensureLoaded() {
    if (this.loaded) return;
    let tries = 0;
    while (Syndromes.entries.length === 0 && tries < 50) { await new Promise(r => setTimeout(r, 100)); tries++; }
    const details = await Promise.all(Syndromes.entries.map(async e => {
      try {
        const d = await Store.readJSON(`syndromes/${e.domaine}/${e.chemin}`);
        const rawList = d.tableau_clinique || d.symptomes || [];
        const rawTexts = rawList.map(s => (typeof s === "string" ? s : s.symptome)).filter(Boolean);
        const atomicSigns = rawTexts.flatMap(dsSplitSigns);
        const signKeys = new Set();
        const rows = [];       // lignes du tableau, une par signe documenté
        atomicSigns.forEach(sign => {
          const key = dsNormalizeKey(sign);
          if (!key) return;
          if (!signKeys.has(key)) rows.push({ key, text: sign });
          signKeys.add(key);
          if (!this.signIndex.has(key)) this.signIndex.set(key, sign);
        });
        return { entry: e, detail: d, signKeys, rows, courtsParCle: new Map() };
      } catch (err) { return null; }
    }));
    this.syndromesData = details.filter(x => x && x.signKeys.size);
    // signes courts : rattachement ligne -> signes courts (calculé par data/syndromes/signes_courts/generer.py)
    try {
      this.courtsData = await Store.readJSON("syndromes/signes_courts/signes_courts.json");
      this.courtsInfo = new Map(this.courtsData.signes.map(s => [s.id, s]));
      this.syndromesData.forEach(sd => {
        (this.courtsData.lignes[this.cleSynd(sd)] || []).forEach(l => {
          const [t] = dsSplitSigns(l.t);
          const k = t && dsNormalizeKey(t);
          if (!k) return;
          const s = sd.courtsParCle.get(k) || new Set();
          l.c.forEach(c => s.add(c));
          sd.courtsParCle.set(k, s);
        });
      });
    } catch (err) { this.courtsData = null; }
    this.loaded = true;
    document.getElementById("diag-signes-loading").style.display = "none";
    document.getElementById("diag-signes-body").style.display = "block";
    this.renderFiltre();
    this.renderSelected();
    this.renderAvailable("");
    this.renderResults();
  },

  // ---- portée de la recherche : un ou plusieurs types de syndromes (canaux, organes, qi-sang-liquides, externes, merveilleux vaisseaux)
  // portee vide = tous les types
  renderFiltre() {
    const el = document.getElementById("ds-filtre");
    if (!el) return;
    el.innerHTML = DS_FILTRES.map(([id, label]) => {
      const n = id === "tous" ? this.syndromesData.length : this.syndromesData.filter(sd => sd.entry.domaine === id).length;
      const dispo = true;
      const actif = id === "tous" ? !this.portee.size : this.portee.has(id);
      return `<button type="button" class="cat-chip${actif ? " active" : ""}" data-f="${id}" aria-pressed="${actif}"` +
        `${dispo ? "" : ` disabled title="Pas encore disponible"`}>${escapeHtml(label)}${dispo ? ` (${n})` : ""}</button>`;
    }).join("");
    el.querySelectorAll("[data-f]:not([disabled])").forEach(b => b.addEventListener("click", () => this.setFiltre(b.dataset.f)));
    const zones = document.getElementById("zc-bloc");       // les zones ne concernent que les canaux
    if (zones) zones.style.display = (!this.portee.size || this.portee.has("canaux")) ? "" : "none";
    const noms = DS_FILTRES.filter(([id]) => this.portee.has(id)).map(f => f[1].toLowerCase());
    const champ = document.getElementById("ds-search");
    if (champ) champ.placeholder = noms.length
      ? `Rechercher un signe parmi les syndromes : ${noms.join(", ")}`
      : "Rechercher un signe (ex : insomnie, langue rouge, pouls fin...)";
  },

  // « Tous » remet la portée à zéro ; un type la restreint (on peut en cocher plusieurs)
  setFiltre(id) {
    if (id === "tous") this.portee.clear();
    else if (this.portee.has(id)) this.portee.delete(id);
    else this.portee.add(id);
    if (this.portee.size >= DS_FILTRES.length - 1) this.portee.clear();       // tous les types disponibles cochés = tous
    this.renderFiltre();
    this.renderAvailable(document.getElementById("ds-search").value);
    this.renderResults();
  },

  // syndromes retenus par la portée
  syndromesFiltres() {
    return this.portee.size ? this.syndromesData.filter(sd => this.portee.has(sd.entry.domaine)) : this.syndromesData;
  },

  // signes appartenant à au moins un syndrome retenu (null = pas de restriction)
  clesFiltre() {
    if (!this.portee.size) return null;
    const cle = [...this.portee].sort().join("|");
    if (!this._clesFiltre[cle]) {
      const s = new Set();
      this.syndromesFiltres().forEach(sd => sd.signKeys.forEach(k => s.add(k)));
      this._clesFiltre[cle] = s;
    }
    return this._clesFiltre[cle];
  },

  toggle(key) {
    if (this.selected.has(key)) this.selected.delete(key);
    else this.selected.add(key);
    this.renderSelected();
    this.renderAvailable(document.getElementById("ds-search").value);
    this.renderResults();
    if (typeof ZonesCorps !== "undefined" && ZonesCorps.data) ZonesCorps.renderSousOptions();   // garde les cases des sous-options à jour
  },

  // signe court coché / décoché
  toggleCourt(id) {
    if (this.selectedCourts.has(id)) this.selectedCourts.delete(id);
    else this.selectedCourts.add(id);
    this.renderSelected();
    this.renderAvailable(document.getElementById("ds-search").value);
    this.renderResults();
  },

  // syndrome écarté / rétabli
  basculerExclu(cle) {
    if (this.exclus.has(cle)) this.exclus.delete(cle); else this.exclus.add(cle);
    this.renderResults();
  },

  aSelection() { return this.selected.size > 0 || this.selectedCourts.size > 0; },

  // lignes (clés) qui portent au moins un signe court : seules les AUTRES restent proposées en phrase entière
  clesCouvertes() {
    if (!this._couvertes) {
      this._couvertes = new Set();
      this.syndromesData.forEach(sd => sd.courtsParCle.forEach((ids, k) => { if (ids.size) this._couvertes.add(k); }));
    }
    return this._couvertes;
  },

  // lignes (clés) d'un syndrome touchées par la sélection : signe complet coché, ou ligne contenant un signe court coché
  clesActives(sd) {
    return new Set([...sd.signKeys].filter(k => this.selected.has(k) ||
      [...(sd.courtsParCle.get(k) || [])].some(c => this.selectedCourts.has(c))));
  },

  // syndromes correspondants, du plus au moins couvert (hors syndromes écartés)
  resultats() {
    return this.syndromesFiltres().filter(sd => !this.exclus.has(this.cleSynd(sd))).map(sd => {
      const m = this.clesActives(sd);
      return { sd, matchedKeys: [...m], pct: Math.round((m.size / sd.signKeys.size) * 100), ...this.explique(sd) };
    }).filter(x => x.matchedKeys.length > 0)
      .sort((a, b) => b.expl - a.expl || b.pct - a.pct || b.matchedKeys.length - a.matchedKeys.length);
  },

  // combien des signes cochés (phrases et signes courts) ce syndrome contient-il ?  { expl, total }
  explique(sd) {
    let expl = 0;
    this.selected.forEach(k => { if (sd.signKeys.has(k)) expl++; });
    this.selectedCourts.forEach(c => { if ([...sd.courtsParCle.values()].some(ids => ids.has(c))) expl++; });
    return { expl, total: this.selected.size + this.selectedCourts.size };
  },

  renderSelected() {
    const el = document.getElementById("ds-selected");
    if (!this.aSelection()) { el.innerHTML = `<span class="muted">Aucun signe sélectionné pour l'instant.</span>`; return; }
    const courts = [...this.selectedCourts].map(id => {
      const s = this.courtsInfo.get(id);
      return `<span class="chosen-item chosen-court">${escapeHtml(s ? s.label : id)}
        <button type="button" data-court="${escapeHtml(id)}" aria-label="Retirer">✕</button>
      </span>`;
    });
    const phrases = [...this.selected].map(key => {
      const label = this.signIndex.get(key) || key;
      return `<span class="chosen-item">${escapeHtml(label)}
        <button type="button" data-k="${escapeHtml(key)}" aria-label="Retirer">✕</button>
      </span>`;
    });
    el.innerHTML = courts.concat(phrases).join("");
    el.querySelectorAll("button[data-k]").forEach(btn => btn.addEventListener("click", () => this.toggle(btn.dataset.k)));
    el.querySelectorAll("button[data-court]").forEach(btn => btn.addEventListener("click", () => this.toggleCourt(btn.dataset.court)));
  },

  // signes courts proposés, rangés par catégorie puis sous-catégorie (seuls ceux présents dans les syndromes retenus)
  renderCourts(query) {
    const el = document.getElementById("ds-courts");
    if (!el) return;
    if (!this.courtsData) { el.innerHTML = `<p class="muted">Signes courts indisponibles pour l'instant.</p>`; return; }
    const q = (query || "").trim();
    const nq = dsNorm(q);
    const nb = new Map();
    this.syndromesFiltres().forEach(sd => {
      const vus = new Set();
      sd.courtsParCle.forEach(s => s.forEach(c => vus.add(c)));
      vus.forEach(c => nb.set(c, (nb.get(c) || 0) + 1));
    });
    const cats = new Map();
    this.courtsData.signes.forEach(s => {
      if (!nb.get(s.id) || this.selectedCourts.has(s.id)) return;
      if (nq && !dsNorm(s.label).includes(nq)) return;
      if (!cats.has(s.categorie)) cats.set(s.categorie, new Map());
      const sous = cats.get(s.categorie);
      if (!sous.has(s.sous)) sous.set(s.sous, []);
      sous.get(s.sous).push(s);
    });
    if (!cats.size) { el.innerHTML = `<p class="muted">Aucun signe court ne correspond.</p>`; return; }
    el.innerHTML = [...cats.entries()].map(([cat, sous]) => {
      const total = [...sous.values()].reduce((a, l) => a + l.length, 0);
      return `<div class="ds-cat-block"><h4 class="sec-sub">${escapeHtml(cat)} (${total})</h4>` +
        [...sous.entries()].map(([nom, liste]) => `<div class="ds-sous"><span class="ds-sous-nom">${escapeHtml(nom)}</span><span class="ds-cat-chips">` +
          liste.map(s => `<button type="button" class="ds-chip ds-court" data-court="${escapeHtml(s.id)}" title="Présent dans ${nb.get(s.id)} syndrome(s)">${dsMarque(s.label, q)} <span class="tag-gen">${nb.get(s.id)}</span></button>`).join("") +
          `</span></div>`).join("") + `</div>`;
    }).join("");
    el.querySelectorAll("[data-court]").forEach(b => b.addEventListener("click", () => this.toggleCourt(b.dataset.court)));
  },

  renderAvailable(query) {
    this.renderCourts(query);
    const el = document.getElementById("ds-available");
    const q = (query || "").trim().toLowerCase();
    const permis = this.clesFiltre();
    const couvertes = this.clesCouvertes();       // lignes déjà décomposées en signes courts : on ne les propose plus en phrase entière
    let pool = [...this.signIndex.entries()].filter(([key]) => !this.selected.has(key) && !couvertes.has(key) && (!permis || permis.has(key)));
    if (q) pool = pool.filter(([, label]) => dsNorm(label).includes(dsNorm(q)));
    const titre = document.getElementById("ds-phrases-titre");
    if (titre) titre.textContent = `Autres lignes des tableaux, phrases complètes (${pool.length})`;
    const det = document.getElementById("ds-phrases");
    if (det && q) det.open = true;                // une recherche en cours ouvre la section
    if (!pool.length) { el.innerHTML = `<span class="muted">Aucune autre ligne ne correspond.</span>`; return; }

    const byCategory = new Map();
    pool.forEach(([key, label]) => {
      dsCategories(label).forEach(cat => {
        if (!byCategory.has(cat)) byCategory.set(cat, []);
        byCategory.get(cat).push([key, label]);
      });
    });
    const orderedCats = [...DS_CATEGORIES.map(c => c[0]), "Autres signes"].filter(c => byCategory.has(c));

    const CAP_PER_CATEGORY = q ? 999 : 40;
    let html = "";
    orderedCats.forEach(cat => {
      const items = byCategory.get(cat).sort((a, b) => a[1].localeCompare(b[1], "fr"));
      const shown = items.slice(0, CAP_PER_CATEGORY);
      html += `<div class="ds-cat-block"><h4 class="sec-sub">${escapeHtml(cat)} (${items.length})</h4><div class="ds-cat-chips">`;
      html += shown.map(([key, label]) => `<button type="button" class="ds-chip" data-k="${escapeHtml(key)}">${dsEnGras(label, cat, q)}</button>`).join("");
      if (items.length > CAP_PER_CATEGORY) html += `<p class="muted" style="width:100%;">${items.length - CAP_PER_CATEGORY} de plus — cherche pour affiner.</p>`;
      html += `</div></div>`;
    });
    el.innerHTML = html;
    el.querySelectorAll(".ds-chip").forEach(btn => {
      btn.addEventListener("click", () => this.toggle(btn.dataset.k));
    });
  },

  renderResults() {
    const el = document.getElementById("ds-results");
    this.renderExclus();
    if (typeof GrapheSignes !== "undefined") GrapheSignes.maj();
    if (!this.aSelection()) { el.innerHTML = `<p class="muted">Sélectionne au moins un signe pour voir les syndromes correspondants.</p>`; return; }
    const scored = this.resultats();
    if (!scored.length) { el.innerHTML = `<p class="muted">Aucun syndrome ${this.portee.size ? "de ce type" : "de la base"} ne recoupe les signes sélectionnés.</p>`; return; }
    const MAX_GRIS = 5;
    el.innerHTML = scored.slice(0, 40).map(({ sd, matchedKeys, pct, expl, total }) => {
      const m = new Set(matchedKeys);
      const texte = k => ((sd.rows || []).find(r => r.key === k) || {}).text || this.signIndex.get(k) || k;
      const pastille = (k, on) => {
        const t = texte(k);
        return on ? `<span class="ds-p on" title="${escapeHtml(t)}">✔ ${escapeHtml(dsCut(t, 40))}</span>`
          : `<button type="button" class="ds-p off" data-ajoute="${escapeHtml(k)}" title="${escapeHtml(t)} — clic : ajouter à tes signes">○ ${escapeHtml(dsCut(t, 40))}</button>`;
      };
      const gris = [...sd.signKeys].filter(k => !m.has(k));
      const grisHtml = gris.length
        ? `<div class="ds-p-bloc"><span class="ds-p-titre">À vérifier chez la patiente</span>${gris.slice(0, MAX_GRIS).map(k => pastille(k, false)).join("")}` +
          (gris.length > MAX_GRIS ? `<details class="ds-p-plus"><summary>+ ${gris.length - MAX_GRIS} autres signes</summary>${gris.slice(MAX_GRIS).map(k => pastille(k, false)).join("")}</details>` : "") + `</div>` : "";
      const tout = total > 0 && expl === total;
      return `
      <div class="ds-result${tout ? " ds-result-tout" : ""}" data-cle="${escapeHtml(this.cleSynd(sd))}">
        <div class="ds-result-top">
          <span class="ds-result-name">${escapeHtml(sd.entry.nom)}</span>
          <span class="ds-result-expl" title="Nombre de tes signes cochés que ce syndrome contient">${tout ? "★ " : ""}${expl}/${total} de tes signes</span>
          <button type="button" class="cmp-add cmp-mini" data-comparer="${escapeHtml(this.cleSynd(sd))}" title="Ajouter au comparateur" aria-label="Comparer">⇄</button>
          <button type="button" class="ds-exclure" data-exclure="${escapeHtml(this.cleSynd(sd))}" title="Écarter ce syndrome des résultats" aria-label="Écarter ce syndrome">✕</button>
        </div>
        <p class="muted">${escapeHtml(Syndromes.domaineLabels[sd.entry.domaine] || "")}${sd.entry.sousLabel ? " · " + escapeHtml(sd.entry.sousLabel) : ""}</p>
        ${sd.entry.domaine === "canaux" && ZonesCorps.couvertes(sd.entry.id).length ? `<p class="ds-result-matched">Trajet : ${escapeHtml(ZonesCorps.couvertes(sd.entry.id).join(", "))}</p>` : ""}
        <div class="ds-p-bloc">${[...m].map(k => pastille(k, true)).join("")}</div>
        ${grisHtml}
        <div class="ds-result-bar-wrap" title="Part du tableau du syndrome couverte par tes signes"><div class="ds-result-bar" style="width:${pct}%;"></div></div>
        <p class="ds-result-matched">Tableau couvert à ${pct} % (${matchedKeys.length} / ${sd.signKeys.size} lignes)</p>
      </div>`;
    }).join("");
    el.querySelectorAll("[data-ajoute]").forEach(b => b.addEventListener("click", ev => { ev.stopPropagation(); this.toggle(b.dataset.ajoute); }));
    el.querySelectorAll(".ds-exclure").forEach(b => b.addEventListener("click", ev => { ev.stopPropagation(); this.basculerExclu(b.dataset.exclure); }));
    el.querySelectorAll("[data-comparer]").forEach(b => b.addEventListener("click", ev => {
      ev.stopPropagation();
      const sd = this.syndromesData.find(x => this.cleSynd(x) === b.dataset.comparer);
      if (sd) Comparateur.ajouterSyndrome(sd.entry);
    }));
    el.querySelectorAll(".ds-result").forEach(div => {
      div.addEventListener("click", () => {
        const sd = this.syndromesData.find(x => this.cleSynd(x) === div.dataset.cle);
        if (sd) this.ouvrirFiche(sd.entry);
      });
    });
  },

  // fiche flottante (plusieurs possibles, pour comparer) ; pour un canal, elle s'ouvre sur la section (luo, tendineux…) qui contient le signe
  ouvrirFiche(entry) {
    const sd = this.syndromesData.find(x => x.entry === entry);
    const sections = entry.domaine === "canaux" && sd ? Syndromes.sectionsPourSignes(sd.detail, this.clesActives(sd)) : [];
    PostIt.open(entry, { sections });
  },

  // syndromes écartés : pastilles pour les rétablir
  renderExclus() {
    const el = document.getElementById("ds-exclus");
    if (!el) return;
    if (!this.exclus.size) { el.innerHTML = ""; return; }
    const nom = cle => { const sd = this.syndromesData.find(x => this.cleSynd(x) === cle); return sd ? sd.entry.nom : cle; };
    el.innerHTML = `<span class="muted">Écartés :</span> ` + [...this.exclus].map(cle =>
      `<button type="button" class="ds-chip ds-exclu" data-r="${escapeHtml(cle)}" title="Rétablir ce syndrome">↺ ${escapeHtml(nom(cle))}</button>`).join("") +
      ` <button type="button" class="edit-toggle-btn" id="ds-exclus-tous">Tout rétablir</button>`;
    el.querySelectorAll("[data-r]").forEach(b => b.addEventListener("click", () => this.basculerExclu(b.dataset.r)));
    document.getElementById("ds-exclus-tous").addEventListener("click", () => { this.exclus.clear(); this.renderResults(); });
  }
};

/* ===== Vue graphe (zoomable à la molette ou au doigt) : signes cochés -> syndromes qui les contiennent -> autres lignes du même tableau =====
   Les lignes partagées par plusieurs syndromes sont un seul point relié à chacun d'eux : on voit tout de suite ce qui est commun. */
const DOM_COUL = { organes: "#378ADD", externes: "#BA7517", canaux: "#1D9E75", qi_sang_liquides: "#7F77DD", merveilleux_vaisseaux: "#D4537E" };
const dsCut = (t, n) => (t.length > n ? t.slice(0, n - 1) + "…" : t);

const GrapheSignes = {
  actif: false,
  max: 12,                       // nombre de syndromes affichés (bouton « Plus de syndromes »)
  vue: { x: 0, y: 0, k: 1 },
  noeuds: [], liens: [],
  largeur: 800, hauteur: 560,

  init() {
    this.zone = document.getElementById("ds-graphe");
    if (!this.zone) return;
    this.zone.innerHTML = `
      <div class="g-barre">
        <button type="button" class="edit-toggle-btn" id="g-plus" aria-label="Zoom avant" title="Zoom avant">+</button>
        <button type="button" class="edit-toggle-btn" id="g-moins" aria-label="Zoom arrière" title="Zoom arrière">−</button>
        <button type="button" class="edit-toggle-btn" id="g-ajuster" title="Tout voir">Tout voir</button>
        <button type="button" class="edit-toggle-btn" id="g-plus-synd">Plus de syndromes</button>
        <span id="g-etat" class="muted"></span>
        <span class="g-aide-zone"><span class="muted g-astuce">Molette ou deux doigts pour zoomer ; glisse le fond pour déplacer la vue, ou glisse un point, un syndrome ou un signe pour le déplacer et mieux lire les textes.</span></span>
      </div>
      <p class="muted" data-aide>Au centre, les signes que tu as cochés (pastilles pleines). Autour, les syndromes qui les contiennent (rectangles : la couleur du cadre indique le type, ✕ pour écarter un syndrome, clic pour ouvrir sa fiche en post-it). Les petits points sont les autres lignes du même tableau : un point plein de ta couleur est une ligne qui correspond à ta sélection, un gros point relié à plusieurs syndromes est une ligne qu'ils ont en commun. Zoome pour lire le texte des lignes ; survole ou touche un point pour le lire en entier.</p>
      <div id="g-cadre"><svg id="g-svg" width="100%" role="img" aria-label="Graphe des signes et des syndromes"><g id="g-vp"></g></svg></div>
      <div id="g-info" class="muted" aria-live="polite">Survole ou touche un point pour lire la ligne du tableau.</div>
      <div class="g-legende muted">
        <span><i class="g-pt g-pt-sel"></i> ligne qui correspond à ta sélection</span>
        <span><i class="g-pt"></i> autre ligne du tableau</span>
        <span><i class="g-pt g-pt-com"></i> ligne commune à plusieurs syndromes</span>
        ${Object.entries(DOM_COUL).map(([d, c]) => `<span><i class="g-carre" style="border-color:${c}"></i> ${escapeHtml(Syndromes.domaineLabels[d] || d)}</span>`).join("")}
      </div>`;
    this.svg = document.getElementById("g-svg");
    this.vp = document.getElementById("g-vp");
    this.info = document.getElementById("g-info");
    document.getElementById("ds-vue-liste").addEventListener("click", () => this.afficher(false));
    document.getElementById("ds-vue-graphe").addEventListener("click", () => this.afficher(true));
    document.getElementById("g-plus").addEventListener("click", () => this.zoomer(this.largeur / 2, this.hauteur / 2, 1.35));
    document.getElementById("g-moins").addEventListener("click", () => this.zoomer(this.largeur / 2, this.hauteur / 2, 1 / 1.35));
    document.getElementById("g-ajuster").addEventListener("click", () => { this.ajuster(); this.appliquer(); });
    document.getElementById("g-plus-synd").addEventListener("click", () => { this.max += 8; this.maj(true); });
    this.gestes();
    window.addEventListener("resize", () => { if (this.actif) this.maj(true); });
  },

  afficher(on) {
    this.actif = on;
    document.getElementById("ds-vue-liste").classList.toggle("active", !on);
    document.getElementById("ds-vue-graphe").classList.toggle("active", on);
    document.getElementById("ds-results").style.display = on ? "none" : "";
    this.zone.style.display = on ? "" : "none";
    if (on) this.maj(true);
  },

  // appelé à chaque changement de sélection / de filtre / d'exclusion
  maj(refit) {
    if (!this.actif || !this.zone) return;
    this.mesurer();
    this.construire();
    this.placer();
    if (refit !== false) this.ajuster();
    this.dessiner();
  },

  mesurer() {
    const cadre = document.getElementById("g-cadre");
    this.largeur = Math.max(280, cadre.clientWidth || 800);
    this.hauteur = Math.round(Math.min(780, Math.max(420, window.innerHeight * 0.76)));
    this.svg.setAttribute("viewBox", `0 0 ${this.largeur} ${this.hauteur}`);
    this.svg.setAttribute("height", this.hauteur);
  },

  construire() {
    const D = DiagSignes;
    const tous = D.resultats();
    const res = tous.slice(0, this.max);
    this.total = tous.length;
    const N = [], L = [], idx = new Map();
    const ajouter = n => { idx.set(n.id, N.length); N.push(n); return n; };
    D.selectedCourts.forEach(id => { const s = D.courtsInfo.get(id); ajouter({ id: "c:" + id, type: "in", label: s ? s.label : id, court: id }); });
    D.selected.forEach(k => { const t = D.signIndex.get(k) || k; ajouter({ id: "p:" + k, type: "in", label: dsCut(t, 34), plein: t, phrase: k }); });
    res.forEach(({ sd, matchedKeys, pct }) => ajouter({ id: "s:" + D.cleSynd(sd), type: "syn", sd, pct, label: sd.entry.nom, matched: new Set(matchedKeys) }));
    // lignes du tableau : un point par ligne (commun aux syndromes qui la contiennent)
    res.forEach(({ sd, matchedKeys }) => {
      const sn = N[idx.get("s:" + D.cleSynd(sd))], m = new Set(matchedKeys);
      sd.rows.forEach(r => {
        let n = N[idx.get("r:" + r.key)];
        if (!n) n = ajouter({ id: "r:" + r.key, type: "row", text: r.text, courts: new Set(), syns: [], sel: false });
        (sd.courtsParCle.get(r.key) || []).forEach(c => n.courts.add(c));
        n.syns.push(sd.entry.nom);
        if (m.has(r.key)) n.sel = true;
        L.push({ a: n, b: sn, type: "row", sel: m.has(r.key) });
      });
    });
    // signes cochés -> syndromes
    N.filter(n => n.type === "in").forEach(inn => {
      N.filter(n => n.type === "syn").forEach(sn => {
        let c = 0;
        sn.sd.rows.forEach(r => {
          if (inn.court ? (sn.sd.courtsParCle.get(r.key) || new Set()).has(inn.court) : r.key === inn.phrase) c++;
        });
        if (c) L.push({ a: inn, b: sn, type: "in", n: c });
      });
    });
    N.forEach(n => {
      if (n.type === "row") {
        const noms = [...n.courts].map(c => (D.courtsInfo.get(c) || {}).label || c);
        n.lab = noms.length ? noms.slice(0, 3).join(" · ") + (noms.length > 3 ? " …" : "") : dsCut(n.text, 46);
      } else if (n.type === "syn") {
        n.nom = dsCut(n.label, 30); n.w = Math.max(110, n.nom.length * 7.4 + 60); n.h = 30;
      } else { n.w = Math.max(76, n.label.length * 7.2 + 32); n.h = 32; }
    });
    this.noeuds = N; this.liens = L;
  },

  // disposition par forces (déterministe : même sélection = même dessin)
  placer() {
    const N = this.noeuds, n = N.length;
    let rs = 11;
    const rnd = () => { rs = (rs * 16807) % 2147483647; return rs / 2147483647; };
    const ins = N.filter(x => x.type === "in"), syn = N.filter(x => x.type === "syn");
    ins.forEach((x, i) => { x.x = -260; x.y = (i - (ins.length - 1) / 2) * 52; });
    syn.forEach((x, i) => { const a = (i / Math.max(1, syn.length)) * 2 * Math.PI; x.x = Math.cos(a) * 330; x.y = Math.sin(a) * 270; });
    N.filter(x => x.type === "row").forEach(x => { x.x = (rnd() - 0.5) * 500; x.y = (rnd() - 0.5) * 420; });
    N.forEach(x => { x.vx = 0; x.vy = 0; x.r = x.type === "syn" ? 46 : x.type === "in" ? 40 : (x.syns && x.syns.length > 1 ? 7 : 5); });
    const iters = n > 220 ? 220 : 320;
    for (let it = 0; it < iters; it++) {
      const refroidir = 1 - it / iters;
      for (let a = 0; a < n; a++) {
        for (let b = a + 1; b < n; b++) {
          const A = N[a], B = N[b];
          let dx = A.x - B.x, dy = A.y - B.y, d2 = dx * dx + dy * dy + 0.5;
          const grand = A.type !== "row" && B.type !== "row";
          const k = (grand ? 16000 : (A.type !== "row" || B.type !== "row") ? 3200 : 760) / d2;
          const d = Math.sqrt(d2);
          dx = (dx / d) * k; dy = (dy / d) * k;
          A.vx += dx; A.vy += dy; B.vx -= dx; B.vy -= dy;
        }
      }
      this.liens.forEach(l => {
        const A = l.a, B = l.b;
        let dx = B.x - A.x, dy = B.y - A.y;
        const d = Math.sqrt(dx * dx + dy * dy) + 0.1;
        const repos = l.type === "in" ? 270 : l.sel ? 56 : 76;
        const force = (d - repos) * (l.type === "in" ? 0.01 : 0.03);
        dx = (dx / d) * force; dy = (dy / d) * force;
        A.vx += dx; A.vy += dy; B.vx -= dx; B.vy -= dy;
      });
      N.forEach(x => {
        x.vx -= x.x * 0.004; x.vy -= x.y * 0.004;
        const v = Math.sqrt(x.vx * x.vx + x.vy * x.vy), lim = 12 * refroidir + 1;
        if (v > lim) { x.vx = (x.vx / v) * lim; x.vy = (x.vy / v) * lim; }
        x.x += x.vx; x.y += x.vy; x.vx *= 0.6; x.vy *= 0.6;
      });
    }
    this.separer();
  },

  // les rectangles (syndromes, signes cochés) ne doivent jamais se chevaucher ; les points sortent des rectangles
  separer() {
    const R = this.noeuds.filter(n => n.type !== "row"), P = this.noeuds.filter(n => n.type === "row");
    for (let it = 0; it < 220; it++) {
      let bouge = false;
      for (let a = 0; a < R.length; a++) {
        for (let b = a + 1; b < R.length; b++) {
          const A = R[a], B = R[b];
          const ox = (A.w + B.w) / 2 + 10 - Math.abs(A.x - B.x), oy = (A.h + B.h) / 2 + 8 - Math.abs(A.y - B.y);
          if (ox > 0 && oy > 0) {
            bouge = true;
            if (oy < ox) { const s = A.y <= B.y ? -1 : 1; A.y += s * oy / 2; B.y -= s * oy / 2; }
            else { const s = A.x <= B.x ? -1 : 1; A.x += s * ox / 2; B.x -= s * ox / 2; }
          }
        }
      }
      P.forEach(p => R.forEach(A => {
        const dx = p.x - A.x, dy = p.y - A.y, hx = A.w / 2 + 8, hy = A.h / 2 + 8;
        if (Math.abs(dx) < hx && Math.abs(dy) < hy) {
          bouge = true;
          if (hx - Math.abs(dx) < hy - Math.abs(dy)) p.x = A.x + (dx >= 0 ? hx : -hx); else p.y = A.y + (dy >= 0 ? hy : -hy);
        }
      }));
      if (!bouge) break;
    }
  },

  ajuster() {
    const N = this.noeuds;
    if (!N.length) { this.vue = { x: this.largeur / 2, y: this.hauteur / 2, k: 1 }; return; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    N.forEach(n => {
      const w = n.type === "row" ? 8 : n.w / 2;
      x0 = Math.min(x0, n.x - w); x1 = Math.max(x1, n.x + w); y0 = Math.min(y0, n.y - 20); y1 = Math.max(y1, n.y + 20);
    });
    const k = Math.min(2.2, Math.max(0.3, Math.min((this.largeur - 20) / (x1 - x0), (this.hauteur - 20) / (y1 - y0))));
    this.vue = { k, x: this.largeur / 2 - ((x0 + x1) / 2) * k, y: this.hauteur / 2 - ((y0 + y1) / 2) * k };
    this.appliquer();
  },

  appliquer() {
    const v = this.vue;
    this.vp.setAttribute("transform", `translate(${v.x.toFixed(1)},${v.y.toFixed(1)}) scale(${v.k.toFixed(3)})`);
    this.svg.classList.toggle("z2", v.k >= 1.0);
    this.svg.classList.toggle("z3", v.k >= 2.2);
    if (!this.attente) this.attente = requestAnimationFrame(() => { this.attente = 0; this.declutter(); });
  },

  zoomer(cx, cy, f) {
    const v = this.vue, k2 = Math.min(8, Math.max(0.2, v.k * f));
    v.x = cx - (cx - v.x) * (k2 / v.k);
    v.y = cy - (cy - v.y) * (k2 / v.k);
    v.k = k2;
    this.appliquer();
  },

  // molette, glisser (déplacer), pincement à deux doigts
  gestes() {
    const svg = this.svg, ptrs = new Map();
    let dernier = null, dist0 = 0, deplace = false;
    const pos = e => { const r = svg.getBoundingClientRect(); return [(e.clientX - r.left) * (this.largeur / r.width), (e.clientY - r.top) * (this.hauteur / r.height)]; };
    svg.addEventListener("wheel", e => {
      e.preventDefault();
      const [x, y] = pos(e);
      this.zoomer(x, y, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016)));
    }, { passive: false });
    let glisse = null;        // nœud en cours de déplacement
    svg.addEventListener("pointerdown", e => {
      ptrs.set(e.pointerId, pos(e));
      deplace = false;
      glisse = null;
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; dist0 = Math.hypot(a[0] - b[0], a[1] - b[1]); }
      else {
        const g = e.target.closest("[data-nid]");
        if (g && !e.target.closest("[data-x]")) glisse = { n: this.noeuds.find(x => x.id === g.dataset.nid), debut: pos(e), capture: false };
      }
      dernier = pos(e);
    });
    svg.addEventListener("pointermove", e => {
      if (!ptrs.has(e.pointerId)) return;
      const p = pos(e);
      ptrs.set(e.pointerId, p);
      if (ptrs.size === 2) {
        glisse = null;
        const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (dist0 > 0) this.zoomer((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / dist0);
        dist0 = d; deplace = true;
      } else if (ptrs.size === 1 && glisse && glisse.n) {
        // déplacer un nœud (pour mieux lire les textes) : il suit le doigt / la souris, ses traits aussi
        if (!deplace && Math.hypot(p[0] - glisse.debut[0], p[1] - glisse.debut[1]) <= 4) return;
        if (!glisse.capture) { glisse.capture = true; try { svg.setPointerCapture(e.pointerId); } catch (err) { /* ignoré */ } }
        deplace = true;
        const ddx = (p[0] - dernier[0]) / this.vue.k, ddy = (p[1] - dernier[1]) / this.vue.k;
        glisse.n.x += ddx;
        glisse.n.y += ddy;
        dernier = p;
        // un syndrome entraîne ses lignes (sous-nœuds) : celles qu'il est seul à contenir le suivent entièrement,
        // celles qu'il partage avec d'autres syndromes le suivent en proportion (1/nombre de syndromes qui les contiennent)
        if (glisse.n.type === "syn") {
          this.liens.forEach(l => {
            if (l.type !== "row" || l.b !== glisse.n) return;
            const part = 1 / Math.max(1, l.a.syns.length);
            l.a.x += ddx * part; l.a.y += ddy * part;
            this.majPos(l.a);
          });
        }
        this.majPos(glisse.n);
        if (this.etiq) this.appliquer();
      } else if (ptrs.size === 1 && dernier) {
        const dx = p[0] - dernier[0], dy = p[1] - dernier[1];
        if (deplace || Math.hypot(dx, dy) > 4) {
          if (!deplace) { try { svg.setPointerCapture(e.pointerId); } catch (err) { /* ignoré */ } }
          this.vue.x += dx; this.vue.y += dy; deplace = true; this.appliquer(); dernier = p;
        }
      }
    });
    const fin = e => { glisse = null; ptrs.delete(e.pointerId); dernier = ptrs.size === 1 ? [...ptrs.values()][0] : null; dist0 = 0; setTimeout(() => { deplace = false; }, 0); };
    svg.addEventListener("pointerup", fin);
    svg.addEventListener("pointercancel", fin);
    // clics : ignorés si on vient de déplacer le fond
    svg.addEventListener("click", e => {
      if (deplace) return;
      const x = e.target.closest("[data-x]");
      if (x) { DiagSignes.basculerExclu(x.dataset.x); return; }
      const s = e.target.closest("[data-syn]");
      if (s) {
        const entry = Syndromes.entries.find(en => DiagSignes.cleSynd({ entry: en }) === s.dataset.syn);
        if (entry) DiagSignes.ouvrirFiche(entry);
        return;
      }
      const i = e.target.closest("[data-in]");
      if (i) { const v = i.dataset.in; if (v.startsWith("c:")) DiagSignes.toggleCourt(v.slice(2)); else DiagSignes.toggle(v.slice(2)); return; }
      const r = e.target.closest("[data-r]");
      if (r) this.montrerLigne(r.dataset.r);
    });
    svg.addEventListener("pointerover", e => {
      const r = e.target.closest("[data-r]");
      if (r) { this.montrerLigne(r.dataset.r); return; }
      const s = e.target.closest("[data-syn]");
      if (s) this.montrerSyndrome(s.dataset.syn);
    });
  },

  // met à jour à l'écran la position d'un nœud et des traits qui y sont reliés
  majPos(n) {
    const g = this.elN && this.elN.get(n.id);
    if (!g) return;
    if (n.type === "row") {
      const c = g.querySelector("circle"), t = g.querySelector("text");
      c.setAttribute("cx", n.x.toFixed(1)); c.setAttribute("cy", n.y.toFixed(1));
      t.setAttribute("x", (n.x + n.r + 3).toFixed(1)); t.setAttribute("y", (n.y + 3).toFixed(1));
    } else g.setAttribute("transform", `translate(${n.x.toFixed(1)},${n.y.toFixed(1)})`);
    (n.liensIdx || []).forEach(i => {
      const l = this.liens[i], e = this.elL[i];
      if (!e) return;
      e.setAttribute("x1", l.a.x.toFixed(1)); e.setAttribute("y1", l.a.y.toFixed(1));
      e.setAttribute("x2", l.b.x.toFixed(1)); e.setAttribute("y2", l.b.y.toFixed(1));
    });
  },

  montrerSyndrome(cle) {
    const n = this.noeuds.find(x => x.type === "syn" && DiagSignes.cleSynd(x.sd) === cle);
    if (!n) return;
    this.info.innerHTML = `<strong>${escapeHtml(n.label)}</strong> — ${escapeHtml(Syndromes.domaineLabels[n.sd.entry.domaine] || "")}` +
      `<br>${n.matched.size} ligne(s) sur ${n.sd.signKeys.size} correspondent à ta sélection (${n.pct}%). Clic : ouvrir la fiche ; ✕ : écarter.`;
  },

  montrerLigne(id) {
    const n = this.noeuds.find(x => x.id === id);
    if (!n) return;
    const courts = [...n.courts].map(c => (DiagSignes.courtsInfo.get(c) || {}).label || c);
    this.info.innerHTML = `<strong>${escapeHtml(n.text)}</strong>` +
      (courts.length ? `<br>Signes courts : ${escapeHtml(courts.join(" · "))}` : "") +
      `<br>Dans : ${escapeHtml([...new Set(n.syns)].join(" ; "))}${n.sel ? " — <em>correspond à ta sélection</em>" : ""}`;
  },

  dessiner() {
    const D = DiagSignes;
    const etat = document.getElementById("g-etat");
    if (!D.aSelection()) {
      this.vp.innerHTML = `<text x="${this.largeur / 2}" y="${this.hauteur / 2}" text-anchor="middle" class="g-vide">Coche au moins un signe (court ou complet) pour voir le graphe.</text>`;
      this.vp.removeAttribute("transform");
      etat.textContent = "";
      return;
    }
    const nbSyn = this.noeuds.filter(n => n.type === "syn").length;
    etat.textContent = `${nbSyn} syndrome(s) affiché(s) sur ${this.total}`;
    document.getElementById("g-plus-synd").style.display = this.total > nbSyn ? "" : "none";
    if (!this.total) { this.vp.innerHTML = `<text x="0" y="0" text-anchor="middle" class="g-vide">Aucun syndrome ne correspond à cette sélection.</text>`; return; }
    let h = "";
    this.liens.forEach((l, i) => {
      if (l.type === "in") h += `<line data-l="${i}" class="g-lien-in" x1="${l.a.x.toFixed(1)}" y1="${l.a.y.toFixed(1)}" x2="${l.b.x.toFixed(1)}" y2="${l.b.y.toFixed(1)}" stroke-width="${Math.min(6, 1 + l.n * 0.8).toFixed(1)}"/>`;
      else h += `<line data-l="${i}" class="g-lien${l.sel ? " g-lien-sel" : ""}" x1="${l.a.x.toFixed(1)}" y1="${l.a.y.toFixed(1)}" x2="${l.b.x.toFixed(1)}" y2="${l.b.y.toFixed(1)}"/>`;
    });
    this.noeuds.filter(n => n.type === "row").forEach(n => {
      const commun = n.syns.length > 1;
      h += `<g data-r="${escapeHtml(n.id)}" data-nid="${escapeHtml(n.id)}" class="g-ligne"><circle class="g-pt-c${n.sel ? " sel" : ""}${commun ? " com" : ""}" cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="${n.r}"/>` +
        `<text class="g-lab-r" x="${(n.x + n.r + 3).toFixed(1)}" y="${(n.y + 3).toFixed(1)}">${escapeHtml(n.lab)}</text></g>`;
    });
    this.noeuds.filter(n => n.type === "syn").forEach(n => {
      const nom = n.nom, w = n.w;
      const coul = DOM_COUL[n.sd.entry.domaine] || "#888";
      h += `<g class="g-syn" data-nid="${escapeHtml(n.id)}" data-syn="${escapeHtml(D.cleSynd(n.sd))}" transform="translate(${n.x.toFixed(1)},${n.y.toFixed(1)})">` +
        `<rect x="${-w / 2}" y="-13" width="${w}" height="26" rx="5" style="stroke:${coul}"/>` +
        `<text class="g-syn-nom" x="${-w / 2 + 8}" y="4">${escapeHtml(nom)}</text>` +
        `<text class="g-syn-pct" x="${w / 2 - 24}" y="4" text-anchor="end">${n.pct}%</text>` +
        `<g class="g-x" data-x="${escapeHtml(D.cleSynd(n.sd))}"><title>Écarter ce syndrome</title><circle cx="${w / 2 - 11}" cy="0" r="8"/><text x="${w / 2 - 11}" y="3.5" text-anchor="middle">✕</text></g>` +
        `<title>${escapeHtml(n.label)} — ${n.pct}% (${n.matched.size} ligne(s) sur ${n.sd.signKeys.size})</title></g>`;
    });
    this.noeuds.filter(n => n.type === "in").forEach(n => {
      const nom = n.label, w = n.w;
      h += `<g class="g-in${n.court ? " court" : ""}" data-nid="${escapeHtml(n.id)}" data-in="${escapeHtml(n.id)}" transform="translate(${n.x.toFixed(1)},${n.y.toFixed(1)})"><rect x="${-w / 2}" y="-14" width="${w}" height="28" rx="14"/>` +
        `<text x="0" y="4" text-anchor="middle">${escapeHtml(nom)}</text><title>${escapeHtml(n.plein || n.label)} — clic pour retirer de la sélection</title></g>`;
    });
    this.vp.innerHTML = h;
    this.elN = new Map([...this.vp.querySelectorAll("[data-nid]")].map(e => [e.dataset.nid, e]));
    this.elL = [...this.vp.querySelectorAll("line[data-l]")];
    this.noeuds.forEach(n => { n.liensIdx = []; });
    this.liens.forEach((l, i) => { l.a.liensIdx.push(i); l.b.liensIdx.push(i); });
    // étiquettes des lignes : on retient les éléments pour pouvoir masquer celles qui se chevauchent
    this.etiq = [...this.vp.querySelectorAll(".g-ligne")].map(g => {
      const n = this.noeuds.find(x => x.id === g.dataset.r);
      return { n, el: g.querySelector(".g-lab-r"), prio: (n.sel ? 100 : 0) + n.syns.length * 10 - (n.courts.size ? 0 : 5) };
    });
    this.appliquer();
  },

  // masque les étiquettes de lignes qui recouvriraient un rectangle ou une autre étiquette (calcul à partir des coordonnées, sans lire le DOM)
  declutter() {
    if (!this.etiq || !this.etiq.length) return;
    const v = this.vue, W = this.largeur, H = this.hauteur;
    if (v.k < 1.0) return;
    const boites = this.noeuds.filter(n => n.type !== "row").map(n => [n.x * v.k + v.x - (n.w / 2) * v.k, n.y * v.k + v.y - (n.h / 2) * v.k, n.w * v.k, n.h * v.k]);
    this.etiq.slice().sort((a, b) => b.prio - a.prio).forEach(e => {
      const n = e.n, taille = (v.k >= 2.2 ? 7 : 9) * v.k, w = e.el.textContent.length * taille * 0.56 + 4, h = taille * 1.25;
      const x = n.x * v.k + v.x + (n.r + 3) * v.k, y = n.y * v.k + v.y - h * 0.7;
      let ok = x + w > 0 && x < W && y + h > 0 && y < H;
      if (ok) for (const b of boites) if (x < b[0] + b[2] && x + w > b[0] && y < b[1] + b[3] && y + h > b[1]) { ok = false; break; }
      if (ok) boites.push([x, y, w, h]);
      e.el.style.display = ok ? "" : "none";
    });
  },
};
GrapheSignes.init();

document.getElementById("ds-search").addEventListener("input", (e) => DiagSignes.renderAvailable(e.target.value));
document.querySelector('.tab-btn[data-tab="diag-signes"]').addEventListener("click", () => { DiagSignes.ensureLoaded(); ZonesCorps.ensureLoaded(); });

/* ===== « Quelle zone du corps est touchée ? » : zones -> canaux dont le trajet passe par là =====
   Données : syndromes/canaux/zones.json (généré par zones_canaux.py d'après les trajets des fiches du carnet). */
const ZonesCorps = {
  data: null,
  selected: new Set(),

  async ensureLoaded() {
    if (this.data) return;
    try {
      this.data = await Store.readJSON("syndromes/canaux/zones.json");
    } catch (e) {
      document.getElementById("zc-chips").innerHTML = `<p class="muted">Zones pas encore générées (${escapeHtml(e.message)}).</p>`;
      return;
    }
    await DiagSignes.ensureLoaded();       // les signes des fiches de canaux servent aux sous-options
    this.buildSignIndex();
    this.renderChips();
    this.renderSousOptions();
    this.renderResults();
  },

  labelOf(id) { return (this.data.zones.find(z => z.id === id) || {}).label || id; },

  norm(t) {
    return String(t || "").toLowerCase().replace(/œ/g, "oe").replace(/[’‘]/g, "'").normalize("NFD").replace(/[̀-ͯ]/g, "");
  },

  // zone -> signes précis des tableaux du carnet (canaux : régulier, luo, tendineux) qui citent cette zone
  buildSignIndex() {
    this.signesParZone = {};
    // motifs explicites (zone nommée dans le signe) + motifs déduits (« miction » -> bas-ventre, « tympanisme » -> abdomen…)
    const motifs = this.data.zones.map(z => [z.id, z.motifs.map(p => new RegExp(p)), (z.motifs_implicites || []).map(p => new RegExp(p))]);
    const types = [["regulier", "régulier"], ["luo", "luo"], ["grand_luo", "grand luo"], ["tendineux", "tendineux"]];
    DiagSignes.syndromesData.filter(sd => sd.entry.domaine === "canaux").forEach(sd => {
      const d = sd.detail;
      types.forEach(([cle, nomType]) => {
        ((d[cle] || {}).lignes || []).forEach(l => {
          if (l.generique || !l.symptome) return;
          const [txt] = dsSplitSigns(l.symptome);
          const key = txt && dsNormalizeKey(txt);
          if (!key || !DiagSignes.signIndex.has(key)) return;
          const n = this.norm(l.symptome);
          motifs.forEach(([zid, res, resImp]) => {
            const explicite = res.some(r => r.test(n));
            if (!explicite && !resImp.some(r => r.test(n))) return;
            const liste = this.signesParZone[zid] || (this.signesParZone[zid] = new Map());
            const ent = liste.get(key) || { key, label: DiagSignes.signIndex.get(key), origines: [], mecanismes: [], implicite: true };
            if (explicite) ent.implicite = false;
            ent.origines.push(`${d.code} · ${nomType}`);
            if (l.mecanisme) ent.mecanismes.push(l.mecanisme);
            liste.set(key, ent);
          });
        });
      });
    });
  },

  // sous-options : pour chaque zone choisie, les signes précis du carnet qui la citent (cochables, partagés avec « Signes cliniques »)
  renderSousOptions() {
    const el = document.getElementById("zc-signes");
    if (!el) return;
    if (!this.selected.size) { el.innerHTML = ""; return; }
    el.innerHTML = `<h4 class="sec-sub">Précise le signe (tableaux du carnet)</h4>` + [...this.selected].map(zid => {
      const liste = [...((this.signesParZone || {})[zid] || new Map()).values()].sort((a, b) => a.label.localeCompare(b.label, "fr"));
      const corps = liste.length
        ? `<div class="ds-cat-chips">${liste.map(s => `<button type="button" class="ds-chip${DiagSignes.selected.has(s.key) ? " on" : ""}" data-k="${escapeHtml(s.key)}" aria-pressed="${DiagSignes.selected.has(s.key)}" title="${escapeHtml(s.mecanismes.join(" ; "))}">${escapeHtml(s.label)} <span class="tag-gen">${escapeHtml([...new Set(s.origines)].join(", "))}${s.implicite ? " · zone déduite" : ""}</span></button>`).join("")}</div>`
        : `<p class="muted">Aucun signe des tableaux du carnet ne cite cette zone.</p>`;
      return `<details class="zc-sous" open><summary>${escapeHtml(this.labelOf(zid))} (${liste.length})</summary>${corps}</details>`;
    }).join("");
    el.querySelectorAll("[data-k]").forEach(b => b.addEventListener("click", () => DiagSignes.toggle(b.dataset.k)));
  },

  toggle(id) {
    if (this.selected.has(id)) this.selected.delete(id); else this.selected.add(id);
    this.renderChips();
    this.renderSousOptions();
    this.renderResults();
    if (DiagSignes.loaded) DiagSignes.renderResults();
  },

  clear() {
    this.selected.clear();
    this.renderChips();
    this.renderSousOptions();
    this.renderResults();
    if (DiagSignes.loaded) DiagSignes.renderResults();
  },

  renderChips() {
    const host = document.getElementById("zc-chips");
    host.innerHTML = this.data.groupes.map(g =>
      `<div class="ds-cat-block"><h4 class="sec-sub">${escapeHtml(g.label)}</h4><div class="ds-cat-chips">` +
      g.zones.map(id => `<button type="button" class="ds-chip${this.selected.has(id) ? " on" : ""}" data-z="${escapeHtml(id)}" aria-pressed="${this.selected.has(id)}">${escapeHtml(this.labelOf(id))}</button>`).join("") +
      `</div></div>`).join("") +
      (this.selected.size ? `<button type="button" class="edit-toggle-btn" id="zc-clear">Effacer les zones</button>` : "");
    host.querySelectorAll("[data-z]").forEach(b => b.addEventListener("click", () => this.toggle(b.dataset.z)));
    const c = document.getElementById("zc-clear");
    if (c) c.addEventListener("click", () => this.clear());
  },

  // zones sélectionnées traversées par le canal (labels), pour l'affichage dans les résultats par signes
  couvertes(canalId) {
    if (!this.data || !this.selected.size) return [];
    const c = this.data.canaux[canalId];
    return c ? [...this.selected].filter(z => c.zones[z]).map(z => this.labelOf(z)) : [];
  },

  renderResults() {
    const el = document.getElementById("zc-results");
    if (!this.selected.size) { el.innerHTML = `<p class="muted">Aucune zone sélectionnée.</p>`; return; }
    const lignes = Object.entries(this.data.canaux).map(([id, c]) => {
      const trouvees = [...this.selected].filter(z => c.zones[z]);
      return { id, c, trouvees };
    }).filter(x => x.trouvees.length)
      .sort((a, b) => b.trouvees.length - a.trouvees.length || a.c.nom.localeCompare(b.c.nom, "fr"));
    if (!lignes.length) { el.innerHTML = `<p class="muted">Aucun canal du carnet ne passe par ces zones.</p>`; return; }
    const n = this.selected.size;
    el.innerHTML = lignes.map(({ id, c, trouvees }) => {
      const pct = Math.round((trouvees.length / n) * 100);
      return `
      <div class="ds-result zc-result" data-id="${escapeHtml(id)}">
        <div class="ds-result-top">
          <span class="ds-result-name">Canal ${escapeHtml(c.nom)} (${escapeHtml(c.code)})</span>
          <span class="ds-result-pct" title="${trouvees.length} zone(s) sélectionnée(s) sur ${n} traversée(s) par ce canal">${pct}%</span>
        </div>
        <div class="ds-result-bar-wrap"><div class="ds-result-bar" style="width:${pct}%;"></div></div>
        <p class="ds-result-matched">${trouvees.map(z => {
          const types = [...new Set(c.zones[z].map(t => t.type))].join(", ");
          return `<strong>${escapeHtml(this.labelOf(z))}</strong> <span class="muted">(${escapeHtml(types)})</span>`;
        }).join(" · ")}</p>
        <details class="zc-extraits"><summary>Passages du trajet</summary>${trouvees.map(z =>
          c.zones[z].map(t => `<p class="muted"><strong>${escapeHtml(this.labelOf(z))}</strong> — ${escapeHtml(t.type)} : ${escapeHtml(t.extrait)}</p>`).join("")).join("")}</details>
      </div>`;
    }).join("") +
      `<p class="muted" data-aide>${escapeHtml(this.data.note || "")}</p>`;
    el.querySelectorAll(".zc-result").forEach(div => div.addEventListener("click", ev => {
      if (ev.target.closest("details")) return;
      const entry = Syndromes.entries.find(e => e.id === div.dataset.id && e.domaine === "canaux");
      if (!entry) return;
      // section à montrer : celle des signes cochés s'il y en a pour ce canal, sinon celle(s) des types de trajet qui passent par les zones choisies
      const sd = DiagSignes.syndromesData.find(x => x.entry === entry);
      let sections = sd && DiagSignes.aSelection() ? Syndromes.sectionsPourSignes(sd.detail, DiagSignes.clesActives(sd)) : [];
      if (!sections.length) {
        const c = this.data.canaux[entry.id];
        const types = new Set([...this.selected].filter(z => c && c.zones[z]).flatMap(z => c.zones[z].map(t => t.type)));
        sections = [["regulier", t => t.startsWith("régulier")], ["luo", t => t === "luo"], ["grand_luo", t => t === "grand luo"], ["tendineux", t => t === "tendineux"]]
          .filter(([, test]) => [...types].some(test)).map(([k]) => k);
      }
      PostIt.open(entry, { sections });
    }));
  }
};

/* ===== Fiches flottantes (« post-it ») : la fiche d'un syndrome s'ouvre par-dessus la page, déplaçable, plusieurs à la fois ===== */
const PostIt = {
  ouverts: new Map(),     // "domaine/id" -> élément
  zMax: 300,

  // Montre dans la fiche la/les section(s) demandée(s) (canal régulier, luo, grand luo, tendineux) : défilement + cadre
  cibler(el, sections) {
    const corps = el.querySelector(".postit-corps");
    corps.querySelectorAll(".postit-cible").forEach(s => s.classList.remove("postit-cible"));
    const cibles = (sections || []).map(k => corps.querySelector(`[data-section="${k}"]`)).filter(Boolean);
    if (!cibles.length) return;
    cibles.forEach(s => s.classList.add("postit-cible"));
    const aller = () => {
      if (el._interagi || !cibles[0].isConnected) return;
      corps.scrollTop += cibles[0].getBoundingClientRect().top - corps.getBoundingClientRect().top - 8;
    };
    el._interagi = false;
    if (!el._ecoute) {      // dès que l'utilisatrice touche / fait défiler la fiche, on ne la recale plus
      el._ecoute = true;
      ["wheel", "touchstart", "pointerdown", "keydown"].forEach(ev => corps.addEventListener(ev, () => { el._interagi = true; }, { passive: true }));
    }
    aller();
    // sur téléphone, la mise en page bouge encore juste après l'ouverture (polices, tableaux) : on se recale
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(aller);
    [120, 400, 1000].forEach(t => setTimeout(aller, t));
  },

  mobile() { return window.innerWidth < 640; },

  async open(entry, opts = {}) {
    const cle = `${entry.domaine}/${entry.chemin}`;
    if (this.ouverts.has(cle)) {
      const el = this.ouverts.get(cle);
      this.devant(el);
      this.cibler(el, opts.sections);
      return;
    }
    const n = this.ouverts.size;
    const el = document.createElement("div");
    el.className = "postit";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", entry.nom);
    const etroit = window.innerWidth < 640;
    el.style.top = (Math.min(70 + n * 28, window.innerHeight - 200)) + "px";
    el.style.left = etroit ? "3vw" : Math.max(8, window.innerWidth - Math.min(560, window.innerWidth * 0.94) - 20 - n * 30) + "px";
    el.innerHTML = `<div class="postit-tete"><span class="postit-titre">${escapeHtml(entry.nom)}</span>` +
      `<button type="button" class="postit-comparer" title="Ajouter au comparateur" aria-label="Comparer">⇄</button>` +
      `<button type="button" class="postit-ouvrir" title="Ouvrir dans l'onglet Syndromes">↗</button>` +
      `<button type="button" class="postit-fermer" title="Fermer" aria-label="Fermer">✕</button></div>` +
      `<div class="postit-corps formule-detail"><p class="muted">Chargement...</p></div>`;
    document.body.appendChild(el);
    this.ouverts.set(cle, el);
    this.devant(el);
    this.deplacable(el);
    el.dataset.cle = cle;
    el.dataset.titre = entry.nom;
    el.querySelector(".postit-fermer").addEventListener("click", () => this.fermer(cle));
    el.querySelector(".postit-comparer").addEventListener("click", () => Comparateur.ajouterSyndrome(entry));
    el.querySelector(".postit-ouvrir").addEventListener("click", () => {
      document.querySelector('.tab-btn[data-tab="syndromes"]').click();
      Syndromes.showDetail(entry);
    });
    el.addEventListener("pointerdown", () => this.devant(el));
    this.barre();
    this.synchro();
    try {
      const d = await Store.readJSON(`syndromes/${entry.domaine}/${entry.chemin}`);
      el.querySelector(".postit-corps").innerHTML = Syndromes.renderSyndrome(d, entry.domaine);
      this.cibler(el, opts.sections);
    } catch (e) {
      el.querySelector(".postit-corps").innerHTML = `<p class="muted">Impossible de charger la fiche (${escapeHtml(e.message)}).</p>`;
    }
  },

  devant(el) {
    el.style.zIndex = ++this.zMax;
    if (el.dataset.cle && this.actif !== el.dataset.cle) { this.actif = el.dataset.cle; this.synchro(); }
  },

  fermer(cle) {
    const el = this.ouverts.get(cle);
    if (el) el.remove();
    this.ouverts.delete(cle);
    if (this.actif === cle) this.actif = [...this.ouverts.keys()].pop() || null;
    this.barre();
    this.synchro();
  },

  // Sur téléphone : une seule fiche visible à la fois, avec une rangée d'onglets (un par fiche ouverte) pour passer de l'une à l'autre.
  // Sur grand écran : fiches flottantes, pas d'onglets.
  synchro() {
    let rang = document.getElementById("postit-onglets");
    const mob = this.mobile() && this.ouverts.size > 0;
    document.body.classList.toggle("postit-mobile", mob);
    if (!mob) {
      if (rang) rang.remove();
      this.ouverts.forEach(el => el.classList.remove("postit-cache"));
      return;
    }
    if (!this.actif || !this.ouverts.has(this.actif)) this.actif = [...this.ouverts.keys()].pop();
    if (!rang) { rang = document.createElement("div"); rang.id = "postit-onglets"; rang.setAttribute("role", "tablist"); document.body.appendChild(rang); }
    rang.style.zIndex = this.zMax + 5;
    rang.innerHTML = [...this.ouverts.entries()].map(([cle, el]) =>
      `<button type="button" role="tab" class="postit-onglet${cle === this.actif ? " actif" : ""}" aria-selected="${cle === this.actif}" data-cle="${escapeHtml(cle)}">${escapeHtml(dsCut(el.dataset.titre || cle, 22))}</button>`).join("") +
      `<button type="button" class="postit-onglet postit-tout" aria-label="Fermer toutes les fiches">Tout fermer ✕</button>`;
    rang.querySelectorAll("[data-cle]").forEach(b => b.addEventListener("click", () => { this.actif = b.dataset.cle; this.synchro(); }));
    rang.querySelector(".postit-tout").addEventListener("click", () => this.toutFermer());
    this.ouverts.forEach((el, cle) => el.classList.toggle("postit-cache", cle !== this.actif));
    const a = rang.querySelector(".actif");
    if (a && a.scrollIntoView) a.scrollIntoView({ inline: "nearest", block: "nearest" });
  },

  toutFermer() { [...this.ouverts.keys()].forEach(k => this.fermer(k)); },

  // barre flottante « Fermer les fiches (n) », visible dès qu'une fiche est ouverte
  barre() {
    let b = document.getElementById("postit-barre");
    if (!this.ouverts.size || this.mobile()) { if (b) b.remove(); return; }
    if (!b) {
      b = document.createElement("button");
      b.id = "postit-barre";
      b.type = "button";
      b.addEventListener("click", () => this.toutFermer());
      document.body.appendChild(b);
    }
    b.textContent = `Fermer les fiches (${this.ouverts.size})`;
    b.style.zIndex = this.zMax + 1;
  },

  deplacable(el) {
    const tete = el.querySelector(".postit-tete");
    let dx = 0, dy = 0, actif = false;
    tete.addEventListener("pointerdown", e => {
      if (e.target.closest("button") || this.mobile()) return;
      actif = true;
      dx = e.clientX - el.offsetLeft;
      dy = e.clientY - el.offsetTop;
      tete.setPointerCapture(e.pointerId);
      this.devant(el);
    });
    tete.addEventListener("pointermove", e => {
      if (!actif) return;
      const x = Math.min(Math.max(e.clientX - dx, 4 - el.offsetWidth + 80), window.innerWidth - 80);
      const y = Math.min(Math.max(e.clientY - dy, 0), window.innerHeight - 40);
      el.style.left = x + "px";
      el.style.top = y + "px";
    });
    const fin = () => { actif = false; };
    tete.addEventListener("pointerup", fin);
    tete.addEventListener("pointercancel", fin);
  }
};
window.addEventListener("resize", () => { if (PostIt.ouverts.size) { PostIt.barre(); PostIt.synchro(); } });
document.addEventListener("keydown", e => {
  if (e.key !== "Escape" || !PostIt.ouverts.size) return;
  const haut = [...PostIt.ouverts.entries()].sort((a, b) => b[1].style.zIndex - a[1].style.zIndex)[0];
  if (haut) PostIt.fermer(haut[0]);
});

/* ============================= Cas pratique ============================= */
const CasPratique = {
  cas: [],
  sources: {},
  rawIndex: null,
  _deepIndexed: false,
  _deepIndexing: false,

  ensureDeepIndexed() {
    if (this._deepIndexed || !this.cas.length) return Promise.resolve();
    if (!this._deepP) {
      this._deepIndexing = true;
      this._deepP = (async () => {
        await Promise.all(this.cas.filter(c => c._searchText === undefined).map(async c => {
          try {
            const d = await Store.readJSON("cas_pratique/" + c.chemin);
            c._searchText = flattenDetailText(d);
          } catch (err) { /* fiche indisponible pour l'instant */ }
        }));
        this._deepIndexing = false;
        if (this.cas.some(c => c._searchText === undefined)) this._deepP = null; else this._deepIndexed = true;
      })();
    }
    return this._deepP;
  },

  async load() {
    try {
      const idx = await Store.readJSON("cas_pratique/index.json");
      this.rawIndex = idx;
      this.cas = idx.cas || [];
      (idx.sources || []).forEach(s => this.sources[s.source_id] = s.livre);
    } catch (e) {
      document.getElementById("casp-list").innerHTML = `<li class="muted">Base pas encore prête (${e.message}).</li>`;
      return;
    }
    this.renderList(this.cas);
  },

  search(query) {
    const q = (query || "").trim().toLowerCase();
    if (!q) return this.cas;
    return this.cas.filter(c => (c.resume_court || "").toLowerCase().includes(q) || (c.titre_original || "").toLowerCase().includes(q));
  },

  renderList(list) {
    const ul = document.getElementById("casp-list");
    ul.innerHTML = "";
    list.forEach(c => {
      const li = document.createElement("li");
      li.innerHTML = `<span class="fl-pinyin">${escapeHtml(c.titre_original || c.id)}</span>
        <span class="fl-syndrome">${escapeHtml(this.sources[c.source_id] || c.source_id)}</span>`;
      li.addEventListener("click", () => this.showDetail(c, li));
      ul.appendChild(li);
    });
    document.getElementById("casp-count").textContent = list.length + " cas";
  },

  async showDetail(entry, liEl) {
    document.querySelectorAll("#casp-list li").forEach(li => li.classList.remove("selected"));
    if (liEl) liEl.classList.add("selected");
    const detail = document.getElementById("casp-detail");
    detail.innerHTML = "<p class='muted'>Chargement...</p>";
    try {
      const d = await Store.readJSON("cas_pratique/" + entry.chemin);
      detail.innerHTML = this.renderCas(d, entry);
      addEditControls(detail, "cas_pratique/" + entry.chemin, d, {
        onSaved: async (parsed) => {
          if (!this.rawIndex.cas) this.rawIndex.cas = [];
          const arr = this.rawIndex.cas;
          const i = arr.findIndex(x => x.id === entry.id);
          const patch = { titre_original: parsed.titre_original, resume_court: parsed.resume_court };
          if (i >= 0) Object.assign(arr[i], patch); else arr.push({ id: parsed.id || entry.id, chemin: entry.chemin, source_id: entry.source_id, ...patch });
          await Store.writeJSON("cas_pratique/index.json", this.rawIndex);
          const cIdx = this.cas.findIndex(c => c.id === entry.id);
          if (cIdx >= 0) Object.assign(this.cas[cIdx], patch);
          this.renderList(this.search(document.getElementById("casp-search").value));
          await this.showDetail(entry, liEl);
        }
      });
      const btn = document.getElementById("casp-reveal-btn");
      if (btn) btn.addEventListener("click", () => {
        document.getElementById("casp-corrige").style.display = "block";
        btn.style.display = "none";
      });
    } catch (e) {
      detail.innerHTML = `<p class="muted">Impossible de charger la fiche (${e.message}).</p>`;
    }
  },

  renderCas(d, entry) {
    const verif = (d.a_verifier && d.a_verifier.length)
      ? `<section><h3>À vérifier contre la source</h3>${d.a_verifier.map(v => `<span class="tag-verifier">⚠ ${escapeHtml(v)}</span>`).join("")}</section>`
      : "";
    return `
      <h2>${escapeHtml(d.titre_original || entry.id)}</h2>
      <p class="muted">${escapeHtml(this.sources[entry.source_id] || "")}</p>
      <section><h3>Présentation clinique (énoncé)</h3><div class="tcm-text">${formatTcmText(d.presentation_clinique)}</div></section>
      <button type="button" id="casp-reveal-btn" class="cas-toolbar-btn-reveal">👁 Révéler le corrigé</button>
      <div id="casp-corrige" style="display:none;">
        <section><h3>Diagnostic de l'auteur</h3><div class="tcm-text">${formatTcmText(d.diagnostic_du_livre)}</div></section>
        ${d.raisonnement_diagnostique ? `<section><h3>Raisonnement diagnostique</h3><div class="tcm-text">${formatTcmText(d.raisonnement_diagnostique)}</div></section>` : ""}
        ${d.traitement_propose ? `<section><h3>Traitement proposé</h3><div class="tcm-text">${formatTcmText(d.traitement_propose)}</div></section>` : ""}
        ${d.resultat_ou_suivi ? `<section><h3>Résultat / suivi</h3><div class="tcm-text">${formatTcmText(d.resultat_ou_suivi)}</div></section>` : ""}
        ${d.lecon_cle ? `<section><h3>Leçon clé</h3><div class="tcm-text">${formatTcmText(d.lecon_cle)}</div></section>` : ""}
        ${verif}
      </div>
      <p class="muted">Source : ${escapeHtml((d.source && d.source.livre) || "?")}${d.source && d.source.chapitre_ou_page ? " — " + escapeHtml(d.source.chapitre_ou_page) : ""}</p>
    `;
  }
};

document.getElementById("casp-search").addEventListener("input", (e) => CasPratique.renderList(CasPratique.search(e.target.value)));
CasPratique.load().then(() => CasPratique.ensureDeepIndexed());

/* ============================= TDAH (page transversale) ============================= */
// Construit le HTML d'une fiche-type (TDAH ou Dépression/Anxiété/Insomnie) — même structure des deux
// côtés, factorisée ici pour éviter la duplication qui existait entre loadTdahPage et loadDepressionPage.
function renderPsyTypeCard(t, idPrefix) {
  const signes = (t.signes_cles && t.signes_cles.length)
    ? `<h4 class="sec-sub">Signes clés</h4><ul class="tcm-list">${t.signes_cles.map(s => `<li>${tcmHighlightInline(escapeHtml(s))}</li>`).join("")}</ul>` : "";
  let points = "";
  if (t.points && t.points.length) {
    points = `<h4 class="sec-sub">Points / associations proposés</h4><ul class="tcm-list">${t.points.map(p =>
      `<li><strong>${escapeHtml(p.points || "")}</strong> — ${tcmHighlightInline(escapeHtml(p.justification || ""))}<br><span class="muted">Source : ${escapeHtml(p.source_precise || "")}</span></li>`
    ).join("")}</ul>`;
  } else if (t.points_note) {
    points = `<h4 class="sec-sub">Points / associations proposés</h4><p class="muted">${escapeHtml(t.points_note)}</p>`;
  }
  if (t.points && t.points.length && t.points_note) {
    points += `<p class="muted">${escapeHtml(t.points_note)}</p>`;
  }
  const principe = t.principe_traitement ? `<h4 class="sec-sub">Principe de traitement</h4><p>${tcmHighlightInline(escapeHtml(t.principe_traitement))}</p>` : "";
  let pharma = "";
  if (t.pharmacopee && t.pharmacopee.length) {
    pharma = `<h4 class="sec-sub">Pharmacopée</h4>` + t.pharmacopee.map(p => {
      const comp = (p.composition || []).map(c => `<tr><td>${escapeHtml(c.substance || "")}</td><td>${escapeHtml(c.dose || "")}</td><td>${escapeHtml(c.role || "")}</td></tr>`).join("");
      const mods = (p.modifications && p.modifications.length)
        ? `<h4 class="sec-sub">Modifications</h4><ul class="tcm-list">${p.modifications.map(m => `<li>${tcmHighlightInline(escapeHtml(m))}</li>`).join("")}</ul>` : "";
      const contreInd = (p.contre_indications && p.contre_indications.length)
        ? `<div class="tdah-contre-ind"><strong>⚠ Contre-indications / précautions</strong><ul class="tcm-list">${p.contre_indications.map(ci => `<li>${tcmHighlightInline(escapeHtml(ci))}</li>`).join("")}</ul></div>` : "";
      return `<p><span class="tcm-formule">${escapeHtml(p.nom_pinyin || "")}</span></p>
        ${comp ? `<table><thead><tr><th>Substance</th><th>Dose</th><th>Rôle</th></tr></thead><tbody>${comp}</tbody></table>` : ""}
        ${p.indication_precise ? `<p>${tcmHighlightInline(escapeHtml(p.indication_precise))}</p>` : ""}
        ${contreInd}
        ${p.preparation ? `<p class="muted">${escapeHtml(p.preparation)}</p>` : ""}
        ${mods}`;
    }).join("<hr>");
  }
  const pharmaNote = t.pharmacopee_note ? `<p class="muted">${escapeHtml(t.pharmacopee_note)}</p>` : "";
  return `<details class="depression-type-details" id="${idPrefix}-${escapeHtml(t.id || slugify(t.nom))}">
    <summary><h3>${escapeHtml(t.nom)}</h3><p class="muted">${escapeHtml(t.approche || "")}</p></summary>
    <div class="depression-type-body">
      ${t.mecanisme ? `<p>${tcmHighlightInline(escapeHtml(t.mecanisme))}</p>` : ""}
      ${signes}${principe}${points}${pharma}${pharmaNote}
      <p class="muted">Source : ${escapeHtml((t.source && t.source.origine) || "")} (${escapeHtml((t.source && t.source.fichier) || "")})</p>
    </div>
  </details>`;
}

// Construit l'index cliquable en haut d'une page psy (TDAH ou Dépression/Anxiété/Insomnie) et câble
// les clics pour ouvrir la fiche correspondante et y défiler.
function renderPsyIndex(el, types, idPrefix) {
  const index = types.map(t => {
    const id = idPrefix + "-" + escapeHtml(t.id || slugify(t.nom));
    return `<li><a href="#${id}" data-target="${id}">${escapeHtml(t.nom)}</a></li>`;
  }).join("");
  el.querySelectorAll(".depression-index a").forEach(a => {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const target = document.getElementById(a.dataset.target);
      if (target) {
        target.open = true;
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });
  return `<nav class="depression-index"><h4 class="sec-sub">Index — clique pour ouvrir et aller directement à un tableau</h4><ol>${index}</ol></nav>`;
}

async function loadTdahPage() {
  const el = document.getElementById("tdah-detail");
  try {
    const d = await Store.readJSON("tdah_transversal.json");
    window.TdahData = d;
    const types = d.types || [];
    const typesHtml = types.map(t => renderPsyTypeCard(t, "psy-tdah")).join("");
    el.innerHTML = `
      <h2>${escapeHtml(d.titre)}</h2>
      <p class="muted"><em>${escapeHtml(d.avertissement || "")}</em></p>
      <nav class="depression-index"><h4 class="sec-sub">Index — clique pour ouvrir et aller directement à un tableau</h4><ol>${types.map(t => `<li><a href="#psy-tdah-${escapeHtml(t.id || slugify(t.nom))}" data-target="psy-tdah-${escapeHtml(t.id || slugify(t.nom))}">${escapeHtml(t.nom)}</a></li>`).join("")}</ol></nav>
      ${typesHtml}
    `;
    el.querySelectorAll(".depression-index a").forEach(a => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const target = document.getElementById(a.dataset.target);
        if (target) { target.open = true; target.scrollIntoView({ behavior: "smooth", block: "start" }); }
      });
    });
    addEditControls(el, "tdah_transversal.json", d, { onSaved: () => loadTdahPage() });
  } catch (e) {
    el.innerHTML = `<p class="muted">Page pas encore prête (${e.message}).</p>`;
  }
}
loadTdahPage();

/* ============================= Dépression / Anxiété / Insomnie (page transversale, 3 sous-onglets) ============================= */
// Les 13 types de data/depression_anxiete_insomnie_transversal.json sont tagués par thème(s) (champ
// "themes": ["depression","anxiete","insomnie"], un type peut appartenir à plusieurs). Cette fonction
// charge le fichier une fois par thème et n'affiche que les types concernés — TDAH, Dépression, Anxiété
// et Insomnie restent 4 boutons bien séparés dans "Tableaux Psy", jamais fusionnés entre eux.
async function loadPsyTransversalTheme(elId, theme) {
  const el = document.getElementById(elId);
  try {
    const d = await Store.readJSON("depression_anxiete_insomnie_transversal.json");
    window.DepressionAnxieteInsomnieData = d;
    const types = (d.types || []).filter(t => (t.themes || []).includes(theme));
    const idPrefix = "psy-" + theme;
    const typesHtml = types.map(t => renderPsyTypeCard(t, idPrefix)).join("");
    el.innerHTML = `
      <h2>${escapeHtml(d.titre)}</h2>
      <p class="muted"><em>${escapeHtml(d.avertissement || "")}</em></p>
      <nav class="depression-index"><h4 class="sec-sub">Index — clique pour ouvrir et aller directement à un tableau</h4><ol>${types.map(t => `<li><a href="#${idPrefix}-${escapeHtml(t.id || slugify(t.nom))}" data-target="${idPrefix}-${escapeHtml(t.id || slugify(t.nom))}">${escapeHtml(t.nom)}</a></li>`).join("")}</ol></nav>
      ${typesHtml}
    `;
    el.querySelectorAll(".depression-index a").forEach(a => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const target = document.getElementById(a.dataset.target);
        if (target) { target.open = true; target.scrollIntoView({ behavior: "smooth", block: "start" }); }
      });
    });
    addEditControls(el, "depression_anxiete_insomnie_transversal.json", d, { onSaved: () => loadPsyTransversalTheme(elId, theme) });
  } catch (e) {
    el.innerHTML = `<p class="muted">Page pas encore prête (${e.message}).</p>`;
  }
}
loadPsyTransversalTheme("depression-detail", "depression");
loadPsyTransversalTheme("anxiete-detail", "anxiete");
loadPsyTransversalTheme("insomnie-detail", "insomnie");

document.getElementById("tableaux-psy-switch").addEventListener("click", (e) => {
  const btn = e.target.closest(".cat-chip");
  if (!btn) return;
  document.querySelectorAll("#tableaux-psy-switch .cat-chip").forEach(c => c.classList.remove("active"));
  btn.classList.add("active");
  document.querySelectorAll(".tableaux-psy-subpanel").forEach(p => p.classList.remove("active"));
  document.getElementById("subtab-" + btn.dataset.subtab).classList.add("active");
});

/* ============================= Images locales (dossier choisi sur l'appareil) ============================= */
// Pour la copie hébergée (PWA sans dossier data/ local) : laisse charger les images
// directement depuis un dossier du téléphone via le sélecteur de dossier du navigateur,
// sans jamais transiter par le dépôt GitHub (qui exclut volontairement les images).
const LocalImages = {
  map: new Map(), // relPath ("P/P1.jpg") -> object URL (session-live cache, rebuilt from IndexedDB on load)
  db: null,

  openDB() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("mtc_local_images", 1);
      req.onupgradeneeded = () => { req.result.createObjectStore("images"); };
      req.onsuccess = () => { this.db = req.result; resolve(this.db); };
      req.onerror = () => reject(req.error);
    });
  },

  // image d'un point : chemin exact (« DM/DM4.jpg »), sinon tolérance sur le dossier choisi : « images/DM/DM4.jpg » (dossier parent choisi)
  // ou « DM4.jpg » seul (le sélecteur du téléphone ne donne pas les sous-dossiers) ; les noms de fichiers sont uniques (DM4.jpg, AnMian.jpg…)
  urlFor(relPath) {
    if (this.map.has(relPath)) return this.map.get(relPath);
    const suf = "/" + relPath;
    for (const [k, u] of this.map) if (k.endsWith(suf)) return u;
    if (!this._parNom) {
      this._parNom = new Map();
      for (const [k, u] of this.map) { const b = k.split("/").pop(); this._parNom.set(b, this._parNom.has(b) ? null : u); }       // null = nom en double : ambigu, on ne devine pas
    }
    return this._parNom.get(relPath.split("/").pop()) || null;
  },

  relPathFor(file) {
    const full = file.webkitRelativePath || file.name;
    // webkitRelativePath commence toujours par le nom du dossier choisi (ex "images/P/P1.jpg") ;
    // on retire ce premier segment pour retrouver le chemin relatif attendu ("P/P1.jpg").
    const parts = full.split("/");
    return parts.length > 1 ? parts.slice(1).join("/") : full;
  },

  async loadFiles(fileList) {
    this.map.forEach(url => URL.revokeObjectURL(url));
    this.map.clear();
    this._parNom = null;
    const db = await this.openDB();
    const tx = db.transaction("images", "readwrite");
    const store = tx.objectStore("images");
    let count = 0;
    for (const file of fileList) {
      const relPath = this.relPathFor(file);
      if (!/\.(jpe?g|png|webp|gif)$/i.test(relPath)) continue;
      this.map.set(relPath, URL.createObjectURL(file));
      store.put(file, relPath);
      count++;
    }
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
    return count;
  },

  async loadFromDB() {
    const db = await this.openDB();
    const tx = db.transaction("images", "readonly");
    const store = tx.objectStore("images");
    const keys = await new Promise((resolve, reject) => {
      const req = store.getAllKeys();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (!keys.length) return 0;
    const values = await new Promise((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    this.map.forEach(url => URL.revokeObjectURL(url));
    this.map.clear();
    this._parNom = null;
    keys.forEach((key, i) => this.map.set(key, URL.createObjectURL(values[i])));
    return keys.length;
  },

  async clearStored() {
    const db = await this.openDB();
    const tx = db.transaction("images", "readwrite");
    tx.objectStore("images").clear();
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
    this.map.forEach(url => URL.revokeObjectURL(url));
    this.map.clear();
    this._parNom = null;
  }
};

document.getElementById("pts-load-local-images").addEventListener("click", () => {
  document.getElementById("pts-local-images-input").click();
});
document.getElementById("pts-local-images-input").addEventListener("change", async (e) => {
  const status = document.getElementById("pts-local-images-status");
  status.style.display = "block";
  status.textContent = "Enregistrement des images en cours...";
  const count = await LocalImages.loadFiles(e.target.files);
  // combien des images attendues par les fiches de points sont reconnues ?
  try { await Points.pret; } catch (err) { /* base de points indisponible */ }
  const attendues = new Set();
  (Points.entries || []).forEach(en => (en.data.images || []).forEach(i => attendues.add(i)));
  const reconnues = [...attendues].filter(i => LocalImages.urlFor(i)).length;
  status.textContent = `✅ ${count} image(s) chargée(s) et enregistrée(s) sur cet appareil — ${reconnues} sur ${attendues.size} attendues par les fiches de points reconnues.` +
    (count && !reconnues ? " ⚠ Aucune ne correspond : choisis le dossier « images » (celui qui contient les dossiers P, GI, E, Rt…)." : (count && reconnues < attendues.size ? " Il en manque dans le dossier choisi." : ""));
  if (Points.lastShown) Points.showDetail(Points.lastShown);
});
document.getElementById("pts-clear-local-images").addEventListener("click", async () => {
  const status = document.getElementById("pts-local-images-status");
  await LocalImages.clearStored();
  status.style.display = "block";
  status.textContent = "🗑 Images locales effacées de cet appareil.";
  if (Points.lastShown) Points.showDetail(Points.lastShown);
});
LocalImages.loadFromDB().then(count => {
  if (count) {
    const status = document.getElementById("pts-local-images-status");
    status.style.display = "block";
    status.textContent = `✅ ${count} image(s) locale(s) rechargée(s) automatiquement depuis cet appareil.`;
  }
});

/* ============================= Points (base Jeu) ============================= */
const Points = {
  canaux: [],
  entries: [], // {id: "P 5", canal, canalNom, chemin}
  activeCanal: null,
  cache: {},

  async load() {
    try {
      const idx = await Store.readJSON("reference/points_canaux/index.json");
      this.canaux = idx.canaux || [];
    } catch (e) {
      document.getElementById("pts-list").innerHTML = `<li class="muted">Base pas encore prête (${e.message}).</li>`;
      return;
    }
    await Promise.all(this.canaux.map(async c => {
      try {
        const pts = await Store.readJSON(`reference/points_canaux/${c.fichier}`);
        this.cache[c.id] = pts;
        pts.forEach(p => this.entries.push({ id: p.point, canal: c.id, canalNom: c.nom, data: p, _searchText: flattenDetailText(p) }));
      } catch (e) { /* skip */ }
    }));
    // commentaires des cours (explication du nom, historique, notes) : facultatifs, absents d'une copie partagée ; leur texte est aussi cherché par la recherche
    try {
      this.cours = (await Store.readJSON("cours_zhong_li/commentaires_points.json")).points || {};
      this.entries.forEach(e => { const c = this.cours[e.id]; if (c) e._searchText += " " + [c.explication_nom, c.historique, c.autres_noms, c.note, c.indications_classiques, c.observations_modernes, c.indications_universitaires, c.actions_universitaires, c.associations].filter(Boolean).join(" ").replace(/⟦\d+⟧/g, ""); });
    } catch (e) { this.cours = {}; }
    // associations de points tirées de tes notes de cours (visio) : facultatives
    try { this.assocCours = (await Store.readJSON("cours_zhong_li/associations_visio.json")).associations || []; } catch (e) { this.assocCours = []; }
    // choix des points en sciatalgie et en cruralgie (document de cours sur la hernie discale) : facultatif, absent d'une copie partagée
    try { if (await Store.existe("notes_personnelles/choix_points_sciatalgie.json") !== false) this.choixSciat = await Store.readJSON("notes_personnelles/choix_points_sciatalgie.json"); } catch (e) { this.choixSciat = null; }
    this.renderGroups();
    this.renderList(this.entries);
  },

  cours: {},
  assocCours: [],
  choixSciat: null,
  // « Choix en sciatalgie et en cruralgie » : le raisonnement du document sur la hernie discale, point par point
  choixHtml(id) {
    const c = this.choixSciat, p = c && c.points && c.points[id];
    if (!p) return "";
    const lien = q => `<a href="#" class="circ-ptlien" data-pt-fiche="${escapeHtml(q)}">${escapeHtml(q)}</a>`;
    const lignes = (p.lignes || []).map(l => /^– /.test(l) ? `<li class="cours-sous">${tcmHighlightInline(escapeHtml(l.slice(2)))}</li>` : `<li>${tcmHighlightInline(escapeHtml(l))}</li>`).join("");
    const assoc = (p.associations || []).map(a => `<li><strong>${escapeHtml(id)}</strong> + ${a.avec.map(lien).join(" + ")} : ${tcmHighlightInline(escapeHtml(a.texte))}</li>`).join("");
    return `<section class="cours-notes"><h3>Choix en sciatalgie et en cruralgie</h3>` +
      (c.principe ? `<p class="muted">${escapeHtml(c.principe)}</p>` : "") +
      `<ul class="tcm-list">${lignes}</ul>` +
      (assoc ? `<p class="cours-bloc"><strong>Associations</strong></p><ul class="tcm-list">${assoc}</ul>` : "") +
      `<p class="muted">Source : ${escapeHtml(c.source || "")}</p></section>`;
  },
  // commentaires du cours sur un point : explication du nom, historique, autres noms, note, et références (notes de bas de page : classiques cités)
  // ce que la fiche dit déjà : les lignes du cours dont (presque) tous les mots y figurent ne sont pas répétées
  dejaDansFiche(d) {
    const STOP = new Set("de du des la le les et en un une au aux a d l s qui que dans sur par pour est il se sa son ses ou ce cet cette on y ne pas plus avec autre autres tel tels telle telles deux ainsi comme".split(" "));
    const mots = t => normalizeSearch(String(t).replace(/⟦\d+⟧/g, " ").replace(/[（(][^()（）]*[\u4e00-\u9fff][^()（）]*[)）]/g, " ").replace(/[\u4e00-\u9fff]+/g, " ")).split(/[^a-z0-9]+/).filter(w => w && !STOP.has(w)).map(w => w.length > 3 ? w.replace(/[sx]$/, "") : w);
    const plat = normalizeSearch(flattenDetailText(d || {}));
    const connus = new Set(mots(plat));
    return {
      ligne: x => { const m = mots(x); return m.length >= 2 && m.every(w => connus.has(w)); },
      point: p => { const c = normalizeSearch(p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); return new RegExp("(^|[^a-z0-9])" + c + "(?![0-9])").test(plat); }
    };
  },
  coursHtml(id, d) {
    const c = (this.cours || {})[id] || {};
    const deja = this.dejaDansFiche(d);
    const av = (this.assocCours || []).filter(a => a.points.includes(id) || (a.facultatifs || []).includes(id))
      .filter(a => ![...a.points, ...(a.facultatifs || [])].every(p => p === id || deja.point(p)));        // une association dont tous les points sont déjà cités dans la fiche n'est pas répétée
    if (!Object.keys(c).length && !av.length) return "";
    const notes = c.notes_bas_de_page || {};
    // texte du cours : un renvoi de note est écrit ⟦n⟧ ; les lignes commençant par « - » ou « ➢ » deviennent une liste
    const ligne = t => tcmHighlightInline(escapeHtml(t)).split(/⟦(\d+)⟧/).map((p, k) => k % 2 ? (notes[p] ? `<sup class="cours-ref">[${p}]</sup>` : "") : p).join("");
    const bloc = (titre, t, sansDoublon) => {
      if (!t) return "";
      const L = String(t).split(/\n/).filter(Boolean).filter(x => !sansDoublon || !deja.ligne(x));
      if (!L.length) return "";
      const puces = L.filter(x => /^(- |➢|•)/.test(x)).length;
      if (L.length > 1 && puces >= L.length - 1) return `<div class="cours-bloc"><strong>${titre}</strong><ul class="tcm-list">${L.map(x => `<li>${ligne(x.replace(/^(- |➢ ?|• ?)/, ""))}</li>`).join("")}</ul></div>`;
      return `<p class="cours-bloc"><strong>${titre}</strong> ${L.map(ligne).join("<br>")}</p>`;
    };
    const refs = Object.entries(notes).sort((a, b) => a[0] - b[0]);
    const html = `<section class="cours-notes"><h3>Commentaires du cours</h3>` +
      bloc("Explication du nom", c.explication_nom) + bloc("Autres noms", c.autres_noms) + bloc("Historique", c.historique) + bloc("Note du cours", c.note, true) +
      (av.length ? `<p class="cours-bloc"><strong>Associations de tes notes de cours</strong></p><ul class="tcm-list">${av.map(a => {
        const lien = p => p === id ? `<strong>${escapeHtml(p)}</strong>` : `<a href="#" class="circ-ptlien" data-pt-fiche="${escapeHtml(p)}">${escapeHtml(p)}</a>`;
        return `<li>${a.points.map(lien).join(" + ")}${(a.facultatifs || []).length ? ` <span class="muted">(+ ${a.facultatifs.map(lien).join(", ")} en option)</span>` : ""} : ${tcmHighlightInline(escapeHtml(a.texte))}</li>`;
      }).join("")}</ul>` : "") +
      bloc("Actions selon l'acupuncture universitaire contemporaine", c.actions_universitaires, true) + bloc("Indications selon l'acupuncture universitaire contemporaine", c.indications_universitaires, true) + bloc("Indications classiques", c.indications_classiques, true) + bloc("Observations cliniques modernes", c.observations_modernes, true) + bloc("Associations du cours", c.associations, true) +
      (refs.length ? `<details class="cours-refs"><summary>Références du cours (${refs.length})</summary><ul class="tcm-list">${refs.map(([n, t]) => `<li><span class="cours-ref">[${n}]</span> ${tcmHighlightInline(escapeHtml(t))}</li>`).join("")}</ul></details>` : "") +
      (c.source ? `<p class="muted">Source : ${escapeHtml(c.source)}</p>` : `<p class="muted">Source : notes de visio du cours (École Zhōng Lì)</p>`) + `</section>`;
    return /cours-bloc|cours-refs/.test(html) ? html : "";                    // plus rien que la fiche ne dise déjà : pas de bloc vide
  },

  renderGroups() {
    const el = document.getElementById("pts-groups");
    el.innerHTML = "";
    const mk = (label, canal) => {
      const chip = document.createElement("button");
      chip.className = "cat-chip" + (this.activeCanal === canal ? " active" : "");
      chip.textContent = label;
      chip.addEventListener("click", () => { this.activeCanal = canal; this.renderGroups(); this.applyFilters(); });
      return chip;
    };
    el.appendChild(mk("Tous (" + this.entries.length + ")", null));
    this.canaux.forEach(c => {
      const n = (this.cache[c.id] || []).length;
      el.appendChild(mk(c.nom + " (" + n + ")", c.id));
    });
    if (this.activeCanal === null) el.firstChild.classList.add("active");
  },

  applyFilters() {
    document.getElementById("pts-search").dispatchEvent(new Event("input"));
  },

  search(query) {
    let pool = this.entries;
    if (this.activeCanal) pool = pool.filter(e => e.canal === this.activeCanal);
    const q = (query || "").trim().toLowerCase();
    if (!q) return pool;
    return pool.filter(e =>
      e.id.toLowerCase().includes(q) ||
      (e.data.pinyin || "").toLowerCase().includes(q) ||
      (e.data.nom_fr || "").toLowerCase().includes(q) ||
      (e.data.indications || []).some(i => (i.indication || "").toLowerCase().includes(q)) ||
      (e.data.indications_contemporaines || []).some(i => (i || "").toLowerCase().includes(q)) ||
      (e.data.indications_psycho_emotionnelles || []).some(i => (i.indication || "").toLowerCase().includes(q) || (i.source || "").toLowerCase().includes(q)) ||
      (e.data.actions || []).some(a => (a || "").toLowerCase().includes(q)) ||
      (Array.isArray(e.data.associations)
        ? e.data.associations.some(a => (a || "").toLowerCase().includes(q))
        : (e.data.associations || "").toLowerCase().includes(q)) ||
      (e.data.correspondances || []).some(c => (c || "").toLowerCase().includes(q)) ||
      (e.data.note || "").toLowerCase().includes(q)
    );
  },

  renderList(list) {
    const ul = document.getElementById("pts-list");
    ul.innerHTML = "";
    list.slice(0, 300).forEach(e => {
      const li = document.createElement("li");
      const hasPsycho = (e.data.indications_psycho_emotionnelles || []).length > 0;
      li.innerHTML = `<span class="fl-pinyin">${escapeHtml(e.id)}${hasPsycho ? ` <span class="psi-list-badge" title="A une indication psycho-émotionnelle">💭</span>` : ""}</span>
        <span class="fl-syndrome">${escapeHtml(e.data.pinyin || "")}${e.data.nom_fr ? " — " + escapeHtml(e.data.nom_fr) : ""}</span>`;
      li.addEventListener("click", () => this.showDetail(e, li));
      ul.appendChild(li);
    });
    document.getElementById("pts-count").textContent = list.length + " point(s)" + (list.length > 300 ? " (300 affichés, affine ta recherche)" : "");
  },

  htmlDetail(entry) {
    const d = entry.data;
    const imgs = (d.images || []).map(img => `<img src="${LocalImages.urlFor(img) || "data/reference/points_canaux/images/" + img}" alt="${escapeHtml(entry.id)}" style="max-width:280px;border:2px solid var(--ink);margin:0 0.5rem 0.5rem 0;">`).join("");
    const indications = (d.indications || []).length
      ? `<ul class="tcm-list">${d.indications.map(i => `<li><strong>${escapeHtml(i.categorie || "")}</strong> — ${tcmHighlightInline(escapeHtml(i.indication || ""))}</li>`).join("")}</ul>` : "";
    const actions = (d.actions || []).length
      ? `<ul class="tcm-list">${d.actions.map(a => `<li>${tcmHighlightInline(escapeHtml(a))}</li>`).join("")}</ul>` : "";
    const indicContemp = (d.indications_contemporaines || []).length
      ? `<ul class="tcm-list">${d.indications_contemporaines.map(i => `<li>${tcmHighlightInline(escapeHtml(i))}</li>`).join("")}</ul>` : "";
    const indicPsycho = (d.indications_psycho_emotionnelles || []).length
      ? `<ul class="tcm-list psycho-emo-list">${d.indications_psycho_emotionnelles.map(i => `<li>
            <span>${tcmHighlightInline(escapeHtml(i.indication || ""))}</span>
            <span class="psi-source-line">
              ${i.auteur_lignee ? `<span class="psi-source-tag">${escapeHtml(i.auteur_lignee)}</span>` : ""}
              ${i.source ? `<span class="psi-source-ref">${escapeHtml(i.source)}</span>` : ""}
            </span>
          </li>`).join("")}</ul>` : "";
    const associations = Array.isArray(d.associations)
      ? (d.associations.length ? `<ul class="tcm-list">${d.associations.map(a => `<li>${tcmHighlightInline(escapeHtml(a))}</li>`).join("")}</ul>` : "")
      : (d.associations ? `<div class="tcm-text">${formatTcmText(d.associations)}</div>` : "");
    const correspondances = (d.correspondances || []).length
      ? `<ul class="tcm-list">${d.correspondances.map(c => `<li>${tcmHighlightInline(escapeHtml(c))}</li>`).join("")}</ul>` : "";
    return `
      <h2>${escapeHtml(entry.id)} <span class="hanzi">${escapeHtml(d.hanzi || "")}</span></h2>
      <p class="muted">${escapeHtml(d.pinyin || "")}${d.nom_fr ? " — " + escapeHtml(d.nom_fr) : ""} · ${escapeHtml(entry.canalNom)}${d.canal_indicatif ? " (canal indicatif : " + escapeHtml(d.canal_indicatif) + ")" : ""}</p>
      <p><button type="button" class="edit-toggle-btn" data-reseau="${escapeHtml(JSON.stringify({ point: entry.id.replace(/\s+/g, ""), canal: entry.canal, raison: (d.actions || [])[0] ? String(d.actions[0]).replace(/^[➢•\-\s]+/, "") : "", source: "fiche du point" }))}" title="Ajouter ce point au réseau de la patiente">✓ Choisir pour le réseau de la patiente</button></p>
      ${imgs ? `<section><h3>Localisation (images)</h3>${imgs}</section>` : ""}
      ${d.localisation ? `<section><h3>Localisation</h3><div class="tcm-text">${formatTcmText(d.localisation)}</div></section>` : ""}
      ${d.methode_localisation ? `<section><h3>Méthode de localisation</h3><div class="tcm-text">${formatTcmText(d.methode_localisation)}</div></section>` : ""}
      ${d.methode_travail ? `<section><h3>Méthode de travail</h3><div class="tcm-text">${formatTcmText(d.methode_travail)}</div></section>` : ""}
      ${d.categories_point ? `<section><h3>Catégories du point</h3><div class="tcm-text">${formatTcmText(d.categories_point)}</div></section>` : ""}
      ${correspondances ? `<section><h3>Correspondances</h3>${correspondances}</section>` : ""}
      ${indications ? `<section><h3>Indications</h3>${indications}</section>` : ""}
      ${indicContemp ? `<section><h3>Indications contemporaines</h3>${indicContemp}</section>` : ""}
      ${indicPsycho ? `<section class="psycho-emo-section"><h3>💭 Indications psycho-émotionnelles</h3>${indicPsycho}</section>` : ""}
      ${actions ? `<section><h3>Actions</h3>${actions}</section>` : ""}
      ${associations ? `<section><h3>Associations</h3>${associations}</section>` : ""}
      ${d.note ? `<section><h3>Note</h3><div class="tcm-text">${formatTcmText(d.note)}</div></section>` : ""}
      ${this.coursHtml(entry.id, d)}
      ${this.choixHtml(entry.id)}
      <p class="muted">Source : base Jeu (Points des canaux.xlsx) + images localisation.jpg (Bibliothèque MTC)</p>
    `;
  },

  // champs d'une fiche de point que beaucoup de points n'ont pas encore dans le fichier : proposés quand même dans le menu du crayon
  champsPossibles: { associations: [], indications_contemporaines: [], note: "" },

  showDetail(entry, liEl) {
    this.lastShown = entry;
    const d = entry.data;
    document.querySelectorAll("#pts-list li").forEach(li => li.classList.remove("selected"));
    if (liEl) liEl.classList.add("selected");
    document.getElementById("pts-detail").innerHTML = this.htmlDetail(entry);
    addEditControls(document.getElementById("pts-detail"), "reference/points_canaux/" + entry.canal + ".json", d, { arrayItem: true, matchField: "point", matchValue: entry.id, champsPossibles: Points.champsPossibles, editorFn: openPointEditor });
  }
};

document.getElementById("pts-search").addEventListener("input", (e) => Points.renderList(Points.search(e.target.value)));
Points.pret = Points.load();

/* ================= Tableau des croisements de canaux ================= */
const Croisement = {
  data: null,
  cols: ["P", "GI", "E", "Rt", "C", "IG", "V", "Rn", "EC", "TF", "VB", "F", "DM", "RM"],
  vessels: ["yáng wéi mài", "yīn wéi mài", "yáng qiāo mài", "yīn qiāo mài", "chōng mài", "dài mài"],

  async load() {
    const wrap = document.getElementById("croise-table-wrap");
    try {
      this.data = await Store.readJSON("reference/points_croisement.json");
    } catch (e) {
      wrap.innerHTML = `<p class="muted">Base pas encore prête (${e.message}).</p>`;
      return;
    }
    try { await Points.pret; } catch (e) { /* sans les fiches des points : pas d'icônes ni de couleurs */ }
    this.render(this.data.points);
    const editZone = document.getElementById("croise-edit-zone");
    if (editZone) {
      editZone.innerHTML = "";
      addEditControls(editZone, "reference/points_croisement.json", this.data, {
        onSaved: () => this.render(this.search(document.getElementById("croise-search").value))
      });
    }
  },

  // ---- attributs des points, lus dans la rubrique « Catégories du point » des fiches : luò-liaison, xì-crevasse, yuán-source,
  // point d'ouverture d'un des huit vaisseaux, et point de transport (wǔ shū xué) avec son mouvement
  YIN12: new Set(["P", "Rt", "C", "Rn", "EC", "F"]),
  YANG12: new Set(["GI", "E", "IG", "V", "TF", "VB"]),
  SHU: { yin: ["bois", "feu", "terre", "metal", "eau"], yang: ["metal", "eau", "bois", "feu", "terre"] },
  SHU_NOM: ["jǐng-puits", "yíng-jaillissement", "shū-rivière", "jīng-fleuve", "hé-réunion"],
  MV_FR: { bois: "bois", feu: "feu", terre: "terre", metal: "métal", eau: "eau" },
  // fond, texte et liseré de la nomenclature d'un point de transport, selon son mouvement
  MV_STYLE: { bois: ["#2f9a3c", "#fff", "rgba(0,0,0,.5)"], feu: ["#e0261b", "#fff", "rgba(0,0,0,.5)"], terre: ["#d9a400", "#1d1d1f", "rgba(0,0,0,.5)"], metal: ["#ffffff", "#1d1d1f", "#1d1d1f"], eau: ["#1d1d1f", "#fff", "rgba(255,255,255,.75)"] },
  OUVRE: { "Rt 4": "chōng mài", "EC 6": "yīn wéi mài", "IG 3": "DM", "V 62": "yáng qiāo mài", "P 7": "RM", "Rn 6": "yīn qiāo mài", "VB 41": "dài mài", "TF 5": "yáng wéi mài" },
  ICONES: {
    key: ['<circle cx="7" cy="12" r="3.8"/><path d="M10.8 12H21M17 12v3.6M20.8 12v2.6"/>', "ouverture d'un vaisseau"],
    luo: ['<rect x="2.6" y="8.4" width="11.4" height="7.2" rx="3.6" transform="rotate(-28 8.3 12)"/><rect x="10" y="8.4" width="11.4" height="7.2" rx="3.6" transform="rotate(-28 15.7 12)"/>', "luò-liaison"],
    xi: ['<circle cx="12" cy="12" r="8.6"/><path d="M13.4 3.8l-3.8 5.8 4.2 2.2-3.2 8.2"/>', "xì-crevasse"],
    yuan: ['<circle cx="12" cy="12" r="3"/><path d="M12 3.4v3.4M12 17.2v3.4M3.4 12h3.4M17.2 12h3.4M6 6l2.4 2.4M15.6 15.6L18 18M18 6l-2.4 2.4M8.4 15.6L6 18"/>', "yuán-source"]
  },
  _att: {}, _idx: null,
  svg(k) { return `<svg class="pi${k === "key" ? " key" : ""}" viewBox="0 0 24 24" aria-hidden="true">${this.ICONES[k][0]}</svg>`; },
  attrs(code) {
    const cle = String(code).replace(/\s+/g, "");
    if (this._att[cle]) return this._att[cle];
    if (!this._idx) { if (!(Points.entries || []).length) return {}; this._idx = new Map(Points.entries.map(e => [String(e.id).replace(/\s+/g, ""), e])); }     // fiches pas encore chargées : rien n'est mémorisé
    const e = this._idx.get(cle), r = {};
    if (e) {
      const own = String(code).split(/\s+/)[0];
      const lignes = String(e.data.categories_point || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/\n/).map(l => l.replace(/^[^a-z]+/, ""));
      if (lignes.some(l => /^point (grande? |du grand )?luo-liaison/.test(l))) r.luo = 1;
      if (lignes.some(l => /^point xi-crevasse/.test(l))) r.xi = 1;
      if (lignes.some(l => /^point yuan-source/.test(l))) r.yuan = 1;
      let t = -1;
      lignes.forEach(l => { if (/^point jing-puits/.test(l)) t = 0; else if (/^point ying-jaillissement/.test(l)) t = 1; else if (/^point shu-riviere/.test(l)) t = 2; else if (/^point jing-fleuve/.test(l)) t = 3; else if (/^point he-reunion/.test(l) && !/xia/.test(l)) t = 4; });
      if (t >= 0 && (this.YIN12.has(own) || this.YANG12.has(own))) { r.shu = t; r.mov = this.SHU[this.YIN12.has(own) ? "yin" : "yang"][t]; }
    }
    if (this.OUVRE[String(code).replace(/\s+/g, " ")]) r.key = 1;
    return (this._att[cle] = r);
  },
  mvVars(m) { const s = this.MV_STYLE[m]; return `--m:${s[0]};--f:${s[1]};--ring:${s[2]}`; },
  // nomenclature d'un point : en pastille à la couleur de son mouvement quand c'est un point de transport (et seulement eux)
  cd(code) { const a = this.attrs(code); return a.mov ? `<span class="cd" style="${this.mvVars(a.mov)}" title="${escapeHtml(this.SHU_NOM[a.shu] + " · " + this.MV_FR[a.mov])}">${escapeHtml(code)}</span>` : escapeHtml(code); },
  icones(code) { const a = this.attrs(code), l = ["key", "luo", "xi", "yuan"].filter(k => a[k]).slice(0, 3); return l.length ? `<span class="ics">${l.map(k => this.svg(k)).join("")}</span>` : ""; },
  // clic sur un point : petit menu pour ouvrir sa fiche, le mettre au comparateur ou l'ajouter à la consultation
  fermerMenu() { const m = document.getElementById("croise-menu"); if (m) m.remove(); },
  menuPoint(el, code) {
    this.fermerMenu();
    const e = (Points.entries || []).find(x => String(x.id).replace(/\s+/g, "") === String(code).replace(/\s+/g, ""));
    const m = document.createElement("div");
    m.id = "croise-menu"; m.setAttribute("role", "menu");
    m.innerHTML = `<div class="croise-menu-titre"><strong>${escapeHtml(code)}</strong>${e && e.data.pinyin ? ` <span class="muted">${escapeHtml(e.data.pinyin)}</span>` : ""}</div>` +
      `<button type="button" data-a="fiche">Ouvrir la fiche</button><button type="button" data-a="cmp">⇄ Mettre au comparateur</button><button type="button" data-a="consult">＋ Ajouter à la consultation</button>`;
    document.body.appendChild(m);
    const r = el.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(window.innerWidth - m.offsetWidth - 8, r.left)) + "px";
    m.style.top = Math.max(8, Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 4)) + "px";
    m.addEventListener("click", ev => {
      const b = ev.target.closest("[data-a]"); if (!b) return;
      this.fermerMenu();
      if (b.dataset.a === "fiche") Onglets.ouvrirPoint(code);
      else if (b.dataset.a === "cmp") Comparateur.ajouterPoint(e ? e.id : code);
      else if (typeof Reseau !== "undefined") Reseau.ajouter({ point: String(code).replace(/\s+/g, ""), source: "tableau des croisements" });
    });
  },
  legende() {
    return `<div class="croise-legende"><span><span class="croise-pt">P 1</span> recoupement confirmé</span><span><span class="croise-pt maybe">P 1</span> recoupement secondaire (gris dans la source, à vérifier)</span><span><i class="croise-dot"></i> canal propre du point</span></div>` +
      `<div class="croise-legende">${["key", "luo", "xi", "yuan"].map(k => `<span>${this.svg(k)} ${this.ICONES[k][1]}</span>`).join("")}</div>` +
      `<div class="croise-legende"><span>Points de transport :</span>${Object.keys(this.MV_STYLE).map(m => `<span class="cd" style="${this.mvVars(m)}">${this.MV_FR[m]}</span>`).join("")}</div>`;
  },

  cellFor(point, colName, j) {
    const isVessel = this.vessels.includes(colName);
    const list = isVessel ? point.vaisseaux_extraordinaires_recoupes : point.canaux_recoupes;
    const key = isVessel ? "vaisseau" : "canal";
    const found = (list || []).find(x => x[key] === colName);
    const c1 = j % 2 ? " c1" : "";
    if (colName === point.canal_principal) return `<td class="croise-c${c1}" title="Canal propre du point"><i class="croise-dot"></i></td>`;
    if (!found) return `<td class="croise-c${c1}"></td>`;
    const sec = found.type !== "confirme", a = this.attrs(point.point);
    // les symboles des catégories du point sont aussi dans la case (la clé seulement dans la colonne du vaisseau qu'elle ouvre)
    const ouvre = this.OUVRE[String(point.point).replace(/\s+/g, " ")] === colName ? this.svg("key") : "";
    const ics = ["luo", "xi", "yuan"].filter(k => a[k]).map(k => this.svg(k)).join("");
    return `<td class="croise-c${c1}" title="${escapeHtml(colName)} — ${sec ? "recoupement secondaire (à vérifier)" : "recoupement confirmé"}"><span class="croise-pt${sec ? " maybe" : ""}${a.mov ? " mvt" : ""}" data-croise-pt="${escapeHtml(point.point)}"${a.mov ? ` style="${this.mvVars(a.mov)}"` : ""}>${escapeHtml(point.point)}${ouvre}${ics}</span></td>`;
  },

  // ----- sélection de plusieurs canaux : le tableau ne garde que leurs colonnes et leurs points d'intersection, rangés sous une rubrique par canal
  sel: new Set(),
  mode: "entre",            // « entre eux » : au moins deux des canaux choisis passent par le point ; « tous » : au moins un
  DOUZE: ["P", "GI", "E", "Rt", "C", "IG", "V", "Rn", "EC", "TF", "VB", "F"],
  HUIT: ["RM", "DM", "chōng mài", "dài mài", "yáng qiāo mài", "yáng wéi mài", "yīn qiāo mài", "yīn wéi mài"],
  NOMS: { P: "shǒu tài yīn", GI: "shǒu yáng míng", E: "zú yáng míng", Rt: "zú tài yīn", C: "shǒu shào yīn", IG: "shǒu tài yáng", V: "zú tài yáng", Rn: "zú shào yīn", EC: "shǒu jué yīn", TF: "shǒu shào yáng", VB: "zú shào yáng", F: "zú jué yīn", RM: "rèn mài", DM: "dū mài" },
  nom(l) { return this.NOMS[l] || l; },
  // un canal passe par un point si c'est le canal du point, ou s'il figure dans ses recoupements
  passe(p, l) {
    return p.canal_principal === l || (p.canaux_recoupes || []).some(c => c.canal === l) || (p.vaisseaux_extraordinaires_recoupes || []).some(v => v.vaisseau === l);
  },
  basculer(l) { this.sel.has(l) ? this.sel.delete(l) : this.sel.add(l); this.rerendre(); },
  rerendre() { this.render(this.search(document.getElementById("croise-search").value)); },
  pastilles() {
    const z = document.getElementById("croise-pastilles");
    if (!z) return;
    const n = this.sel.size;
    const rang = (titre, liste) => `<div class="croise-pastilles-rang"><span class="croise-pastilles-titre">${titre}</span>${liste.map(l => `<button type="button" class="cat-chip croise-pastille${this.sel.has(l) ? " active" : ""}" data-croise-col="${escapeHtml(l)}" aria-pressed="${this.sel.has(l)}" title="${escapeHtml(this.nom(l))}">${escapeHtml(l)}</button>`).join("")}</div>`;
    z.innerHTML = rang("Les douze canaux", this.DOUZE) + rang("Les huit merveilleux vaisseaux", this.HUIT) +
      (n ? `<div class="croise-pastilles-rang">${n > 1 ? `<span class="croise-mode" role="group" aria-label="Points à montrer"><button type="button" class="cat-chip${this.mode === "entre" ? " active" : ""}" data-croise-mode="entre" aria-pressed="${this.mode === "entre"}">Entre eux</button><button type="button" class="cat-chip${this.mode === "tous" ? " active" : ""}" data-croise-mode="tous" aria-pressed="${this.mode === "tous"}">Tous leurs points</button></span>` : ""}<button type="button" class="edit-toggle-btn" data-croise-effacer>Effacer</button></div>` : "");
  },
  render(points) {
    const wrap = document.getElementById("croise-table-wrap");
    this.pastilles();
    const n = this.sel.size, choisis = [...this.sel];
    const garde = p => { const k = choisis.filter(l => this.passe(p, l)).length; return n === 0 ? true : (n === 1 || this.mode === "tous") ? k >= 1 : k >= 2; };
    let pts = points.filter(garde);
    const tousCols = [...this.cols, ...this.vessels];
    const allCols = n > 1 ? tousCols.filter(c => this.sel.has(c)) : tousCols;
    if (n) pts = pts.map((p, i) => [p, i]).sort((a, b) => (tousCols.indexOf(a[0].canal_principal) < 0 ? 99 : tousCols.indexOf(a[0].canal_principal)) - (tousCols.indexOf(b[0].canal_principal) < 0 ? 99 : tousCols.indexOf(b[0].canal_principal)) || a[1] - b[1]).map(x => x[0]);
    if (!pts.length) { wrap.innerHTML = n > 1 ? `<p class="muted">Aucun point partagé.${this.mode === "entre" ? " Essaie « Tous leurs points »." : ""}</p>` : `<p class="muted">Aucun résultat.</p>`; return; }
    const header = `<tr><th>Point</th>${allCols.map(c => `<th class="croise-th${this.sel.has(c) ? " sel" : ""}" data-croise-col="${escapeHtml(c)}" title="${escapeHtml(this.nom(c))} : clique pour le choisir">${escapeHtml(c)}</th>`).join("")}</tr>`;
    let last = null, rows = "", zi = 0;
    pts.forEach(p => {
      if (n && p.canal_principal !== last) { rows += `<tr class="croise-rubrique"><th colspan="${allCols.length + 1}">${escapeHtml(this.nom(p.canal_principal))}</th></tr>`; last = p.canal_principal; }
      rows += `<tr${zi++ % 2 ? ' class="z1"' : ""}><th class="croise-point-label" data-croise-pt="${escapeHtml(p.point)}" title="Clique pour ouvrir la fiche, comparer ou ajouter à la consultation">${this.cd(p.point)}${this.icones(p.point)}</th>${allCols.map((c, j) => this.cellFor(p, c, j)).join("")}</tr>`;
    });
    const info = !n ? `${pts.length} point(s) de croisement affiché(s). Clique sur des canaux (au-dessus, ou sur leur en-tête de colonne) pour ne voir que leurs croisements.`
      : n === 1 ? `<b>${escapeHtml(this.nom(choisis[0]))}</b> : ${pts.length} point${pts.length > 1 ? "s" : ""} d'intersection. Ajoute un autre canal pour ne voir que leurs croisements.`
      : `<b>${pts.length} point${pts.length > 1 ? "s" : ""}</b> ${this.mode === "entre" ? "partagé" + (pts.length > 1 ? "s" : "") + " par au moins deux de ces canaux." : "où passe l'un de ces canaux."}`;
    wrap.innerHTML = `<div class="croise-table-scroll"><table class="croise-table${n > 1 ? " croise-choix" : ""}">${header}${rows}</table></div>
      <p class="muted croise-info" aria-live="polite">${info}</p>
      ${this.legende()}`;
  },

  search(query) {
    const q = (query || "").trim().toLowerCase();
    if (!q) return this.data.points;
    return this.data.points.filter(p => {
      if (p.point.toLowerCase().includes(q)) return true;
      if ((p.canal_principal || "").toLowerCase().includes(q)) return true;
      if ((p.canaux_recoupes || []).some(c => c.canal.toLowerCase().includes(q) || c.nom.toLowerCase().includes(q))) return true;
      if ((p.vaisseaux_extraordinaires_recoupes || []).some(v => v.vaisseau.toLowerCase().includes(q))) return true;
      return false;
    });
  }
};
document.getElementById("croise-search").addEventListener("input", (e) => {
  if (Croisement.data) Croisement.render(Croisement.search(e.target.value));
});
document.addEventListener("click", (e) => { if (!e.target.closest("#croise-menu") && !e.target.closest("[data-croise-pt]")) Croisement.fermerMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") Croisement.fermerMenu(); });
document.getElementById("pts-view-croisements-panel").addEventListener("click", (e) => {
  if (!Croisement.data) return;
  const col = e.target.closest("[data-croise-col]"), mode = e.target.closest("[data-croise-mode]"), eff = e.target.closest("[data-croise-effacer]"), pt = e.target.closest("[data-croise-pt]");
  if (pt && !col) Croisement.menuPoint(pt, pt.dataset.croisePt);
  else if (col) Croisement.basculer(col.dataset.croiseCol);
  else if (mode) { Croisement.mode = mode.dataset.croiseMode; Croisement.rerendre(); }
  else if (eff) { Croisement.sel = new Set(); Croisement.rerendre(); }
});
Croisement.load();
/* ============================= Points > Canaux distincts : tableaux pathologiques =============================
   Textes repris tels quels de la base (Sterman, Twicken, Farrell), chaque cellule avec sa référence discrète.
   Données compilées par data/reference/canaux_distincts/generer.py -> tableaux.json */
const PTS_VIEWS = [
  ["pts-view-fiches", "pts-view-fiches-panel"],
  ["pts-view-croisements", "pts-view-croisements-panel"],
  ["pts-view-distincts", "pts-view-distincts-panel"],
  ["pts-view-nada", "pts-view-nada-panel"],
  ["pts-view-transport", "pts-view-transport-panel"]
];
function showPtsView(btnId) {
  PTS_VIEWS.forEach(([b, p]) => {
    document.getElementById(b).classList.toggle("active", b === btnId);
    document.getElementById(p).style.display = b === btnId ? "" : "none";
  });
}

const CanauxDistincts = {
  data: null,
  champs: null,          // Set des champs affichés
  rangs: new Set(),      // confluences affichées (vide = toutes)
  PRESETS: [
    ["Signes (Sterman)", ["trajectoire", "wei", "mobilisation", "depletion"]],
    ["Signes + pouls", ["trajectoire", "wei", "mobilisation", "depletion", "pouls"]],
    ["Twicken", ["primaire", "organe", "luo"]],
    ["Points et zones", ["rencontre", "ouverture", "palpation", "six_yang"]],
    ["Tout", ["trajectoire", "wei", "mobilisation", "depletion", "pouls", "cles", "primaire", "organe", "luo", "rencontre", "ouverture", "palpation", "six_yang"]]
  ],

  async load() {
    try {
      this.data = await Store.readJSON("reference/canaux_distincts/tableaux.json");
    } catch (e) {
      document.getElementById("cd-wrap").innerHTML = `<p class="muted">Tableaux pas encore générés (${escapeHtml(e.message)}).</p>`;
      return;
    }
    this.champs = new Set(this.data.champs_par_defaut);
    this.renderControls();
    this.render();
    this.renderExtras();
  },

  chip(host, label, active, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cat-chip" + (active ? " active" : "");
    b.textContent = label;
    b.addEventListener("click", onClick);
    host.appendChild(b);
  },

  renderControls() {
    const champs = document.getElementById("cd-champs");
    champs.innerHTML = "";
    this.data.champs.forEach(c => {
      const on = this.champs.has(c.id);
      this.chip(champs, (on ? "☑ " : "☐ ") + c.label + " · " + this.data.sources[c.source].court, on, () => {
        if (on) this.champs.delete(c.id); else this.champs.add(c.id);
        this.renderControls(); this.render();
      });
      champs.lastChild.title = c.aide;
    });
    const presets = document.getElementById("cd-presets");
    presets.innerHTML = "";
    this.PRESETS.forEach(([label, ids]) => this.chip(presets, label, false, () => {
      this.champs = new Set(ids); this.renderControls(); this.render();
    }));
    const conf = document.getElementById("cd-confluences");
    conf.innerHTML = "";
    this.chip(conf, "Toutes", !this.rangs.size, () => { this.rangs.clear(); this.renderControls(); this.render(); });
    this.data.confluences.forEach(c => {
      const on = this.rangs.has(c.rang);
      this.chip(conf, `${c.rang} · ${c.paire}`, on, () => {
        if (on) this.rangs.delete(c.rang); else this.rangs.add(c.rang);
        this.renderControls(); this.render();
      });
    });
  },

  longRef(ref) {
    const longs = [];
    (ref || "").split(";").forEach(part => {
      const court = part.split(",")[0].trim();
      const s = Object.values(this.data.sources).find(x => x.court === court);
      const l = s ? s.long : part.trim();
      if (!longs.includes(l)) longs.push(l);
    });
    return longs.join(" · ");
  },

  refHtml(ref) {
    return `<span class="cd-ref" title="${escapeHtml(this.longRef(ref))}">${escapeHtml(ref)}</span>`;
  },

  cellHtml(c) {
    if (!c) return `<td class="cd-vide">—</td>`;
    const paras = c.texte.split("\n").filter(Boolean).map(p => `<p>${escapeHtml(p)}</p>`).join("");
    return `<td>${paras}${this.refHtml(c.ref)}</td>`;
  },

  render() {
    const d = this.data;
    if (!d) return;
    const wrap = document.getElementById("cd-wrap");
    const choisis = d.champs.filter(c => this.champs.has(c.id));
    const cols = choisis.filter(c => c.scope !== "confluence");        // une colonne par champ de canal
    const champsConf = choisis.filter(c => c.scope === "confluence");  // lignes sous le titre de la confluence
    const confs = d.confluences.filter(c => !this.rangs.size || this.rangs.has(c.rang));
    document.getElementById("cd-print-titre").textContent =
      `${d.titre} — ${choisis.map(c => c.label).join(" · ") || "aucun champ sélectionné"}`;
    if (!choisis.length || !confs.length) {
      wrap.innerHTML = `<p class="muted">${!choisis.length ? "Coche au moins un champ à afficher." : "Aucune confluence affichée."}</p>`;
      return;
    }
    const nCol = Math.max(cols.length, 1);
    const head = cols.length
      ? cols.map(c => `<th>${escapeHtml(c.label)}<br><span class="cd-ref cd-ref-head">${escapeHtml(d.sources[c.source].court)}</span></th>`).join("")
      : `<th></th>`;
    let body = "";
    confs.forEach(conf => {
      body += `<tr class="cd-section"><th colspan="${nCol + 1}">${conf.rang}${conf.rang === 1 ? "ʳᵉ" : "ᵉ"} confluence — ${escapeHtml(conf.paire)} · médium : ${escapeHtml(conf.medium)} ${this.refHtml(conf.ref_medium)}</th></tr>`;
      champsConf.forEach(c => {
        const cel = (conf.champs || {})[c.id];
        if (!cel) return;
        const paras = cel.texte.split("\n").filter(Boolean).map(p => `<p>${escapeHtml(p)}</p>`).join("");
        body += `<tr class="cd-conf"><th class="cd-canal">${escapeHtml(c.label)}</th><td colspan="${nCol}">${paras}${this.refHtml(cel.ref)}</td></tr>`;
      });
      if (!cols.length) return;
      conf.canaux.forEach(can => {
        body += `<tr data-code="${escapeHtml(can.code)}"><th class="cd-canal">${escapeHtml(can.nom)} <span class="cd-code">(${escapeHtml(can.code)})</span><br><span class="cd-pol">${escapeHtml(can.polarite)}</span></th>` +
          cols.map(c => this.cellHtml(can.champs[c.id])).join("") + `</tr>`;
      });
    });
    wrap.innerHTML = `<table class="cd-table"><thead><tr><th>Canal distinct</th>${head}</tr></thead><tbody>${body}</tbody></table>`;
  },

  renderExtras() {
    const d = this.data;
    const gen = document.getElementById("cd-generalites");
    gen.innerHTML = `<summary>Catégories de signes et indications générales</summary>` +
      `<p>${escapeHtml(d.categories_sterman.texte)} ${this.refHtml(d.categories_sterman.ref)}</p>` +
      d.generalites.map(g => `<p><strong>${escapeHtml(g.titre)}</strong><br>${escapeHtml(g.texte)} ${this.refHtml(g.ref)}</p>`).join("");
    const cas = document.getElementById("cd-cas");
    cas.innerHTML = `<summary>Cas cliniques (${d.cas.length})</summary>` +
      `<div class="cd-table-wrap"><table class="cd-table"><thead><tr><th>Cas</th><th>Présentation clinique</th><th>Diagnostic du livre</th></tr></thead><tbody>` +
      d.cas.map(c => `<tr><th class="cd-canal">${escapeHtml(c.titre)}<br>${this.refHtml(c.ref)}</th><td><p>${escapeHtml(c.presentation)}</p></td><td><p>${escapeHtml(c.diagnostic)}</p></td></tr>`).join("") +
      `</tbody></table></div>`;
    document.getElementById("cd-limites").innerHTML = d.limites.map(l => `<li>${escapeHtml(l)}</li>`).join("");
  },

  // utilisé par la recherche globale : affiche la ligne du canal et la met en évidence
  focusRow(code) {
    if (!this.data) return;
    this.rangs.clear();
    if (!this.champs.size) this.champs = new Set(this.data.champs_par_defaut);
    this.renderControls(); this.render();
    const tr = document.querySelector(`#cd-wrap tr[data-code="${CSS.escape(code)}"]`);
    if (!tr) return;
    tr.scrollIntoView({ block: "center" });
    tr.classList.add("cd-row-flash");
    setTimeout(() => tr.classList.remove("cd-row-flash"), 2500);
  }
};
CanauxDistincts.load();

document.getElementById("pts-view-distincts").addEventListener("click", () => showPtsView("pts-view-distincts"));
document.getElementById("cd-print").addEventListener("click", () => window.print());
function cdPrintable() { return document.getElementById("pts-view-distincts-panel").style.display !== "none"; }
window.addEventListener("beforeprint", () => { if (cdPrintable()) document.body.classList.add("print-cd"); });
window.addEventListener("afterprint", () => document.body.classList.remove("print-cd"));

document.getElementById("pts-view-fiches").addEventListener("click", () => showPtsView("pts-view-fiches"));
document.getElementById("pts-view-croisements").addEventListener("click", () => {
  showPtsView("pts-view-croisements");
  if (Croisement.data) Croisement.render(Croisement.data.points);
});

// Points > Oreille : protocoles NADA et état de stress post-traumatique (images rangées dans le dépôt de données privé : acupuncture/auriculo/)
document.getElementById("pts-view-nada").addEventListener("click", async () => {
  showPtsView("pts-view-nada");
  for (const [id, lien, fichier] of [["nada-img", "nada-lien", "nada.png"], ["espt-img", "espt-lien", "espt.png"]]) {
    const img = document.getElementById(id);
    if (img.dataset.ok) continue;
    try {
      const url = await Store.imageUrl("acupuncture/auriculo/" + fichier);
      img.src = url; document.getElementById(lien).href = url; img.dataset.ok = "1";
    } catch (e) {
      img.insertAdjacentHTML("afterend", `<p class="muted">Image indisponible (${escapeHtml(e.message)}).</p>`);
    }
  }
});

/* ============================= Comparer (syndromes ou formules côte à côte) ============================= */
/* Un tableau pour voir d'un coup d'œil ce qui est commun et ce qui distingue 2 à 4 syndromes (par signes courts, catégorie par catégorie)
   ou 2 à 4 formules (composition, actions, signes, contre-indications). Le bouton « ⇄ Comparer » ajoute un élément depuis une fiche. */
const Comparateur = {
  MAX: 4,
  mode: "synd",                 // "synd" | "form"
  synd: [],                     // clés "domaine/chemin"
  form: [],                     // identifiants de formules
  circ: [],                     // identifiants de circuits
  pts: [],                      // points (« P 7 »)
  _norm: null,

  init() {
    try {
      const sauve = JSON.parse(localStorage.getItem("mtc_comparer") || "null");
      if (sauve) { this.synd = (sauve.synd || []).slice(0, this.MAX); this.form = (sauve.form || []).slice(0, this.MAX); this.circ = (sauve.circ || []).slice(0, this.MAX); this.pts = (sauve.pts || []).slice(0, this.MAX); this.mode = ["form", "fam", "pts"].includes(sauve.mode) ? sauve.mode : "synd"; }
    } catch (e) { /* pas de sélection mémorisée */ }
    document.getElementById("cmp-mode-synd").addEventListener("click", () => this.setMode("synd"));
    document.getElementById("cmp-mode-form").addEventListener("click", () => this.setMode("form"));
    document.getElementById("cmp-mode-fam").addEventListener("click", () => this.setMode("fam"));
    document.getElementById("cmp-mode-pts").addEventListener("click", () => this.setMode("pts"));
    document.getElementById("cmp-search").addEventListener("input", e => { this.suggerer(e.target.value); this.trouverPlusTard(e.target.value); });
    document.getElementById("cmp-diff").addEventListener("change", e => document.getElementById("cmp-resultat").classList.toggle("cmp-sans-commun", e.target.checked));
    document.querySelector('.tab-btn[data-tab="comparer"]').addEventListener("click", () => this.ouvert());
    this.pastille();
  },

  memoriser() {
    try { localStorage.setItem("mtc_comparer", JSON.stringify({ synd: this.synd, form: this.form, circ: this.circ, pts: this.pts, mode: this.mode })); } catch (e) { /* ignoré */ }
  },

  liste() { return this.mode === "form" ? this.form : this.mode === "pts" ? this.pts : this.synd; },

  setMode(m) {
    this.mode = m;
    document.getElementById("cmp-mode-synd").classList.toggle("active", m === "synd");
    document.getElementById("cmp-mode-form").classList.toggle("active", m === "form");
    document.getElementById("cmp-mode-pts").classList.toggle("active", m === "pts");
    document.getElementById("cmp-mode-fam").classList.toggle("active", m === "fam");
    // le mode « tableaux par famille » a ses propres commandes ; les autres partagent la zone de recherche et le tableau
    const fam = m === "fam", tabsyn = m === "tabsyn", arbre = m === "arbre", special = fam || tabsyn || arbre;
    document.getElementById("cmp-mode-arbre").classList.toggle("active", arbre);
    document.getElementById("cmp-arbre-panel").style.display = arbre ? "" : "none";
    document.getElementById("cmp-mode-tabsyn").classList.toggle("active", tabsyn);
    document.getElementById("cmp-tabsyn-panel").style.display = tabsyn ? "" : "none";
    document.querySelector("#tab-comparer .cmp-ajout").style.display = special ? "none" : "";
    document.getElementById("cmp-choisis").style.display = special ? "none" : "";
    document.querySelector("#tab-comparer .cmp-option").style.display = special ? "none" : "";
    document.getElementById("cmp-resultat").style.display = special ? "none" : "";
    document.getElementById("formules-view-tableaux-panel").style.display = fam ? "" : "none";
    if (arbre) { this.ouvrirArbre(); this.mode = "arbre"; return; }
    if (tabsyn) { this.ouvrirTabSyn(); this.mode = "tabsyn"; return; }
    if (fam) { FormuleTableaux.ensureLoaded(); this.memoriser(); return; }
    document.getElementById("cmp-search").placeholder = m === "synd" ? "Ajouter un syndrome à comparer (nom, organe, vaisseau…)" : m === "pts" ? "Ajouter un point à comparer (P 7, Rt 4, pinyin…)" : "Ajouter une formule à comparer (pinyin, indication…)";
    document.getElementById("cmp-search").value = "";
    document.getElementById("cmp-suggestions").innerHTML = "";
    document.getElementById("cmp-trouves").innerHTML = "";
    this.memoriser();
    this.rendre();
  },

  ouvert() { this.setMode(this.mode); },

  // --- ajout / retrait depuis les fiches
  ajouterSyndrome(entry) {
    const cle = `${entry.domaine}/${entry.chemin}`;
    this.ajouter("synd", cle);
  },
  ajouterFormule(id) { this.ajouter("form", id); },
  ajouterCircuit(id) { this.ajouter("circ", id); },
  ajouterPoint(id) { this.ajouter("pts", String(id)); },

  ajouter(type, cle) {
    const l = this[type];
    if (l.includes(cle)) { this.toast(type, "déjà dans le comparateur"); return; }
    if (l.length >= this.MAX) l.shift();                       // le plus ancien est remplacé : 4 au maximum
    l.push(cle);
    this.memoriser();
    this.pastille();
    this.toast(type, "ajouté");
    if (document.getElementById("tab-comparer").classList.contains("active") && this.mode !== "fam" && this.mode !== "tabsyn" && this.mode !== "arbre") { this.rendre(); }
  },

  retirer(cle) {
    const l = this.liste();
    const i = l.indexOf(cle);
    if (i >= 0) l.splice(i, 1);
    this.memoriser(); this.pastille(); this.rendre();
  },

  toast(type, texte) {
    const n = (this[type] || []).length;
    const p = document.getElementById("cmp-pastille");
    if (p) { p.dataset.msg = `${texte} (${n}/${this.MAX})`; p.classList.add("msg"); clearTimeout(this._t); this._t = setTimeout(() => p.classList.remove("msg"), 1800); }
  },

  // pastille flottante « Comparer (n) » : visible partout dès qu'au moins un élément est choisi ; un clic ouvre le plateau
  total() { return this.synd.length + this.form.length + this.circ.length + this.pts.length; },
  pastille() {
    this.barre();
    let p = document.getElementById("cmp-pastille");
    const n = this.total();
    if (!n) { if (p) p.remove(); this.plateau(false); return; }
    if (!p) {
      p = document.createElement("button");
      p.id = "cmp-pastille"; p.type = "button"; p.title = "Plateau de comparaison : ce que tu as mis de côté pour comparer";
      p.addEventListener("click", ev => { ev.stopPropagation(); this.plateau(); });
      document.body.appendChild(p);
      document.addEventListener("click", ev => { if (!ev.target.closest("#cmp-plateau")) this.plateau(false); });
    }
    p.textContent = `⇄ Comparer (${n})`;
    if (document.getElementById("cmp-plateau")) this.plateau(true);
  },

  // sur grand écran, le plateau est une bande toujours visible en bas de page (sur téléphone : la pastille et son panneau)
  barre() {
    let b = document.getElementById("cmp-barre");
    if (!b) {
      b = document.createElement("div");
      b.id = "cmp-barre"; b.setAttribute("role", "region"); b.setAttribute("aria-label", "Plateau de comparaison");
      document.body.appendChild(b); document.body.classList.add("avec-plateau");
      window.addEventListener("load", () => { if (this.circ.length && typeof Circuits !== "undefined") Circuits.ensureLoaded().then(() => this.barre()).catch(() => {}); });
    }
    const n = this.total();
    b.innerHTML = `<strong class="cmp-b-titre">⇄ Plateau de comparaison</strong>` + (n
      ? ["synd", "form", "circ", "pts"].filter(t => this[t].length).map(t => `<span class="cmp-b-grp"><span class="cmp-b-type">${this.NOMS[t]}</span>` +
          this[t].map(k => `<span class="chosen-item">${escapeHtml(sansChinois(this.libelle(t, k)))}<button type="button" data-t="${t}" data-x="${escapeHtml(k)}" aria-label="Retirer">✕</button></span>`).join("") +
          `<button type="button" class="edit-toggle-btn" data-go="${t}"${this[t].length < 2 ? ` disabled title="Ajoutes-en au moins deux"` : ""}>Comparer (${this[t].length})</button></span>`).join("") +
        `<button type="button" class="cmp-pl-vider">Tout vider</button>`
      : `<span class="muted">vide — le bouton ⇄ d'une fiche ou d'un résultat de recherche met de côté un syndrome, une formule, un circuit ou un point.</span>`);
    const v = b.querySelector(".cmp-pl-vider"); if (v) v.addEventListener("click", () => { this.synd = []; this.form = []; this.circ = []; this.pts = []; this.apresRetrait(); });
    b.querySelectorAll("[data-x]").forEach(x => x.addEventListener("click", () => { const l = this[x.dataset.t], i = l.indexOf(x.dataset.x); if (i >= 0) l.splice(i, 1); this.apresRetrait(); }));
    b.querySelectorAll("[data-go]").forEach(x => x.addEventListener("click", () => this.lancer(x.dataset.go)));
    setTimeout(() => { if (b.offsetHeight) document.body.style.setProperty("--h-plateau", b.offsetHeight + "px"); }, 0);   // la page garde la place de la bande, quelle que soit sa hauteur
  },

  // plateau de comparaison : syndromes, formules et circuits mis de côté, par type ; « Comparer » ouvre la vue qui convient
  NOMS: { synd: "Syndromes", form: "Formules", circ: "Circuits", pts: "Points" },
  libelle(type, cle) {
    if (type === "synd") { const e = Syndromes.entries.find(x => `${x.domaine}/${x.chemin}` === cle); return e ? e.nom : cle; }
    if (type === "form") { const f = (Formules.index || []).find(x => x.id === cle); return f ? (f.pinyin || f.id) : cle; }
    if (type === "pts") return cle;
    const c = typeof Circuits !== "undefined" && (Circuits.liste || []).length ? Circuits.parId(cle) : null;
    return c ? Circuits.nomCourt(c) : cle;
  },
  plateau(force) {
    let z = document.getElementById("cmp-plateau");
    const ouvrir = force !== undefined ? force : !z;
    if (z) z.remove();
    if (!ouvrir || !this.total()) return;
    if (this.circ.length && typeof Circuits !== "undefined" && !(Circuits.liste || []).length && !this._circCharge) {
      this._circCharge = true;
      Circuits.ensureLoaded().then(() => { if (document.getElementById("cmp-plateau")) this.plateau(true); }).catch(() => {});
    }
    z = document.createElement("div");
    z.id = "cmp-plateau"; z.setAttribute("role", "dialog"); z.setAttribute("aria-label", "Plateau de comparaison");
    z.innerHTML = `<div class="cmp-pl-tete"><strong>Plateau de comparaison</strong><button type="button" class="cmp-pl-fermer" aria-label="Fermer">✕</button></div>` +
      ["synd", "form", "circ", "pts"].filter(t => this[t].length).map(t => `<section><div class="cmp-pl-titre"><h4>${this.NOMS[t]} <span class="muted">(${this[t].length}/${this.MAX})</span></h4>` +
        `<button type="button" class="edit-toggle-btn" data-go="${t}"${this[t].length < 2 ? ` disabled title="Ajoutes-en au moins deux"` : ""}>Comparer</button></div>` +
        `<div class="cmp-pl-items">${this[t].map(k => `<span class="chosen-item">${escapeHtml(sansChinois(this.libelle(t, k)))}<button type="button" data-t="${t}" data-x="${escapeHtml(k)}" aria-label="Retirer">✕</button></span>`).join("")}</div></section>`).join("") +
      `<p class="cmp-pl-pied"><button type="button" class="cmp-pl-vider">Tout vider</button></p>`;
    z.addEventListener("click", ev => ev.stopPropagation());
    document.body.appendChild(z);
    z.querySelector(".cmp-pl-fermer").addEventListener("click", () => this.plateau(false));
    z.querySelector(".cmp-pl-vider").addEventListener("click", () => { this.synd = []; this.form = []; this.circ = []; this.pts = []; this.apresRetrait(); });
    z.querySelectorAll("[data-x]").forEach(b => b.addEventListener("click", () => { const l = this[b.dataset.t], i = l.indexOf(b.dataset.x); if (i >= 0) l.splice(i, 1); this.apresRetrait(); }));
    z.querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => this.lancer(b.dataset.go)));
  },
  apresRetrait() {
    this.memoriser(); this.pastille();
    if (document.getElementById("tab-comparer").classList.contains("active") && (this.mode === "synd" || this.mode === "form" || this.mode === "pts")) this.rendre();
  },
  lancer(type) {
    this.plateau(false);
    if (type === "circ") { Onglets.ouvrirComparaisonCircuits(null, { etat: { ids: [...this.circ] } }); return; }
    this.mode = type; this.memoriser();
    document.querySelector('.tab-btn[data-tab="comparer"]').click();
  },

  // bouton « ⇄ Comparer » réutilisable
  bouton(classe, action) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "cmp-add " + (classe || ""); b.textContent = "⇄ Comparer"; b.title = "Ajouter au comparateur";
    b.addEventListener("click", ev => { ev.stopPropagation(); action(); });
    return b;
  },

  // --- recherche dans l'onglet
  suggerer(q) {
    const ul = document.getElementById("cmp-suggestions");
    const nq = dsNorm((q || "").trim());
    if (!nq) { ul.innerHTML = ""; return; }
    let res = [];
    if (this.mode === "pts") {
      const sans = nq.replace(/\s+/g, "");
      res = (Points.entries || []).filter(e => String(e.id).toLowerCase().replace(/\s+/g, "").startsWith(sans) || dsNorm([e.data.pinyin, e.data.nom_fr].join(" ")).includes(nq))
        .slice(0, 12).map(e => ({ cle: e.id, titre: e.id, sous: [e.data.pinyin, e.data.nom_fr].filter(Boolean).join(" — ") }));
    } else if (this.mode === "synd") {
      res = Syndromes.entries.filter(e => dsNorm(e.nom).includes(nq) || dsNorm(e.sousLabel).includes(nq))
        .slice(0, 12).map(e => ({ cle: `${e.domaine}/${e.chemin}`, titre: e.nom, sous: (Syndromes.domaineLabels[e.domaine] || "") + (e.sousLabel ? " · " + e.sousLabel : "") }));
    } else {
      res = (Formules.index || []).filter(f => dsNorm([f.pinyin, f.nom_fr, f.indications_syndrome].join(" ")).includes(nq))
        .slice(0, 12).map(f => ({ cle: f.id, titre: f.pinyin || f.id, sous: f.nom_fr || f.categorie_nom || "" }));
    }
    ul.innerHTML = res.length ? res.map(r => `<li data-c="${escapeHtml(r.cle)}"><strong>${escapeHtml(r.titre)}</strong> <span class="muted">${escapeHtml(r.sous)}</span></li>`).join("")
      : `<li class="muted">Aucun résultat.</li>`;
    ul.querySelectorAll("li[data-c]").forEach(li => li.addEventListener("click", () => {
      this.ajouter(this.mode, li.dataset.c);
      document.getElementById("cmp-search").value = ""; ul.innerHTML = "";
    }));
  },

  // --- recherche par signe : « insomnie » -> tous les syndromes (ou formules) qui le citent, à cocher pour les comparer
  trouverPlusTard(q) {
    clearTimeout(this._tq);
    const zone = document.getElementById("cmp-trouves");
    if (this.mode === "pts" || dsNorm((q || "").trim()).length < 3) { this._qTrouve = null; zone.innerHTML = ""; return; }
    this._tq = setTimeout(() => this.trouver(q), 250);
  },

  async trouver(q) {
    const zone = document.getElementById("cmp-trouves");
    const nq = dsNorm((q || "").trim());
    this._qTrouve = q;
    zone.innerHTML = `<p class="muted">Recherche dans les signes…</p>`;
    let items;
    try { items = this.mode === "synd" ? await this.trouvesSynd(nq) : await this.trouvesForm(nq); } catch (e) { zone.innerHTML = ""; return; }
    if (this._qTrouve !== q) return;                 // saisie dépassée
    this._trouves = items;
    this.rendreTrouves(q);
  },

  async trouvesSynd(nq) {
    await DiagSignes.ensureLoaded();
    const ordre = Object.keys(Syndromes.domaineLabels);
    const out = [];
    DiagSignes.syndromesData.forEach(sd => {
      const e = sd.entry, tags = new Set();
      sd.courtsParCle.forEach(ids => ids.forEach(i => { const c = DiagSignes.courtsInfo.get(i); if (c && dsNorm(c.label).includes(nq)) tags.add(c.label); }));
      let texte = false;
      if (!tags.size) texte = (sd.rows || []).some(r => dsNorm(r.text).includes(nq));
      if (!tags.size && !texte) return;
      // canal : dans quelles variantes (canal principal, luo vide, luo plénitude, tendineux…) la ligne apparaît
      let ou = [];
      if (e.domaine === "canaux") ou = Object.keys(Proposer.VARIANTES).filter(v => Proposer.lignesVariante(sd, v).some(l => dsNorm(l.symptome || "").includes(nq))).map(v => Proposer.VARIANTES[v]);
      out.push({ cle: DiagSignes.cleSynd(sd), titre: e.nom, sous: (Syndromes.domaineLabels[e.domaine] || "") + (e.sousLabel ? " · " + e.sousLabel : ""), rang: ordre.indexOf(e.domaine), tags: [...tags], texte, ou });
    });
    return out.sort((a, b) => a.texte - b.texte || a.rang - b.rang || a.titre.localeCompare(b.titre, "fr"));
  },

  async trouvesForm(nq) {
    if (!this._norm) { try { this._norm = await Store.readJSON("formules/tableaux/normalisation.json"); } catch (e) { this._norm = {}; } }
    const out = [];
    (Formules.index || []).forEach(f => {
      const n = (this._norm[f.categorie_id] || {})[f.id] || {};
      const tags = (n.signes || []).filter(t => dsNorm(t).includes(nq));
      const texte = !tags.length && dsNorm([f.pinyin, f.nom_fr, f.indications_syndrome, n.syndrome_court, ...(n.actions || [])].join(" ")).includes(nq);
      if (!tags.length && !texte) return;
      out.push({ cle: f.id, titre: f.pinyin || f.id, sous: f.nom_fr || f.categorie_nom || "", tags, texte, ou: [] });
    });
    return out.sort((a, b) => a.texte - b.texte || a.titre.localeCompare(b.titre, "fr"));
  },

  rendreTrouves(q) {
    const zone = document.getElementById("cmp-trouves");
    const items = this._trouves || [];
    if (!items.length) { zone.innerHTML = `<p class="muted">Aucun ${this.mode === "synd" ? "syndrome" : "formule"} ne cite « ${escapeHtml(q)} ».</p>`; return; }
    const l = this.liste(), plein = l.length >= this.MAX, CAP = 80;
    const nSigne = items.filter(x => !x.texte).length;
    zone.innerHTML = `<div class="cmp-trouves-tete"><strong>« ${escapeHtml(q)} » : ${items.length} résultat(s)</strong> <span class="muted">— ${nSigne} avec le signe reconnu, ${items.length - nSigne} par simple mention dans le texte. Coche ceux à comparer (${this.MAX} au maximum${plein ? ", maximum atteint : décoche pour en changer" : ""}).</span></div>` +
      `<ul class="cmp-trouves-liste">` + items.slice(0, CAP).map(x => {
        const coche = l.includes(x.cle);
        return `<li><label class="cmp-trouve${coche ? " coche" : ""}"><input type="checkbox" data-c="${escapeHtml(x.cle)}"${coche ? " checked" : ""}${plein && !coche ? " disabled" : ""}> ` +
          `<span><strong>${escapeHtml(x.titre)}</strong> <span class="muted">${escapeHtml(x.sous)}</span>` +
          `${x.ou.length ? ` <span class="cmp-trouve-ou">dans : ${escapeHtml(x.ou.join(", "))}</span>` : ""}` +
          `<br>${x.tags.length ? x.tags.map(t => this.puce(t, true)).join(" ") : `<span class="muted cmp-trouve-texte">mention dans le texte (signe non reconnu : peut être nié)</span>`}</span></label></li>`;
      }).join("") + `</ul>` + (items.length > CAP ? `<p class="muted">${items.length - CAP} autres : précise la recherche.</p>` : "");
    zone.querySelectorAll("input[data-c]").forEach(c => c.addEventListener("change", () => {
      if (c.checked) this.ajouter(this.mode, c.dataset.c); else this.retirer(c.dataset.c);
      this.rendreTrouves(q);
    }));
  },

  // --- catégories de critères repliables (une fois par tableau affiché)
  replies: new Set(),
  brancherReplis(racine) {
    if (!racine) return;
    const lignes = [...racine.querySelectorAll("tbody tr")];
    const estSection = tr => tr.classList.contains("tab-comp-section") || !!tr.querySelector("th.cmp-section");
    const unites = [];
    lignes.forEach((tr, i) => {
      const th = tr.querySelector("th");
      if (!th) return;
      if (estSection(tr)) {
        const compo = !tr.classList.contains("tab-comp-section"), cache = [];
        for (let j = i + 1; j < lignes.length && !estSection(lignes[j]); j++) {
          if (compo && !lignes[j].classList.contains("cmp-sub-compo")) break;
          cache.push(lignes[j]);
        }
        unites.push({ tr, th, cache });
      } else if (tr.classList.contains("cmp-cat")) unites.push({ tr, th, cache: [] });
    });
    if (!unites.length) return;
    const cle = u => u.th.textContent.replace(/\s+/g, " ").trim();
    const appliquer = u => {
      const r = this.replies.has(cle(u));
      u.tr.classList.toggle("repli", r);
      u.cache.forEach(x => x.classList.toggle("cmp-cache", r));
      u.th.setAttribute("aria-expanded", String(!r));
    };
    unites.forEach(u => {
      u.th.classList.add("cmp-pli"); u.th.tabIndex = 0; u.th.setAttribute("role", "button");
      const bascule = () => { const k = cle(u); if (this.replies.has(k)) this.replies.delete(k); else this.replies.add(k); appliquer(u); };
      u.th.addEventListener("click", bascule);
      u.th.addEventListener("keydown", ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); bascule(); } });
      appliquer(u);
    });
    const outils = document.createElement("div");
    outils.className = "cmp-outils";
    outils.innerHTML = `<button type="button" class="edit-toggle-btn" data-pli="1">▸ Tout replier</button> <button type="button" class="edit-toggle-btn" data-pli="0">▾ Tout déplier</button> <span class="muted">Clique sur le nom d'une catégorie pour la replier.</span>`;
    outils.querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
      unites.forEach(u => { if (b.dataset.pli === "1") this.replies.add(cle(u)); else this.replies.delete(cle(u)); appliquer(u); });
    }));
    const tab = racine.querySelector("table");
    (tab.closest(".cmp-defile") || tab).insertAdjacentElement("beforebegin", outils);
  },

  // --- affichage
  async rendre() {
    const choisis = document.getElementById("cmp-choisis");
    const res = document.getElementById("cmp-resultat");
    const l = this.liste();
    choisis.innerHTML = l.length ? l.map(c => `<span class="chosen-item">${escapeHtml(this.nomDe(c))}<button type="button" data-r="${escapeHtml(c)}" aria-label="Retirer">✕</button></span>`).join("") +
      ` <button type="button" class="edit-toggle-btn" id="cmp-vider">Tout retirer</button>` : "";
    choisis.querySelectorAll("[data-r]").forEach(b => b.addEventListener("click", () => this.retirer(b.dataset.r)));
    const vider = document.getElementById("cmp-vider");
    if (vider) vider.addEventListener("click", () => { l.length = 0; this.memoriser(); this.pastille(); this.rendre(); });
    if (l.length < 2) {
      res.innerHTML = `<p class="muted">${l.length ? "Ajoute au moins un deuxième élément pour comparer." : "Aucun élément choisi : ajoute-en deux ou plus."}</p>`;
      return;
    }
    res.innerHTML = `<p class="muted">Chargement…</p>`;
    try {
      res.innerHTML = this.mode === "synd" ? await this.tableauSyndromes(l) : this.mode === "pts" ? this.tableauPoints(l) : await this.tableauFormules(l);
    } catch (e) { res.innerHTML = `<p class="muted">Impossible de construire le tableau (${escapeHtml(e.message)}).</p>`; return; }
    res.querySelectorAll("[data-fiche]").forEach(b => b.addEventListener("click", () => this.ouvrirFiche(b.dataset.fiche)));
    res.querySelectorAll("[data-r]").forEach(b => b.addEventListener("click", () => this.retirer(b.dataset.r)));
    this.brancherReplis(res);
  },

  nomDe(cle) {
    if (this.mode === "pts") return cle;
    if (this.mode === "synd") { const e = Syndromes.entries.find(x => `${x.domaine}/${x.chemin}` === cle); return e ? e.nom : cle; }
    const f = (Formules.index || []).find(x => x.id === cle); return f ? (f.pinyin || f.id) : cle;
  },

  ouvrirFiche(cle) {
    if (this.mode === "pts") { Onglets.ouvrirPoint(cle); return; }
    if (this.mode === "synd") { const e = Syndromes.entries.find(x => `${x.domaine}/${x.chemin}` === cle); if (e) PostIt.open(e); }
    else { const f = (Formules.index || []).find(x => x.id === cle); if (f) { document.querySelector('.tab-btn[data-tab="formules"]').click(); Formules.showDetail(f); } }
  },

  puce(texte, commun) {
    return `<span class="cmp-chip ${commun ? "cmp-commun" : "cmp-propre"}">${escapeHtml(texte)}</span>`;
  },

  // ---- syndromes : signes courts classés par catégorie ; commun = présent chez tous
  async tableauSyndromes(cles) {
    await DiagSignes.ensureLoaded();
    const sds = cles.map(c => DiagSignes.syndromesData.find(sd => DiagSignes.cleSynd(sd) === c) || { cle: c, entry: Syndromes.entries.find(e => `${e.domaine}/${e.chemin}` === c), rows: [], courtsParCle: new Map(), signKeys: new Set() });
    const courts = sds.map(sd => { const s = new Set(); (sd.courtsParCle || new Map()).forEach(ids => ids.forEach(i => s.add(i))); return s; });
    const infos = DiagSignes.courtsInfo;
    const cats = [];
    (DiagSignes.courtsData ? DiagSignes.courtsData.signes : []).forEach(s => { if (!cats.includes(s.categorie)) cats.push(s.categorie); });
    const communs = [...infos.values()].filter(s => courts.every(x => x.has(s.id)));
    const entete = sds.map((sd, i) => `<th scope="col" class="cmp-col" style="border-top-color:${(sd.entry && DOM_COUL[sd.entry.domaine]) || "var(--accent)"}"><div class="cmp-nom">${escapeHtml(sd.entry ? sd.entry.nom : sd.cle)}</div>` +
      `<div class="muted">${escapeHtml(sd.entry ? (Syndromes.domaineLabels[sd.entry.domaine] || "") + (sd.entry.sousLabel ? " · " + sd.entry.sousLabel : "") : "")}</div>` +
      `<div class="cmp-bilan">${[...courts[i]].filter(id => !courts.every(x => x.has(id))).length} signe(s) propre(s)</div>` +
      `<div class="cmp-actions"><button type="button" class="edit-toggle-btn" data-fiche="${escapeHtml(cles[i])}">Fiche</button> <button type="button" class="edit-toggle-btn" data-r="${escapeHtml(cles[i])}" aria-label="Retirer">✕</button></div></th>`).join("");
    let lignes = "", nCommuns = 0;
    cats.forEach(cat => {
      const ids = [...infos.values()].filter(s => s.categorie === cat).map(s => s.id);
      if (!ids.some(id => courts.some(set => set.has(id)))) return;
      const cells = courts.map(set => ids.filter(id => set.has(id)).map(id => this.puce(infos.get(id).label, courts.every(x => x.has(id)))).join(" "));
      ids.forEach(id => { if (courts.every(x => x.has(id))) nCommuns++; });
      const toutCommun = ids.filter(id => courts.some(set => set.has(id))).every(id => courts.every(x => x.has(id)));
      const nbs = courts.map(set => ids.filter(id => set.has(id)).length);
      lignes += `<tr class="cmp-cat${toutCommun ? " cmp-ligne-commune" : ""}"><th scope="row">${escapeHtml(cat)}</th>${cells.map((c, i) => `<td data-n="${nbs[i] ? nbs[i] + " signe" + (nbs[i] > 1 ? "s" : "") : "—"}"><div class="cmp-cell">${c || '<span class="muted">—</span>'}</div></td>`).join("")}</tr>`;
    });
    // lignes sans signe court : phrases entières, repliées
    const sans = sds.map(sd => { const vus = new Set(); (sd.courtsParCle || new Map()).forEach((ids, k) => { if (ids.size) vus.add(k); }); return (sd.rows || []).filter(r => !vus.has(r.key)); });
    const phrases = `<tr><th scope="row">Autres lignes <span class="muted">(phrases entières)</span></th>${sans.map(l => `<td>${l.length ? `<details><summary>${l.length} ligne(s)</summary><ul class="cmp-phrases">${l.map(r => `<li>${escapeHtml(r.text)}</li>`).join("")}</ul></details>` : '<span class="muted">—</span>'}</td>`).join("")}</tr>`;
    const nb = `<tr><th scope="row">Lignes du tableau</th>${sds.map((sd, i) => `<td class="muted">${(sd.rows || []).length} ligne(s), ${courts[i].size} signe(s) court(s)</td>`).join("")}</tr>`;
    return `<div class="cmp-resume"><strong>En commun à tous (${communs.length})</strong> ${communs.length ? communs.map(s => this.puce(s.label, true)).join(" ") : '<span class="muted">aucun signe court commun</span>'}</div>` +
      `<div class="cmp-defile"><table class="cmp-table"><thead><tr><th></th>${entete}</tr></thead><tbody>${nb}${lignes || `<tr><td colspan="${sds.length + 1}" class="muted">Aucun signe court reconnu dans ces syndromes.</td></tr>`}${phrases}</tbody></table></div>`;
  },

  // ---- points : catégories, correspondances, indications, actions, associations ; ce qui est commun à tous apparaît en pâle
  tableauPoints(ids) {
    const sp = t => String(t).replace(/\s+/g, "");
    const fiches = ids.map(id => { const e = (Points.entries || []).find(x => sp(x.id) === sp(id)); return { id, e, d: e ? e.data : {} }; });
    const cle = t => dsNorm(String(t || "")).replace(/[^a-z0-9]/g, "");
    const net = t => String(t == null ? "" : t).replace(/^[^A-Za-zÀ-ÿ0-9(]+/, "").trim();
    const tab = v => Array.isArray(v) ? v : (v ? String(v).split(/\n/) : []);
    const CHAMPS = [
      ["Catégories du point", d => tab(d.categories_point)],
      ["Correspondances", d => tab(d.correspondances)],
      ["Indications", d => (d.indications || []).map(i => i && typeof i === "object" ? i.indication : i)],
      ["Indications contemporaines", d => tab(d.indications_contemporaines)],
      ["Indications psycho-émotionnelles", d => (d.indications_psycho_emotionnelles || []).map(i => i && typeof i === "object" ? i.indication : i)],
      ["Actions", d => tab(d.actions)],
      ["Associations", d => tab(d.associations)]
    ];
    const entete = fiches.map(({ id, d, e }) => `<th scope="col" class="cmp-col" style="border-top-color:var(--accent)"><div class="cmp-nom">${escapeHtml(id)} <span class="hanzi">${escapeHtml(d.hanzi || "")}</span> ${typeof Croisement !== "undefined" ? Croisement.icones(id) : ""}</div>` +
      `<div class="muted">${escapeHtml([d.pinyin, d.nom_fr].filter(Boolean).join(" — "))}</div><div class="muted">${escapeHtml(e ? e.canalNom : "")}</div>` +
      `<div class="cmp-actions"><button type="button" class="edit-toggle-btn" data-fiche="${escapeHtml(id)}">Fiche</button> <button type="button" class="edit-toggle-btn" data-r="${escapeHtml(id)}" aria-label="Retirer">✕</button></div></th>`).join("");
    const lignes = CHAMPS.map(([titre, fn]) => {
      const sets = fiches.map(x => fn(x.d).map(net).filter(Boolean));
      if (!sets.some(s => s.length)) return "";
      const k = sets.map(s => new Set(s.map(cle)));
      const cells = sets.map(s => s.map(t => this.puce(t, k.every(set => set.has(cle(t))))).join(" "));
      const tousCommuns = sets.every(s => s.every(t => k.every(set => set.has(cle(t)))));
      return `<tr${tousCommuns ? ' class="cmp-ligne-commune"' : ""}><th scope="row">${escapeHtml(titre)}</th>${cells.map(c => `<td>${c || '<span class="muted">—</span>'}</td>`).join("")}</tr>`;
    }).join("");
    const textes = (titre, champ) => fiches.some(x => x.d[champ]) ? `<tr><th scope="row">${escapeHtml(titre)}</th>${fiches.map(x => `<td style="white-space:pre-line">${escapeHtml(String(x.d[champ] || "")) || '<span class="muted">—</span>'}</td>`).join("")}</tr>` : "";
    return `<div class="cmp-defile"><table class="cmp-table"><thead><tr><th></th>${entete}</tr></thead><tbody>${lignes}${textes("Localisation", "localisation")}${textes("Méthode de travail", "methode_travail")}</tbody></table></div>`;
  },

  // ---- formules : composition, actions, signes, contre-indications
  async tableauFormules(ids) {
    if (!this._norm) { try { this._norm = await Store.readJSON("formules/tableaux/normalisation.json"); } catch (e) { this._norm = {}; } }
    await SubstanceNature.ensureLoaded();
    await Animaux.ensureLoaded();
    const fiches = [];
    for (const id of ids) {
      const e = (Formules.index || []).find(f => f.id === id);
      const f = e ? await Store.readJSON("formules/" + e.chemin) : { id, pinyin: id, composition: [] };
      const n = (this._norm[f.categorie_id] || {})[f.id] || {};
      fiches.push({ id, f, n });
    }
    const cle = t => dsNorm(String(t || "").replace(/\(.*?\)/g, "")).replace(/[^a-z0-9]/g, "");
    const famCle = [...new Set((Formules.index || []).map(x => x.categorie_id))];
    const entete = fiches.map(({ id, f }) => `<th scope="col" class="cmp-col" style="border-top-color:${COULEURS_GROUPES[Math.max(0, famCle.indexOf(f.categorie_id)) % COULEURS_GROUPES.length]}"><div class="cmp-nom">${escapeHtml(f.pinyin || id)} <span class="hanzi">${escapeHtml(f.hanzi || "")}</span></div>` +
      `<div class="muted">${escapeHtml(f.nom_fr || "")}</div><div class="muted">${escapeHtml(f.categorie_nom || "")}</div>` +
      `<div class="cmp-actions"><button type="button" class="edit-toggle-btn" data-fiche="${escapeHtml(id)}">Fiche</button> <button type="button" class="edit-toggle-btn" data-r="${escapeHtml(id)}" aria-label="Retirer">✕</button></div></th>`).join("");
    const listeAtomique = (champ, titre) => {
      const sets = fiches.map(x => (x.n[champ] || []));
      if (!sets.some(s => s.length)) return "";
      const k = sets.map(s => new Set(s.map(cle)));
      const cells = sets.map(s => s.map(t => this.puce(t, k.every(set => set.has(cle(t))))).join(" "));
      const tousCommuns = sets.every(s => s.every(t => k.every(set => set.has(cle(t)))));
      return `<tr${tousCommuns ? ' class="cmp-ligne-commune"' : ""}><th scope="row">${titre}</th>${cells.map(c => `<td>${c || '<span class="muted">—</span>'}</td>`).join("")}</tr>`;
    };
    // composition : une ligne par substance (communes en premier)
    const subs = new Map();
    fiches.forEach(({ f }, i) => (f.composition || []).forEach(c => {
      const k = cle(c.hanzi || c.substance_pinyin) || cle(c.substance_pinyin);
      if (!subs.has(k)) subs.set(k, { nom: String(c.substance_pinyin || "").replace(/\(.*?\)/g, "").trim(), cells: new Array(fiches.length).fill(null) });
      subs.get(k).cells[i] = c;
    }));
    const lignesSubs = [...subs.values()].sort((a, b) => b.cells.filter(Boolean).length - a.cells.filter(Boolean).length || a.nom.localeCompare(b.nom, "fr")).map(s => {
      const commun = s.cells.every(Boolean);
      return `<tr class="cmp-sub-compo${commun ? " cmp-ligne-commune" : ""}"><th scope="row">${Animaux.marque(s.nom)}${SubstanceNature.nom({ substance_pinyin: s.nom }, escapeHtml(s.nom))}</th>${s.cells.map(c => `<td class="${c ? (commun ? "cmp-commun-c" : "cmp-propre-c") : ""}">${c ? `${escapeHtml(c.dose || "")} <span class="muted">${escapeHtml((c.role_hierarchique || "").split(" ")[0])}</span> ${SubstanceNature.pastille(c)} ${SubstanceNature.marqueDose(c)}` :'<span class="muted">—</span>'}</td>`).join("")}</tr>`;
    }).join("");
    const textes = (titre, fn) => `<tr><th scope="row">${titre}</th>${fiches.map(x => `<td>${escapeHtml(fn(x) || "") || '<span class="muted">—</span>'}</td>`).join("")}</tr>`;
    return `<div class="cmp-defile"><table class="cmp-table"><thead><tr><th></th>${entete}</tr></thead><tbody>` +
      textes("Syndrome", x => x.n.syndrome_court || x.f.indications_syndrome) +
      listeAtomique("actions", "Actions") +
      `<tr><th scope="row" colspan="${fiches.length + 1}" class="cmp-section">Composition</th></tr>${lignesSubs}` +
      textes("Substances animales", x => { const an = Animaux.depuisFiche(x.f); return an.lignes.map(l => l.nom).concat(an.miel ? ["miel (préparation)"] : []).join(", "); }) +
      listeAtomique("signes", "Signes") + listeAtomique("contre_indications", "Contre-indications") +
      `</tbody></table></div>`;
  }
};
Comparateur.init();

/* ============================= Proposer des formules (diagnostic -> formules -> modifications) ============================= */
/* Tu indiques le diagnostic (un ou plusieurs syndromes) et, si tu veux, des signes concomitants.
   L'outil classe les formules de ta base (lien cité dans la fiche du syndrome, indication proche, signes en commun)
   puis propose, pour chacune, les modifications de ta base « modifications » qui correspondent. Aide à la réflexion : ce n'est pas une prescription. */
const Proposer = {
  diag: [],                    // clés de syndromes « domaine/chemin »
  signes: new Set(),           // signes courts concomitants
  choix: {},                   // formule -> Set d'indices de modifications cochées
  mods: null,
  MAX_DIAG: 3,
  STOP: new Set("de du des la le les et en d l un une avec par au aux dans sur qui ou a est son sa ses pour".split(" ")),

  init() {
    document.getElementById("prop-search").addEventListener("input", e => this.suggererDiag(e.target.value));
    document.getElementById("prop-signe").addEventListener("input", e => this.suggererSigne(e.target.value));
    try { const b = JSON.parse(localStorage.getItem("mtc_proposer_budget") || "null"); if (b) { ["poids", "jours", "budget"].forEach(k => { if (b[k] != null) document.getElementById("prop-" + k).value = b[k]; }); } } catch (e) { /* valeurs par défaut */ }
    ["poids", "jours", "budget"].forEach(k => document.getElementById("prop-" + k).addEventListener("input", () => {
      try { localStorage.setItem("mtc_proposer_budget", JSON.stringify({ poids: document.getElementById("prop-poids").value, jours: document.getElementById("prop-jours").value, budget: document.getElementById("prop-budget").value })); } catch (e) { /* ignoré */ }
      this.rendreTousBudgets();
    }));
    document.querySelector('.tab-btn[data-tab="proposer"]').addEventListener("click", () => this.ouvert());
  },

  async ouvert() {
    this.rendreChoix();
    document.getElementById("prop-res").innerHTML = this.diag.length ? `<p class="muted">Chargement…</p>` : "";
    try { await this.charger(); } catch (e) { document.getElementById("prop-res").innerHTML = `<p class="muted">Chargement impossible (${escapeHtml(e.message)}).</p>`; return; }
    this.rendre();
  },

  async charger() {
    await DiagSignes.ensureLoaded();
    if (!this.mods) {
      this.mods = (await Store.readJSON("formules/modifications/modifications.json")).formules;
      // + modifications des cartes mentales qui n'y sont pas déjà
      (Formules.index || []).forEach(f => {
        const m = this.mods[f.id] || (this.mods[f.id] = { signes: [], modifications: [] });
        m.modifications = CarteMentale.fusion(f.id, m.modifications);
      });
    }
    if (!Comparateur._norm) { try { Comparateur._norm = await Store.readJSON("formules/tableaux/normalisation.json"); } catch (e) { Comparateur._norm = {}; } }
    await SubstanceNature.ensureLoaded();
    await Sinolux.ensureLoaded();
    await Animaux.ensureLoaded();
  },

  jetons(t) { return new Set(dsNorm(String(t || "")).split(/[^a-z]+/).filter(w => w.length > 1 && !this.STOP.has(w))); },
  // un diagnostic = « domaine/chemin » ou, pour un canal, « domaine/chemin#variante » (régulier, luo plénitude, luo vide, grand luo, tendineux)
  VARIANTES: { regulier: "canal principal", luo_plenitude: "luo, plénitude", luo_vide: "luo, vide", grand_luo: "grand luo", tendineux: "canal tendineux" },
  sd(c) { const cle = String(c).split("#")[0]; return DiagSignes.syndromesData.find(x => DiagSignes.cleSynd(x) === cle); },
  variante(c) { return String(c).split("#")[1] || null; },
  lignesVariante(sd, v) {
    const d = sd.detail || {};
    const L = k => ((d[k] || {}).lignes || []);
    if (v === "regulier") return L("regulier");
    if (v === "luo_plenitude") return L("luo").filter(l => l.plein_vide === "plénitude");
    if (v === "luo_vide") return L("luo").filter(l => l.plein_vide === "vide");
    if (v === "grand_luo") return L("grand_luo");
    if (v === "tendineux") return L("tendineux");
    return [];
  },
  // signes courts d'un diagnostic (fiche entière, ou seulement la variante d'un canal)
  signesDe(c) {
    const sd = this.sd(c), v = this.variante(c), out = new Set();
    if (!sd) return out;
    if (!v) { sd.courtsParCle.forEach(ids => ids.forEach(i => out.add(i))); return out; }
    this.lignesVariante(sd, v).forEach(l => {
      const [t] = dsSplitSigns(l.symptome || "");
      const k = t && dsNormalizeKey(t);
      (sd.courtsParCle.get(k) || []).forEach(i => out.add(i));
    });
    return out;
  },
  nomDiag(c) {
    const sd = this.sd(c); if (!sd) return c;
    const v = this.variante(c);
    return v ? `${sd.entry.sousLabel || sd.entry.nom} — ${this.VARIANTES[v]}` : sd.entry.nom;
  },
  // tous les diagnostics proposables (les canaux sont éclatés en variantes)
  options() {
    const out = [];
    DiagSignes.syndromesData.forEach(sd => {
      const cle = DiagSignes.cleSynd(sd), e = sd.entry, dom = Syndromes.domaineLabels[e.domaine] || "";
      if (e.domaine === "canaux") {
        Object.keys(this.VARIANTES).forEach(v => { if (this.lignesVariante(sd, v).length) out.push({ c: cle + "#" + v, nom: this.nomDiag(cle + "#" + v), sous: dom }); });
      } else out.push({ c: cle, nom: e.nom, sous: dom + (e.sousLabel ? " · " + e.sousLabel : "") });
    });
    return out;
  },

  // --- saisie du diagnostic
  async suggererDiag(q) {
    const ul = document.getElementById("prop-sugg"), nq = dsNorm((q || "").trim());
    if (!nq) { ul.innerHTML = ""; return; }
    await DiagSignes.ensureLoaded();
    if (document.getElementById("prop-search").value !== q) return;   // saisie dépassée
    const mots = nq.split(/\s+/);
    const l = this.options().filter(o => { const t = dsNorm(o.nom + " " + o.sous); return mots.every(m => t.includes(m)); }).slice(0, 14);
    ul.innerHTML = l.length ? l.map(o => `<li data-c="${escapeHtml(o.c)}"><strong>${escapeHtml(o.nom)}</strong> <span class="muted">${escapeHtml(o.sous)}</span></li>`).join("") : `<li class="muted">Aucun résultat.</li>`;
    ul.querySelectorAll("li[data-c]").forEach(li => li.addEventListener("click", () => {
      const c = li.dataset.c;
      if (!this.diag.includes(c)) { if (this.diag.length >= this.MAX_DIAG) this.diag.shift(); this.diag.push(c); }
      document.getElementById("prop-search").value = ""; ul.innerHTML = "";
      this.ouvert();
    }));
  },

  suggererSigne(q) {
    const ul = document.getElementById("prop-signe-sugg"), nq = dsNorm((q || "").trim());
    if (!nq || !DiagSignes.courtsData) { ul.innerHTML = ""; return; }
    const l = DiagSignes.courtsData.signes.filter(s => !this.signes.has(s.id) && dsNorm(s.label).includes(nq)).slice(0, 10);
    ul.innerHTML = l.map(s => `<li data-s="${escapeHtml(s.id)}">${escapeHtml(s.label)} <span class="muted">${escapeHtml(s.categorie)}</span></li>`).join("");
    ul.querySelectorAll("li").forEach(li => li.addEventListener("click", () => {
      this.signes.add(li.dataset.s);
      document.getElementById("prop-signe").value = ""; ul.innerHTML = "";
      this.rendreChoix(); this.rendre();
    }));
  },

  rendreChoix() {
    document.getElementById("prop-diag").innerHTML = this.diag.map(c => `<span class="chosen-item">${escapeHtml(DiagSignes.loaded ? this.nomDiag(c) : c)}<button type="button" data-d="${escapeHtml(c)}" aria-label="Retirer">✕</button></span>`).join("") || `<span class="muted">Aucun diagnostic choisi.</span>`;
    document.getElementById("prop-signes").innerHTML = [...this.signes].map(s => `<span class="chosen-item chosen-court">${escapeHtml((DiagSignes.courtsInfo.get(s) || {}).label || s)}<button type="button" data-s="${escapeHtml(s)}" aria-label="Retirer">✕</button></span>`).join("");
    document.querySelectorAll("#prop-diag [data-d]").forEach(b => b.addEventListener("click", () => { this.diag.splice(this.diag.indexOf(b.dataset.d), 1); this.rendreChoix(); this.rendre(); }));
    document.querySelectorAll("#prop-signes [data-s]").forEach(b => b.addEventListener("click", () => { this.signes.delete(b.dataset.s); this.rendreChoix(); this.rendre(); }));
  },

  // « fáng fēng (donne …) », « dì gǔ pí ou huáng qín », « huáng lián 3g » -> substance cherchée dans la pharmacopée
  substAjout(a) { return { substance_pinyin: String(a).replace(/\(.*?\)/g, "").split(/\s+ou\s+/)[0].replace(/\s+\d.*$/, "").trim() }; },

  // texte de traitement d'une fiche de syndrome (normalisé) : sert à repérer les formules qu'elle cite
  texteTraitement(detail) { return SubstanceNature.cle(JSON.stringify([detail.traitement || "", detail.propositions_traitement || ""])); },

  classer() {
    const sds = this.diag.map(c => this.sd(c)).filter(Boolean);
    if (!sds.length) return [];
    const signesSynd = new Set(); this.diag.forEach(c => this.signesDe(c).forEach(i => signesSynd.add(i)));
    const nomsJetons = this.jetons(this.diag.map(c => this.nomDiag(c)).join(" "));
    const txtTrait = sds.map(sd => this.texteTraitement(sd.detail)).join("|");
    const res = [];
    (Formules.index || []).forEach(f => {
      const m = this.mods[f.id] || { signes: [], modifications: [] };
      const norm = (Comparateur._norm[f.categorie_id] || {})[f.id] || {};
      const texteF = this.jetons([f.indications_syndrome, norm.syndrome_court, ...(norm.syndromes || []).map(s => s.nom)].join(" "));
      const commun = [...nomsJetons].filter(t => texteF.has(t));
      const cov = nomsJetons.size ? commun.length / nomsJetons.size : 0;
      const B = new Set(m.signes);
      const inter = [...signesSynd].filter(i => B.has(i));
      const dice = signesSynd.size + B.size ? (2 * inter.length) / (signesSynd.size + B.size) : 0;
      const cf = SubstanceNature.cle(f.pinyin);
      const lien = cf.length >= 6 && txtTrait.includes(cf);
      const score = (lien ? 60 : 0) + (cov >= 0.5 ? 40 * cov : 0) + 40 * dice;
      if (score < 12) return;
      res.push({ f, cle: f.id, score, lien, cov, commun, inter, B });
    });
    // variations nommées (sous-formules) : même méthode, d'après le texte du cours qui les décrit
    const parentsRetenus = new Set(res.map(r => r.f.id));
    (Formules.variations || []).forEach(v => {
      const parent = Formules.byId.get(v.parent);
      if (!parent) return;
      const tv = this.jetons([v.nom, ...v.alias, v.texte].join(" "));
      const commun = [...nomsJetons].filter(t => tv.has(t));
      const cov = nomsJetons.size ? commun.length / nomsJetons.size : 0;
      const B = new Set(v.signes);
      const inter = [...signesSynd].filter(i => B.has(i));
      const dice = signesSynd.size + B.size ? (2 * inter.length) / (signesSynd.size + B.size) : 0;
      const lien = [v.nom, ...v.alias].some(n => { const c = SubstanceNature.cle(n); return c.length >= 6 && txtTrait.includes(c); });
      const score = (lien ? 60 : 0) + (cov >= 0.5 ? 40 * cov : 0) + 40 * dice;
      if (score < 12 || !(lien || parentsRetenus.has(v.parent) || score >= 40)) return;     // une variation n'apparaît que si son origine est retenue, si le syndrome la cite ou si elle correspond nettement
      res.push({ f: parent, v, cle: v.id, score, lien, cov, commun, inter, B });
    });
    res.sort((a, b) => b.score - a.score);
    return res.slice(0, 10).map(r => ({ ...r, signesSynd }));
  },

  async rendre() {
    const zone = document.getElementById("prop-res");
    if (!this.diag.length) { zone.innerHTML = `<p class="muted">Choisis un diagnostic (un à ${this.MAX_DIAG} syndromes) pour obtenir des formules.</p>`; return; }
    if (!this.mods) { zone.innerHTML = `<p class="muted">Chargement…</p>`; return; }
    const classement = this.classer();
    if (!classement.length) { zone.innerHTML = `<p class="muted">Aucune formule de ta base ne correspond clairement à ce diagnostic. Elle ne couvre pas encore ce syndrome : rien n'est inventé.</p>`; return; }
    this._ids = classement.map(r => r.cle);
    const meilleur = classement[0].score;
    const fiches = await Promise.all(classement.map(r => Store.readJSON("formules/" + r.f.chemin).catch(() => null)));
    zone.innerHTML = `<p class="muted prop-avert">Aide à la réflexion et à la révision, pas une prescription : les formules viennent de ta base de cours, classées d'après le lien avec la fiche du syndrome, l'indication et les signes en commun. Vérifie toujours dans la fiche.</p>` +
      classement.map((r, i) => this.carte(r, fiches[i], meilleur)).join("");
    zone.querySelectorAll("[data-fiche]").forEach(b => b.addEventListener("click", () => { const f = Formules.index.find(x => x.id === b.dataset.fiche); if (f) { document.querySelector('.tab-btn[data-tab="formules"]').click(); Formules.showDetail(f); } }));
    zone.querySelectorAll("[data-cmp]").forEach(b => b.addEventListener("click", () => Comparateur.ajouterFormule(b.dataset.cmp)));
    zone.querySelectorAll("input[data-mod]").forEach(c => c.addEventListener("change", () => {
      const [fid, k] = c.dataset.mod.split("|");
      const s = this.choix[fid] || (this.choix[fid] = new Set());
      if (c.checked) s.add(+k); else s.delete(+k);
      this.rendreCompo(fid);
    }));
    zone.querySelectorAll("[data-var]").forEach(b => b.addEventListener("click", () => { const v = Formules.varParId.get(b.dataset.var); if (v) { document.querySelector('.tab-btn[data-tab="formules"]').click(); Formules.showVariation(v); } }));
    classement.forEach((r, i) => { if (!r.v) this.rendreCompo(r.f.id, fiches[i]); });
    this.rendreTousBudgets();
    this._fiches = Object.fromEntries(classement.map((r, i) => [r.cle, fiches[i]]));
  },

  carteVariation(r, fiche, meilleur) {
    const v = r.v, f = r.f;
    const label = i => (DiagSignes.courtsInfo.get(i) || {}).label || i;
    const raisons = [];
    if (r.lien) raisons.push(`<span class="prop-raison prop-lien">Citée dans la fiche du syndrome</span>`);
    if (r.cov >= 0.5) raisons.push(`<span class="prop-raison">Indication proche : ${escapeHtml(r.commun.join(", "))}</span>`);
    if (r.inter.length) raisons.push(`<span class="prop-raison">${r.inter.length} signe(s) en commun : ${escapeHtml(r.inter.slice(0, 6).map(label).join(", "))}${r.inter.length > 6 ? "…" : ""}</span>`);
    const chips = [...v.ajouts.map(a => `<span class="prop-aj">${Animaux.marque(a)}+ ${SubstanceNature.nomTexte(a)} ${SubstanceNature.pastille(this.substAjout(a))} ${SubstanceNature.pastilleDose(this.substAjout(a))}</span>`), ...v.retraits.map(a => `<span class="prop-ret">− ${SubstanceNature.nomTexte(a)}</span>`)].join(" ");
    const lignes = (v.composition_deduite === false || (v.non_detaillee && !v.ajouts.length && !v.retraits.length)) ? null : Formules.compositionVariation(v, fiche);
    const an = Animaux.depuisLignes(lignes ? lignes.filter(l => l.statut !== "retire").map(l => l.c) : (v.non_detaillee && !v.ajouts.length ? [] : (fiche && fiche.composition) || []), v.ajouts, fiche && fiche.mode_de_preparation_posologie, v.nom);
    return `<article class="prop-formule prop-variation">
      <div class="prop-tete"><div><strong class="prop-nom">${escapeHtml(v.nom)}</strong> ${v.hanzi ? `<span class="hanzi">${escapeHtml(v.hanzi)}</span>` : ""}<div class="muted">${v.type === "variation" ? "Variation" : escapeHtml(v.type)} de ${escapeHtml(f.pinyin)} · ${escapeHtml(Formules.court(f.categorie_nom))}</div></div>
        <div class="prop-barre" title="Pertinence relative"><i style="width:${Math.round((r.score / meilleur) * 100)}%"></i></div></div>
      <div class="prop-raisons">${raisons.join(" ")}</div>
      ${v.non_detaillee ? `<p class="sx-alerte">Seulement citée par le cours : sa composition n'y est pas détaillée.</p>` : ""}
      <div class="prop-actions"><button type="button" class="edit-toggle-btn" data-var="${escapeHtml(v.id)}">Fiche de la variation</button> <button type="button" class="edit-toggle-btn" data-fiche="${escapeHtml(f.id)}">Fiche de ${escapeHtml(f.pinyin)}</button></div>
      ${chips ? `<div class="prop-chips">${chips}</div>` : ""}
      ${v.doses_citees ? `<p class="muted">Doses citées : ${escapeHtml(v.doses_citees)}</p>` : ""}
      ${Animaux.bloc(an)}
      <div class="prop-budget-zone" id="budget-${escapeHtml(v.id)}"></div>
      <details class="prop-orig"><summary>Selon le cours</summary>${escapeHtml(v.texte)}</details>
    </article>`;
  },

  carte(r, fiche, meilleur) {
    if (r.v) return this.carteVariation(r, fiche, meilleur);
    const f = r.f, m = this.mods[f.id] || { modifications: [] };
    const label = i => (DiagSignes.courtsInfo.get(i) || {}).label || i;
    const raisons = [];
    if (r.lien) raisons.push(`<span class="prop-raison prop-lien">Citée dans la fiche du syndrome</span>`);
    if (r.cov >= 0.5) raisons.push(`<span class="prop-raison">Indication proche : ${escapeHtml(r.commun.join(", "))}</span>`);
    if (r.inter.length) raisons.push(`<span class="prop-raison">${r.inter.length} signe(s) en commun : ${escapeHtml(r.inter.slice(0, 6).map(label).join(", "))}${r.inter.length > 6 ? "…" : ""}</span>`);
    // modifications : d'abord celles qui correspondent aux signes concomitants, puis aux signes du syndrome non couverts par la formule
    const lignes = m.modifications.map((mod, k) => {
      const concom = mod.signes.filter(s => this.signes.has(s));
      const synd = mod.signes.filter(s => !concom.includes(s) && r.signesSynd.has(s) && !r.B.has(s));
      return { mod, k, concom, synd, rang: concom.length ? 2 : synd.length ? 1 : 0 };
    });
    const pertinentes = lignes.filter(l => l.rang > 0).sort((a, b) => b.rang - a.rang || b.concom.length - a.concom.length);
    const autres = lignes.filter(l => l.rang === 0);
    const ligne = l => {
      const mod = l.mod, cle = `${f.id}|${l.k}`;
      const pourquoi = l.concom.length ? `Signe concomitant : ${l.concom.map(label).join(", ")}` : l.synd.length ? `Signe du syndrome non couvert par la formule : ${l.synd.map(label).join(", ")}` : "";
      const ajouts = mod.ajouts.map(a => `<span class="prop-aj">${Animaux.marque(a)}+ ${SubstanceNature.nomTexte(a)} ${SubstanceNature.pastille(this.substAjout(a))} ${SubstanceNature.pastilleDose(this.substAjout(a))}</span>`).join(" ");
      const retraits = mod.retraits.map(a => `<span class="prop-ret">− ${SubstanceNature.nomTexte(a)}</span>`).join(" ");
      return `<label class="prop-mod${l.rang ? " pert" : ""}"><input type="checkbox" data-mod="${escapeHtml(cle)}"${(this.choix[f.id] || new Set()).has(l.k) ? " checked" : ""}>` +
        `<span><strong>${escapeHtml(mod.condition || mod.texte.slice(0, 90))}</strong>${mod.source === "carte" ? ' <span class="pm-src">carte mentale</span>' : ""}${mod.principe && mod.condition ? ` <span class="muted">— ${escapeHtml(mod.principe)}</span>` : ""}` +
        `<br>${ajouts} ${retraits}${pourquoi ? `<br><span class="prop-pourquoi">${escapeHtml(pourquoi)}</span>` : ""}` +
        `<details class="prop-orig"><summary>texte d'origine</summary>${escapeHtml(mod.texte)}</details></span></label>`;
    };
    const ci = fiche && fiche.contre_indications_precautions ? `<details class="prop-ci"><summary>⚠ Contre-indications / précautions</summary><div class="tcm-text">${formatFormuleField(fiche.contre_indications_precautions)}</div></details>` : "";
    return `<article class="prop-formule">
      <div class="prop-tete"><div><strong class="prop-nom">${escapeHtml(f.pinyin)}</strong> ${fiche && fiche.hanzi ? `<span class="hanzi">${escapeHtml(fiche.hanzi)}</span>` : ""}<div class="muted">${escapeHtml(f.nom_fr || "")} · ${escapeHtml(Formules.court(f.categorie_nom))}</div></div>
        <div class="prop-barre" title="Pertinence relative"><i style="width:${Math.round((r.score / meilleur) * 100)}%"></i></div></div>
      <div class="prop-raisons">${raisons.join(" ")}</div>
      <div class="prop-actions"><button type="button" class="edit-toggle-btn" data-fiche="${escapeHtml(f.id)}">Fiche</button> <button type="button" class="cmp-add" data-cmp="${escapeHtml(f.id)}">⇄ Comparer</button></div>
      ${Animaux.bloc(Animaux.depuisFiche(fiche || { composition: [] }))}
      <div class="prop-budget-zone" id="budget-${escapeHtml(f.id)}"></div>
      ${ci}
      <h4 class="sec-sub">Modifications possibles ${pertinentes.length ? `(${pertinentes.length} correspondent à tes signes)` : ""}</h4>
      ${pertinentes.length ? pertinentes.map(ligne).join("") : `<p class="muted">Aucune modification ne correspond aux signes indiqués${this.signes.size ? "" : " (ajoute des signes concomitants ci-dessus)"}.</p>`}
      ${autres.length ? `<details class="prop-autres"><summary>Autres modifications courantes (${autres.length})</summary>${autres.map(ligne).join("")}</details>` : ""}
      <div class="prop-compo" id="compo-${escapeHtml(f.id)}"></div>
    </article>`;
  },

  // format et budget (SINOLUX) : coût du traitement selon le format, d'après le poids et la durée
  rendreTousBudgets() { (this._ids || []).forEach(id => this.rendreBudget(id)); },
  rendreBudget(fid) {
    const el = document.getElementById("budget-" + fid);
    if (!el || !Sinolux.pret()) return;
    const poids = Math.max(5, Math.min(250, parseFloat(document.getElementById("prop-poids").value) || 70));
    const jours = Math.max(1, Math.min(365, parseInt(document.getElementById("prop-jours").value, 10) || 30));
    const budget = parseFloat(document.getElementById("prop-budget").value) || 0;
    const v = Formules.varParId.get(fid);
    const modif = v ? !(v.sinolux || []).length : (this.choix[fid] || new Set()).size > 0;
    const r = Sinolux.calcul(v ? v.parent : fid, poids, jours, modif, v && (v.sinolux || []).length ? v.sinolux : null);
    const e2 = x => x.toFixed(2).replace(".", ",");
    const code = r.code ? `Code SINOLUX <span class="sx-code">${escapeHtml(r.code.code)}</span> · ${Sinolux.formatsTexte(r.code).map(escapeHtml).join(", ")}` : "Pas de code « toute prête » : composition sur mesure";
    // avec un budget : seuls les formats qui y rentrent sont affichés
    const retenues = budget > 0 ? r.lignes.filter(l => l.pat <= budget) : r.lignes;
    const masques = r.lignes.length - retenues.length;
    const lignes = retenues.map(l => {
      const mois = jours === 30 ? "" : `<div class="muted">≈ ${e2(l.pat * 30 / jours)} € / 30 j</div>`;
      return `<tr><td><strong>${escapeHtml(l.format)}</strong> <span class="muted">${escapeHtml(l.lib)}</span></td><td>${escapeHtml(l.dose)}</td><td>${escapeHtml(l.qte)}</td><td>${e2(l.p)} €</td><td><strong>${e2(l.pat)} €</strong>${mois}</td></tr>`;
    }).join("");
    const moinsCher = r.lignes[0];
    const message = budget > 0 && !retenues.length ? `<p class="sx-alerte">Aucun format ne rentre dans ${e2(budget)} € pour ${jours} jours : le moins cher est ${escapeHtml(moinsCher.format)} (${escapeHtml(moinsCher.lib)}) à ${e2(moinsCher.pat)} €, soit ${e2(moinsCher.pat - budget)} € de plus.</p>` : (masques ? `<p class="muted">${masques} format(s) au-dessus du budget de ${e2(budget)} € masqué(s).</p>` : "");
    el.innerHTML = `<details class="sx-budget" open><summary>Format et budget — ${jours} jours, ${poids} kg${modif ? (v ? " (variation sans code « toute prête » : sur mesure)" : " (composition modifiée : sur mesure)") : ""}</summary>` +
      `<p class="muted">${code}</p>` +
      message + (lignes ? `<div class="sx-defile"><table class="sx-tab"><thead><tr><th>Format</th><th>Dose / jour</th><th>À commander</th><th>Prix thérapeute</th><th>Prix patient</th></tr></thead><tbody>${lignes}</tbody></table></div>` : "") +
      `<p class="muted sx-note">Tarifs SINOLUX 2026_2 TTC ; prix patient = prix thérapeute + 15 %, hors frais de port (offerts dès 150 €, ou pour 200 g de CP d'une même formule). Dose : posologie du laboratoire pour ce poids, à adapter selon la constitution, la Rate et la phase de la maladie. Les comprimés offerts (+20, +40) ne sont pas comptés. WAN et PIAN n'existent que pour certaines formules « toutes prêtes ». Gélules : d'origine animale par défaut chez SINOLUX, gélules végétales (Véga CAPS) sur demande.</p></details>`;
  },

  // composition résultante : base - retraits + ajouts cochés
  rendreCompo(fid, fiche) {
    this.rendreBudget(fid);
    const el = document.getElementById("compo-" + fid);
    if (!el) return;
    fiche = fiche || (this._fiches && this._fiches[fid]);
    const cochees = [...(this.choix[fid] || [])];
    if (!cochees.length || !fiche) { el.innerHTML = ""; return; }
    const mods = (this.mods[fid] || { modifications: [] }).modifications;
    const retirees = new Set(), ajoutees = [];
    cochees.forEach(k => { const m = mods[k]; if (!m) return; m.retraits.forEach(r => retirees.add(SubstanceNature.cle(r.replace(/\(.*?\)/g, "")))); m.ajouts.forEach(a => { if (!ajoutees.includes(a)) ajoutees.push(a); }); });
    const base = (fiche.composition || []).map(c => {
      const sorti = retirees.has(SubstanceNature.cle(String(c.substance_pinyin).replace(/\(.*?\)/g, "")));
      return `<li class="${sorti ? "prop-sorti" : ""}">${SubstanceNature.nom(c, escapeHtml(String(c.substance_pinyin)))} <span class="muted">${escapeHtml(c.dose || "")}</span> ${SubstanceNature.pastille(c)}${sorti ? " <em>(retirée)</em>" : ""}</li>`;
    }).join("");
    const plus = ajoutees.map(a => {
      const sub = this.substAjout(a), dose = SubstanceNature.pastilleDose(sub), dejaDose = /\d\s*g\b/i.test(a);
      return `<li class="prop-ajoute">${Animaux.marque(a)}+ ${SubstanceNature.nomTexte(a)} ${dose || (dejaDose ? "" : `<span class="muted">dose à définir</span>`)} ${SubstanceNature.pastille(sub)}</li>`;
    }).join("");
    el.innerHTML = `<h4 class="sec-sub">Formule modifiée (modifications cochées)</h4><ul class="prop-liste">${base}${plus}</ul><p class="muted">Dose des ajouts : fourchette de référence du jeu Connections MTC (la base des modifications ne donne pas de dose) ; * = texte complet dans l’info-bulle. À ajuster selon ta source et le patient.</p>`;
  }
};
Proposer.init();

/* ===== Tableaux comparatifs de syndromes (comme les tableaux par famille de formules) =====
   Filtres combinables : type, organe / vaisseau / niveau, catégorie (vide, plénitude, plan…), zone touchée, signe. */
Object.assign(Comparateur, {
  CAP: 16,
  ts: { type: new Set(), sous: new Set(), cat: new Set(), zone: new Set(), signes: new Set(), tri: "type", champs: new Set(), champsInit: false },
  _attrs: null,
  FACETTES: [["type", "Type"], ["sous", "Organe / vaisseau / niveau"], ["cat", "Catégorie"], ["zone", "Zone touchée (citée dans les signes)"]],
  ORDRE_TYPES: ["Organes", "Externes", "Qi, sang, liquides", "Canaux", "Merveilleux vaisseaux"],

  initTabSyn() {
    document.getElementById("cmp-mode-tabsyn").addEventListener("click", () => this.setMode("tabsyn"));
    document.getElementById("cmp-mode-arbre").addEventListener("click", () => this.setMode("arbre"));
    document.getElementById("cts-tri").addEventListener("change", e => { this.ts.tri = e.target.value; this.rendreTabSyn(); });
    document.getElementById("cts-reinit").addEventListener("click", () => { ["type", "sous", "cat", "zone", "signes"].forEach(k => this.ts[k].clear()); this.rendreTabSyn(); });
    document.getElementById("cts-print").addEventListener("click", () => window.print());
  },

  // ---- arbre par famille de formules : dans quelle situation choisir quelle formule de la classe
  async ouvrirArbre() {
    const zone = document.getElementById("cmp-arbre-familles"), cats = Formules.categories();
    let cur = null; try { cur = localStorage.getItem("mtc_arbre_famille"); } catch (e) { /* aucune famille mémorisée */ }
    if (!cats.some(c => c[0] === cur)) cur = cats[0] && cats[0][0];
    zone.innerHTML = cats.map(([id, nom]) => `<button type="button" class="cat-chip${id === cur ? " active" : ""}" data-f="${escapeHtml(id)}">${escapeHtml(Formules.court(nom))} (${Formules.index.filter(f => f.categorie_id === id).length})</button>`).join("");
    zone.querySelectorAll("button").forEach(b => b.addEventListener("click", () => { try { localStorage.setItem("mtc_arbre_famille", b.dataset.f); } catch (e) { /* ignoré */ } this.ouvrirArbre(); }));
    await this.rendreArbre(cur);
  },

  async rendreArbre(id) {
    const corps = document.getElementById("cmp-arbre-corps");
    if (!id) { corps.innerHTML = ""; return; }
    corps.innerHTML = `<p class="muted">Chargement…</p>`;
    if (!this._norm) { try { this._norm = await Store.readJSON("formules/tableaux/normalisation.json"); } catch (e) { this._norm = {}; } }
    await SubstanceNature.ensureLoaded();
    const cols = [];
    for (const e of Formules.index.filter(f => f.categorie_id === id)) { try { cols.push({ g: await Store.readJSON("formules/" + e.chemin), id: e.id, nom: e.pinyin }); } catch (err) { /* formule illisible : ignorée */ } }
    if (cols.length < 2) { corps.innerHTML = `<p class="muted">Cette famille n'a qu'une formule : rien à comparer.</p>`; return; }
    corps.innerHTML = `<div class="pf-vue">${ProchesFormules.arbre(cols, null)}</div>${CarteMentale.blocFamille(id)}`;
    corps.querySelectorAll("[data-pf-fiche]").forEach(b => b.addEventListener("click", () => { const e = Formules.index.find(x => x.id === b.dataset.pfFiche); if (e) { document.querySelector('.tab-btn[data-tab="formules"]').click(); Formules.showDetail(e); } }));
    corps.querySelectorAll("[data-pf-cmp]").forEach(b => b.addEventListener("click", () => this.ajouterFormule(b.dataset.pfCmp)));
    ProchesFormules.survol(corps);
    ProchesFormules.tracer(corps);
    if (!this._resizeArbre) { this._resizeArbre = true; window.addEventListener("resize", () => { const c = document.getElementById("cmp-arbre-corps"); if (c && c.offsetParent) ProchesFormules.tracer(c); }); }
  },

  attributs(e) {
    const raw = (Syndromes.rawIndexByDomaine[e.domaine] || []).find(r => (r.chemin || r.chemin_relatif) === e.chemin) || {};
    const net = t => String(t || "—").replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+/g, " ").trim() || "—";
    switch (e.domaine) {
      case "organes": return { type: "Organes", sous: raw.organe || "—", cat: raw.categorie || "—" };
      case "externes": return { type: "Externes", sous: net(raw.niveau_ou_couche), cat: net(raw.systeme_diagnostique) };
      case "qi_sang_liquides": return { type: "Qi, sang, liquides", sous: net(raw.categorie_generale), cat: net(raw.sous_categorie) };
      case "canaux": return { type: "Canaux", sous: raw.organe || e.sousLabel || "—", cat: "Canal (régulier, luo, tendineux)" };
      default: return { type: "Merveilleux vaisseaux", sous: raw.vaisseau || e.sousLabel || "—", cat: "Plan " + (raw.plan || "—") };
    }
  },

  async chargerTabSyn() {
    await DiagSignes.ensureLoaded();
    await ZonesCorps.ensureLoaded();
    if (this._attrs) return;
    const zd = ZonesCorps.data;
    // zones citées dans les signes ; les signes de langue, d'enduit, de pouls et de teint ne comptent pas (ce sont des signes d'examen, pas une zone atteinte),
    // et « urines » seul n'indique pas une zone génitale pour un syndrome entier
    const motifs = zd ? zd.zones.map(z => [z.id, [...z.motifs, ...(z.motifs_implicites || []).filter(p => !/urines/.test(p))].map(p => new RegExp(p))]) : [];
    this._attrs = DiagSignes.syndromesData.map(sd => {
      const a = this.attributs(sd.entry);
      const zones = new Set();
      sd.rows.forEach(r => {
        const n = ZonesCorps.norm(r.text).replace(/\b(?:langue|enduit|pouls|teint)\b[^,;.]*/g, " ");
        motifs.forEach(([id, res]) => { if (res.some(re => re.test(n))) zones.add(id); });
      });
      if (sd.entry.domaine === "canaux" && zd && zd.canaux[sd.entry.id]) Object.keys(zd.canaux[sd.entry.id].zones).forEach(z => zones.add(z));
      const courts = new Set();
      sd.courtsParCle.forEach(ids => ids.forEach(i => courts.add(i)));
      return { sd, cle: DiagSignes.cleSynd(sd), ...a, zones: [...zones].map(z => ZonesCorps.labelOf(z)), courts };
    });
  },

  valeursDe(f, x) { return f === "zone" ? x.zones : [x[f]]; },

  // syndromes retenus par les filtres (sauf éventuellement une facette, pour calculer les effectifs des autres choix)
  candidats(sauf) {
    return this._attrs.filter(x => {
      for (const [f] of this.FACETTES) {
        if (f === sauf || !this.ts[f].size) continue;
        if (!this.valeursDe(f, x).some(v => this.ts[f].has(v))) return false;
      }
      for (const s of this.ts.signes) if (!x.courts.has(s)) return false;
      return true;
    });
  },

  async ouvrirTabSyn() {
    document.getElementById("cts-wrap").innerHTML = `<p class="muted">Chargement des syndromes…</p>`;
    try { await this.chargerTabSyn(); } catch (e) { document.getElementById("cts-wrap").innerHTML = `<p class="muted">Impossible de charger (${escapeHtml(e.message)}).</p>`; return; }
    this.rendreTabSyn();
  },

  rendreTabSyn() {
    if (!this._attrs) return;
    const T = this.ts, hote = document.getElementById("cts-facettes");
    hote.innerHTML = this.FACETTES.map(([f, titre]) => {
      const eff = new Map();
      this.candidats(f).forEach(x => this.valeursDe(f, x).forEach(v => eff.set(v, (eff.get(v) || 0) + 1)));
      T[f].forEach(v => { if (!eff.has(v)) eff.set(v, 0); });
      let vals = [...eff.entries()];
      vals.sort((a, b) => f === "type" ? this.ORDRE_TYPES.indexOf(a[0]) - this.ORDRE_TYPES.indexOf(b[0]) : b[1] - a[1] || a[0].localeCompare(b[0], "fr"));
      return `<div class="cts-facette"><div class="cts-titre">${escapeHtml(titre)} ${T[f].size ? `<span class="muted">(${T[f].size} choisi${T[f].size > 1 ? "s" : ""})</span>` : ""}</div>` +
        `<div class="cts-puces">${vals.map(([v, n]) => `<button type="button" class="cat-chip${T[f].has(v) ? " active" : ""}${n === 0 && !T[f].has(v) ? " cts-vide" : ""}" data-f="${f}" data-v="${escapeHtml(v)}">${escapeHtml(v)} (${n})</button>`).join("")}</div></div>`;
    }).join("") +
      `<div class="cts-facette"><div class="cts-titre">Avec le signe court <span class="muted">(tous les signes choisis)</span></div>` +
      `<div class="cts-puces">${[...T.signes].map(s => `<span class="chosen-item chosen-court">${escapeHtml((DiagSignes.courtsInfo.get(s) || {}).label || s)}<button type="button" data-ds="${escapeHtml(s)}" aria-label="Retirer">✕</button></span>`).join("")}` +
      `<input type="search" id="cts-signe" placeholder="Ajouter un signe (ex : langue rouge)…" autocomplete="off"></div><ul id="cts-signe-sugg" class="cts-sugg"></ul></div>`;
    hote.querySelectorAll("button[data-f]").forEach(b => b.addEventListener("click", () => {
      const s = T[b.dataset.f]; if (s.has(b.dataset.v)) s.delete(b.dataset.v); else s.add(b.dataset.v);
      this.rendreTabSyn();
    }));
    hote.querySelectorAll("button[data-ds]").forEach(b => b.addEventListener("click", () => { T.signes.delete(b.dataset.ds); this.rendreTabSyn(); }));
    const champ = document.getElementById("cts-signe"), sugg = document.getElementById("cts-signe-sugg");
    champ.addEventListener("input", () => {
      const nq = dsNorm(champ.value.trim());
      const l = nq ? DiagSignes.courtsData.signes.filter(s => !T.signes.has(s.id) && dsNorm(s.label).includes(nq)).slice(0, 10) : [];
      sugg.innerHTML = l.map(s => `<li data-s="${escapeHtml(s.id)}">${escapeHtml(s.label)} <span class="muted">${escapeHtml(s.categorie)}</span></li>`).join("");
      sugg.querySelectorAll("li").forEach(li => li.addEventListener("click", () => { T.signes.add(li.dataset.s); this.rendreTabSyn(); }));
    });

    // résultats
    let res = this.candidats(null);
    const trie = {
      type: (a, b) => this.ORDRE_TYPES.indexOf(a.type) - this.ORDRE_TYPES.indexOf(b.type) || a.sous.localeCompare(b.sous, "fr") || a.sd.entry.nom.localeCompare(b.sd.entry.nom, "fr"),
      nom: (a, b) => a.sd.entry.nom.localeCompare(b.sd.entry.nom, "fr"),
      signes: (a, b) => b.courts.size - a.courts.size || a.sd.entry.nom.localeCompare(b.sd.entry.nom, "fr")
    }[T.tri];
    res = res.slice().sort(trie);
    const filtres = ["type", "sous", "cat", "zone", "signes"].some(k => T[k].size);
    const wrap = document.getElementById("cts-wrap"), titre = document.getElementById("cts-print-titre");
    const resume = [...T.type, ...T.sous, ...T.cat, ...T.zone, ...[...T.signes].map(s => (DiagSignes.courtsInfo.get(s) || {}).label || s)].join(" · ");
    titre.textContent = filtres ? `Syndromes — ${resume}` : "Syndromes";
    // catégories de signes proposées (celles présentes dans les syndromes affichés)
    const aff = res.slice(0, this.CAP);
    const cats = [];
    DiagSignes.courtsData.signes.forEach(s => { if (!cats.includes(s.categorie) && aff.some(x => x.courts.has(s.id))) cats.push(s.categorie); });
    if (!T.champsInit) { cats.forEach(c => T.champs.add(c)); T.champsInit = true; }
    document.getElementById("cts-champs").innerHTML = cats.map(c => `<button type="button" class="cat-chip${T.champs.has(c) ? " active" : ""}" data-c="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("");
    document.querySelectorAll("#cts-champs [data-c]").forEach(b => b.addEventListener("click", () => { if (T.champs.has(b.dataset.c)) T.champs.delete(b.dataset.c); else T.champs.add(b.dataset.c); this.rendreTabSyn(); }));
    if (!filtres) { wrap.innerHTML = `<p class="muted">Choisis un ou plusieurs filtres ci-dessus (type, organe, catégorie, zone ou signe) : le tableau compare les syndromes retenus, ${this.CAP} au maximum.</p>`; return; }
    if (!res.length) { wrap.innerHTML = `<p class="muted">Aucun syndrome ne correspond à ces filtres.</p>`; return; }
    const note = res.length > this.CAP ? `<p class="muted">${res.length} syndromes correspondent : seuls les ${this.CAP} premiers sont affichés (tri choisi). Ajoute un filtre pour affiner.</p>` : `<p class="muted">${res.length} syndrome(s).</p>`;
    wrap.innerHTML = note + this.tableauTabSyn(aff, cats);
    this.brancherReplis(wrap);
    wrap.querySelectorAll("th.tab-comp-formule").forEach(th => th.addEventListener("click", () => {
      const x = aff.find(y => y.cle === th.dataset.cle); if (x) PostIt.open(x.sd.entry);
    }));
  },

  tableauTabSyn(aff, cats) {
    const n = aff.length, T = this.ts;
    const tete = aff.map(x => `<th class="tab-comp-formule" data-cle="${escapeHtml(x.cle)}" title="Ouvrir la fiche">${escapeHtml(x.sd.entry.nom)}<br><span class="cts-sous">${escapeHtml(x.sous)}${x.cat !== "—" ? " · " + escapeHtml(x.cat) : ""}</span></th>`).join("");
    const section = t => `<tr class="tab-comp-section"><th colspan="${n + 1}">${escapeHtml(t)}</th></tr>`;
    let corps = `<tr><th>Type</th>${aff.map(x => `<td class="tab-comp-syndrome">${escapeHtml(x.type)}</td>`).join("")}</tr>`;
    corps += `<tr><th>Zones citées</th>${aff.map(x => `<td class="tab-comp-syndrome">${x.zones.length ? escapeHtml(x.zones.slice(0, 8).join(", ")) + (x.zones.length > 8 ? " …" : "") : "—"}</td>`).join("")}</tr>`;
    const infos = [...DiagSignes.courtsInfo.values()];
    cats.filter(c => T.champs.has(c)).forEach(c => {
      const lignes = infos.filter(s => s.categorie === c && aff.some(x => x.courts.has(s.id)));
      if (!lignes.length) return;
      corps += section(c) + lignes.map(s => {
        const tous = aff.every(x => x.courts.has(s.id));
        return `<tr${tous && n > 1 ? ' class="cts-commun"' : ""}><th>${escapeHtml(s.label)}</th>${aff.map(x => `<td class="tab-comp-x">${x.courts.has(s.id) ? "X" : ""}</td>`).join("")}</tr>`;
      }).join("");
    });
    return `<table class="tab-comp"><thead><tr><th class="tab-comp-corner">SYN</th>${tete}</tr></thead><tbody>${corps}</tbody></table>`;
  }
});
Comparateur.initTabSyn();

/* ============================= Utils ============================= */
// Aplati récursivement toutes les chaînes de texte d'un objet JSON (indications, points,
// avertissements, etc.) en un seul blob minuscule, pour que la recherche globale trouve du
// contenu qui n'est pas dans le résumé léger d'un index (ex: une indication citée sur un point).
// Normalise un texte pour la recherche : minuscules, sans accents, apostrophes et espaces unifiés.
const _normMemo = new Map();
function normalizeSearch(str) {
  const s = String(str || "");
  let r = _normMemo.get(s);
  if (r === undefined) {
    r = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’‘`´]/g, "'").replace(/\s+/g, " ").trim();
    if (_normMemo.size > 4000) _normMemo.clear();
    _normMemo.set(s, r);
  }
  return r;
}

function flattenDetailText(d) {
  const parts = [];
  const walk = (v) => {
    if (typeof v === "string") parts.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(d);
  return parts.join(" ").toLowerCase();
}

// Suivi léger des fiches déjà ouvertes (localStorage), pour afficher un petit point rouge sur les
// entrées jamais consultées — utile en révision pour ne pas oublier des fiches. Une fiche peut être
// remarquée manuellement comme "non-vue" pour y revenir plus tard.
const SeenTracker = {
  _key(listKey) { return "mtc_seen_" + listKey; },
  _getSet(listKey) {
    try { return new Set(JSON.parse(localStorage.getItem(this._key(listKey)) || "[]")); }
    catch (e) { return new Set(); }
  },
  isSeen(listKey, id) { return this._getSet(listKey).has(id); },
  markSeen(listKey, id) {
    const s = this._getSet(listKey);
    if (s.has(id)) return;
    s.add(id);
    try { localStorage.setItem(this._key(listKey), JSON.stringify([...s])); } catch (e) { /* quota/privé */ }
  },
  markUnseen(listKey, id) {
    const s = this._getSet(listKey);
    if (!s.has(id)) return;
    s.delete(id);
    try { localStorage.setItem(this._key(listKey), JSON.stringify([...s])); } catch (e) { /* quota/privé */ }
  }
};

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* ===== Mise en forme visuelle des textes MTC denses =====
   N'altère jamais le contenu texte lui-même — uniquement le HTML généré à l'affichage.
   - formatFormuleField : champs des fiches formules (actions, modifications, comparaisons...) ->
     découpe en phrases, chaque phrase devient une puce ; un label de section en tête de phrase
     (Variation:, Composition:, Indications:...) est mis en évidence en ligne.
   - formatTcmText : texte narratif continu (descriptions Farrell) -> paragraphe simple.
   - formatArrayEntry : un élément d'un tableau JSON (ex: points_ou_structures_cles) -> si
     l'élément contient plusieurs sous-entrées "Label — clé valeur, clé valeur ; ..." séparées
     par des points-virgules, le restitue en tableau (ou sous-liste si pas de structure claire). */
const TCM_TONE_CHARS = "A-Za-zĀāÁáǍǎÀàĒēÉéĚěÈèĪīÍíǏǐÌìŌōÓóǑǒÒòŪūÚúǓǔÙùǕǖǗǘǙǚǛǜŃńŇňǸǹ";
const TCM_UPPER_CHARS = "A-ZĀÁǍÀĒÉĚÈĪÍǏÌŌÓǑÒŪÚǓÙ";
const TCM_LOWER_CHARS = "a-zāáǎàēéěèīíǐìōóǒòūúǔùńň";
const TCM_SECTION_LABELS = "Variations?|Composition|Indications?|Actions?|Mode de préparation(?:\\/posologie)?|Posologie|Contre-indications?|Précautions?|Modifications?|Comparaison|Tableau clinique|Syndrome";
const TCM_FORMULA_SUFFIXES = "Tāng|Tang|Sàn|Sǎn|San|Wán|Wan|Yǐn|Yin|Jiǎn|Jian|Dān|Dan|Gāo|Gao|Fāng|Fang";
// Noms des six catégories de canaux (Jue Yin, Shao Yin... ) : à mettre en gras, jamais en couleur.
// "Jue/Shao/Tai Yin" tombent sinon dans le piège du régex de noms de formules ci-dessous (suffixe Yin = 饮).
const TCM_CHANNEL_NAMES = ["Jue Yin", "Shao Yin", "Tai Yin", "Yang Ming", "Shao Yang", "Tai Yang"];

const TCM_PERVERS = [
  { re: /\b(vents?)\b/gi, cls: "tcm-pervers-vent" },
  { re: /\b(chaleurs?)\b/gi, cls: "tcm-pervers-chaleur" },
  { re: /\b(froide?s?)\b/gi, cls: "tcm-pervers-froid" },
  { re: /\b(stases?)\b/gi, cls: "tcm-pervers-stase" },
  { re: /\b(humidités?)\b/gi, cls: "tcm-pervers-humidite" }
];

function stripHanziGloss(s) {
  return s
    .replace(/\s?[（(][^()（）]*[一-鿿][^()（）]*[)）]/g, "")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ");
}

function colorizePervers(s) {
  let out = s;
  TCM_PERVERS.forEach(({ re, cls }) => {
    out = out.replace(re, (m) => `<span class="${cls}">${m}</span>`);
  });
  return out;
}

function tcmHighlightInline(str) {
  let s = colorizePervers(stripHanziGloss(str));
  s = s.replace(
    new RegExp(`(?<![A-Za-z${TCM_TONE_CHARS}])([${TCM_LOWER_CHARS}]+(?:\\s[${TCM_LOWER_CHARS}]+){0,3})(\\s*\\([^()<>]{1,20}\\))?\\s+(\\d+(?:[.,]\\d+)?(?:\\s?-\\s?\\d+(?:[.,]\\d+)?)?\\s?g)\\b`, "g"),
    (m, sub, paren, dose) => `<span class="tcm-substance">${sub}</span>${paren ? `<span class="tcm-note">${paren}</span>` : ""} <span class="tcm-dose">${dose}</span>`
  );
  // même chose pour un nom en pinyin avec majuscules (« Dú Huó 9 g ») : au moins un accent de ton
  s = s.replace(
    new RegExp(`(?<![A-Za-z${TCM_TONE_CHARS}])([${TCM_UPPER_CHARS}][${TCM_TONE_CHARS}]*(?:\\s[${TCM_UPPER_CHARS}][${TCM_TONE_CHARS}]*){0,3})(\\s*\\([^()<>]{1,20}\\))?\\s+(\\d+(?:[.,]\\d+)?(?:\\s?-\\s?\\d+(?:[.,]\\d+)?)?\\s?g)\\b`, "g"),
    (m, sub, paren, dose) => /[āáǎàēěīíǐìōóǒòūúǔǖǘǚǜ]/.test(sub) ? `<span class="tcm-substance">${sub}</span>${paren ? `<span class="tcm-note">${paren}</span>` : ""} <span class="tcm-dose">${dose}</span>` : m
  );
  s = s.replace(
    new RegExp(`\\b([${TCM_UPPER_CHARS}][${TCM_TONE_CHARS}]*(?:\\s[${TCM_UPPER_CHARS}][${TCM_TONE_CHARS}]*){0,5}\\s(?:${TCM_FORMULA_SUFFIXES}))\\b(\\s*[（(][^）)<>]{1,15}[）)])?`, "g"),
    (m, name, hanzi) => {
      if (TCM_CHANNEL_NAMES.includes(name.trim())) return m;
      return `<span class="tcm-formule">${name}</span>${hanzi ? `<span class="tcm-hanzi-inline">${hanzi}</span>` : ""}`;
    }
  );
  TCM_CHANNEL_NAMES.forEach(name => {
    s = s.replace(new RegExp(`\\b${name}\\b`, "gi"), `<strong>${name}</strong>`);
  });
  s = applyLiteMarkup(s);
  return s;
}

// Petite syntaxe de mise en forme manuelle, saisie via la barre d'outils de l'éditeur de fiches :
// **gras**, *italique*, __souligné__. Volontairement minimal (pas de markdown complet).
function applyLiteMarkup(s) {
  return s
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__(.+?)__/g, "<u>$1</u>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>");
}

// Découpe une chaîne sur un séparateur donné, sans jamais couper à l'intérieur de parenthèses.
function splitTopLevel(str, sep) {
  const parts = [];
  let depth = 0, cur = "";
  for (const ch of str) {
    if (ch === "(" || ch === "（") depth++;
    else if (ch === ")" || ch === "）") depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) { parts.push(cur); cur = ""; }
    else cur += ch;
  }
  parts.push(cur);
  return parts.map(s => s.trim()).filter(Boolean);
}

// Découpe en phrases sur ". " suivi d'une majuscule, sauf si le point suit un marqueur de liste
// à une seule lettre (A. B. C. ...), pour ne pas casser "A. Nom de formule..." en deux morceaux.
function tcmSplitSentences(s) {
  return s.split(new RegExp(`(?<!\\b[${TCM_UPPER_CHARS}])\\.\\s+(?=[${TCM_UPPER_CHARS}])`)).map(x => x.trim()).filter(Boolean);
}

function formatFormuleField(str) {
  if (str === null || str === undefined) return "";
  const raw = escapeHtml(String(str));
  if (/(^|\n)- /.test(raw)) {
    // texte écrit ligne par ligne (« - » = une puce) : une ligne = un élément
    const lignes = raw.split("\n").map(l => l.trim()).filter(Boolean);
    return `<ul class="tcm-list tcm-lignes">${lignes.map(l => `<li>${formatLigneSubstances(l.replace(/^-\s*/, ""))}</li>`).join("")}</ul>`;
  }
  const segments = tcmSplitSentences(raw);
  if (segments.length <= 1) {
    return `<p>${tcmHighlightInline(raw)}</p>`;
  }
  const items = segments.map(seg => {
    let text = /[.:;!?]$/.test(seg) ? seg : seg + ".";
    text = text.replace(
      new RegExp(`^(${TCM_SECTION_LABELS})\\s*:\\s*`),
      (m, label) => `<strong class="tcm-label-inline">${label} :</strong> `
    );
    return `<li>${tcmHighlightInline(text)}</li>`;
  }).join("");
  return `<ul class="tcm-list">${items}</ul>`;
}

// « Titre : plante 9 g (fonction) ; plante 6 g (fonction) ; … » (variantes) : une substance par ligne.
// Reçoit du texte déjà échappé ; les autres lignes sont rendues telles quelles.
function formatLigneSubstances(texte) {
  const parts = texte.split(" ; ");
  if (parts.length < 3 || parts.filter(p => /\d\s*g\b/.test(p)).length < 3) return tcmHighlightInline(texte);
  let titre = "";
  const t = parts[0].match(/^(.*?)\s:\s(.*)$/);
  if (t && !/\d\s*g\b/.test(t[1])) { titre = t[1]; parts[0] = t[2]; }
  const ligne = p => {
    const m = p.match(/^(\+\s*)?(.+?)((?:\s+\(?|\s*\()\d[\s\S]*)$/);
    if (!m) return tcmHighlightInline(p);
    const nom = stripHanziGloss(m[2]);
    const suite = tcmHighlightInline(m[3]).replace(/\d+(?:[.,]\d+)?(?:\s?-\s?\d+(?:[.,]\d+)?)?\s?g\b/, d => `<span class="tcm-dose">${d}</span>`);
    return `${m[1] || ""}<strong>${SubstanceNature.nom({ substance_pinyin: nom }, nom)}</strong>${suite}`;
  };
  return `${titre ? `<span class="var-titre">${tcmHighlightInline(titre)} :</span>` : ""}<ul class="var-substances">${parts.map(p => `<li>${ligne(p)}</li>`).join("")}</ul>`;
}

function formatTcmText(str) {
  if (str === null || str === undefined) return "";
  // Une ligne commençant par "- " (saisie via la barre d'outils) devient une puce visuelle "• ",
  // sans casser le paragraphe unique existant (les sauts de ligne restent gérés par CSS white-space: pre-line).
  const raw = escapeHtml(String(str)).replace(/^-\s+/gm, "• ");
  return `<p>${tcmHighlightInline(raw)}</p>`;
}

function formatArrayEntry(str) {
  // Important : on découpe le texte BRUT (non échappé) avant d'appeler escapeHtml.
  // escapeHtml transforme "'" en "&#39;" et "&" en "&amp;" — ces entités contiennent elles-mêmes
  // un ";" qui, si l'échappement avait lieu avant le split, casserait le texte à tort
  // (ex: "d'expérimenter" → faux split au ";" de "d&#39;expérimenter").
  const rawText = String(str);
  const segments = splitTopLevel(rawText, ";");
  if (segments.length < 3) {
    return tcmHighlightInline(escapeHtml(rawText));
  }

  const LABEL_RE = /^(.{1,60}?)\s*[—=:]\s*(.+)$/;
  const parsed = segments.map(seg => {
    const m = seg.match(LABEL_RE);
    return m ? { label: m[1], rest: m[2] } : null;
  });

  if (!parsed.every(p => p)) {
    return `<ul class="tcm-sublist">${segments.map(s => `<li>${tcmHighlightInline(escapeHtml(s))}</li>`).join("")}</ul>`;
  }

  const KV_RE = /^([a-zà-ÿ]+)\s+(.+)$/i;
  const rows = parsed.map(p => {
    const pieces = splitTopLevel(p.rest, ",");
    const pairs = pieces.map(piece => {
      const km = piece.match(KV_RE);
      return km ? { key: km[1], value: km[2] } : null;
    });
    const clean = pairs.every(x => x) && pairs.length >= 2 ? pairs : null;
    return { label: p.label, rest: p.rest, pairs: clean };
  });

  const keySets = rows.map(r => r.pairs ? r.pairs.map(p => p.key.toLowerCase()).join("|") : "");
  const consistent = rows.every(r => r.pairs) && new Set(keySets).size === 1;

  if (consistent) {
    const keys = rows[0].pairs.map(p => p.key);
    const header = `<tr><th>Élément</th>${keys.map(k => `<th>${escapeHtml(k.charAt(0).toUpperCase() + k.slice(1))}</th>`).join("")}</tr>`;
    const body = rows.map(r => `<tr><td>${tcmHighlightInline(escapeHtml(r.label))}</td>${r.pairs.map(p => `<td>${tcmHighlightInline(escapeHtml(p.value))}</td>`).join("")}</tr>`).join("");
    return `<table class="tcm-mini-table"><thead>${header}</thead><tbody>${body}</tbody></table>`;
  }

  const header2 = `<tr><th>Élément</th><th>Détail</th></tr>`;
  const body2 = rows.map(r => `<tr><td>${tcmHighlightInline(escapeHtml(r.label))}</td><td>${tcmHighlightInline(escapeHtml(r.rest))}</td></tr>`).join("");
  return `<table class="tcm-mini-table"><thead>${header2}</thead><tbody>${body2}</tbody></table>`;
}

// Rend une liste de points/structures clés en tableau à deux colonnes (Point | Indications)
// plutôt qu'en liste à puces. Chaque entrée du tableau JSON est une chaîne "Point : indications"
// (le premier ":" sépare le point de son détail) ; à défaut de ":", la ligne entière va en indication.
function formatPointsTable(arr, headerLabel) {
  if (!arr || !arr.length) return "";
  const rows = arr.map(item => {
    const rawText = String(item);
    const idx = rawText.indexOf(":");
    if (idx < 0 || idx > 80) return { point: "", indications: rawText };
    return { point: rawText.slice(0, idx).trim(), indications: rawText.slice(idx + 1).trim() };
  });
  const header = `<tr><th>${escapeHtml(headerLabel || "Point")}</th><th>Indications</th></tr>`;
  const body = rows.map(r => `<tr><td>${tcmHighlightInline(escapeHtml(r.point))}</td><td>${tcmHighlightInline(escapeHtml(r.indications))}</td></tr>`).join("");
  return `<table class="tcm-mini-table tcm-points-table"><thead>${header}</thead><tbody>${body}</tbody></table>`;
}

/* ============================= Ajouter une formule =============================
   Génère le JSON conforme au schéma et l'écrit directement dans
   data/ via la File System Access API (Chrome/Edge), avec repli sur un simple téléchargement
   pour les navigateurs qui ne supportent pas cette API. */
function slugify(s) {
  return (s || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Ajoute un bouton "Modifier cette fiche" en tête d'un conteneur déjà rempli par innerHTML.
 * mode "whole" (défaut) : relPath pointe vers un fichier contenant directement l'objet `obj`.
 * mode "arrayItem" : relPath pointe vers un fichier contenant un tableau ; matchField/matchValue
 * identifient l'élément à remplacer par `obj`.
 */
function addEditControls(container, relPath, obj, opts) {
  opts = opts || {};
  const bar = document.createElement("div");
  bar.className = "edit-bar edit-flottante";           // crayon flottant, toujours accessible quand on fait défiler
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "edit-toggle-btn";
  btn.textContent = "✏️";
  btn.title = "Modifier cette fiche";
  btn.setAttribute("aria-label", "Modifier cette fiche");
  bar.appendChild(btn);
  container.prepend(bar);
  const editorFn = opts.editorFn || openGenericFormEditor;
  // champs que la fiche n'a pas encore (clé absente du fichier) mais qu'on doit pouvoir remplir : opts.champsPossibles = { clé: valeur vide }
  const possibles = opts.champsPossibles || {};
  const ouvrir = champ => {
    if (!champ) return editorFn(container, relPath, obj, opts);
    if (!(champ in obj) && champ in possibles) obj[champ] = possibles[champ];       // le champ rejoint l'objet réel (et pas une copie) : l'enregistrement le met à jour
    return openGenericFormEditor(container, relPath, obj, { ...opts, champ });
  };
  // menu : toute la fiche, ou un seul champ (les autres ne sont pas touchés)
  btn.addEventListener("click", ev => {
    ev.stopPropagation();
    const ancien = bar.querySelector(".edit-champs-menu");
    if (ancien) { ancien.remove(); return; }
    const menu = document.createElement("div");
    menu.className = "edit-champs-menu";
    menu.innerHTML = `<p class="muted">Modifier…</p><button type="button" class="edit-toggle-btn" data-champ="">La fiche entière</button><hr>` +
      [...Object.keys(obj), ...Object.keys(possibles).filter(k => !(k in obj))].filter(k => k !== "id").map(k => `<button type="button" class="edit-champ-item" data-champ="${escapeHtml(k)}">${escapeHtml(prettifyKey(k))}</button>`).join("");
    bar.appendChild(menu);
    menu.querySelectorAll("button").forEach(b => b.addEventListener("click", () => { menu.remove(); ouvrir(b.dataset.champ); }));
    const fermer = e2 => { if (!menu.contains(e2.target)) { menu.remove(); document.removeEventListener("click", fermer); } };
    setTimeout(() => document.addEventListener("click", fermer), 0);
  });
  // petit crayon près du titre des rubriques dont le titre correspond à un champ de la fiche
  const norme = s => dsNorm(s).replace(/\b(de|du|des|la|le|les|d|l|et|a|au)\b/g, "").replace(/[^a-z0-9]+/g, "");
  const cles = {};
  Object.keys(obj).forEach(k => { cles[norme(prettifyKey(k))] = k; });
  container.querySelectorAll("section > h3").forEach(h => {
    const k = cles[norme(h.textContent)];
    if (!k || h.querySelector(".edit-champ")) return;
    const b = document.createElement("button");
    b.type = "button"; b.className = "edit-champ"; b.textContent = "✏️";
    b.title = "Modifier ce champ seul : " + prettifyKey(k); b.setAttribute("aria-label", "Modifier ce champ seul : " + prettifyKey(k));
    b.addEventListener("click", () => ouvrir(k));
    h.appendChild(b);
  });
}

// Enregistre un objet de fiche modifié (JSON entier ou élément d'un tableau, selon opts.arrayItem) —
// utilisé aussi bien par l'éditeur JSON brut que par les éditeurs en formulaire.
async function saveFicheObject(relPath, opts, parsed, obj, status) {
  status.textContent = Store.mode === "github" ? "Enregistrement sur GitHub..." : "Choisis le dossier 'data' de Assistant-Diagnostic si demandé...";
  if (opts.arrayItem) {
    await Store.writeArrayItem(relPath, opts.matchField, opts.matchValue, parsed);
  } else {
    await Store.writeJSON(relPath, parsed);
  }
  Object.assign(obj, parsed);
  status.textContent = "✅ Enregistré dans " + relPath + " (" + (Store.mode === "github" ? "GitHub" : "local") + ") — déjà pris en compte dans la recherche.";
  if (typeof opts.onSaved === "function") {
    try {
      await opts.onSaved(parsed);
    } catch (syncErr) {
      status.textContent += " (⚠ index de recherche non resynchronisé : " + syncErr.message + " — recharge la page pour rattraper.)";
    }
  }
}

// Éditeur de liste réutilisable : une rangée de champs (texte simple ou {clé,libellé}[]) par élément,
// avec bouton "+ Ajouter" et une croix de suppression par rangée. Pas d'état JS séparé : les valeurs
// sont lues directement dans le DOM au moment d'enregistrer (getValues()), donc pas de risque de
// désynchronisation entre ce qui est affiché et ce qui est sauvegardé.
function buildListEditor(items, fields) {
  const wrap = document.createElement("div");
  wrap.className = "list-editor";
  const rowsWrap = document.createElement("div");
  rowsWrap.className = "list-editor-rows";
  wrap.appendChild(rowsWrap);

  function addRow(values) {
    values = values || {};
    const row = document.createElement("div");
    row.className = "list-editor-row";
    // Conserve toute clé de l'objet d'origine qui n'a pas son propre champ dans le formulaire (ex. un
    // champ de métadonnée ajouté plus tard type source_detail) — sans ça, enregistrer depuis le
    // formulaire effacerait silencieusement cette donnée au lieu de simplement ne pas l'exposer.
    if (fields.length > 1 || fields[0].key !== "_value") {
      const fieldKeys = new Set(fields.map(f => f.key));
      const hidden = {};
      Object.keys(values).forEach(k => { if (!fieldKeys.has(k) && values[k] !== undefined) hidden[k] = values[k]; });
      if (Object.keys(hidden).length) row.dataset.hidden = JSON.stringify(hidden);
    }
    fields.forEach(f => {
      const input = document.createElement(f.big ? "textarea" : "input");
      if (!f.big) input.type = "text";
      input.placeholder = f.label;
      input.dataset.key = f.key;
      input.value = values[f.key] || "";
      row.appendChild(input);
    });
    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "list-editor-remove";
    rm.title = "Supprimer cette ligne";
    rm.textContent = "✕";
    rm.addEventListener("click", () => row.remove());
    row.appendChild(rm);
    rowsWrap.appendChild(row);
  }

  (items || []).forEach(item => {
    addRow(fields.length === 1 && fields[0].key === "_value" ? { _value: item } : item);
  });

  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "list-editor-add";
  addBtn.textContent = "+ Ajouter";
  addBtn.addEventListener("click", () => addRow());
  wrap.appendChild(addBtn);

  function getValues() {
    const rows = Array.from(rowsWrap.querySelectorAll(".list-editor-row"));
    const out = [];
    rows.forEach(row => {
      const inputs = Array.from(row.querySelectorAll("input,textarea"));
      const obj = {};
      let anyFilled = false;
      inputs.forEach(inp => {
        const v = inp.value.trim();
        if (v) anyFilled = true;
        obj[inp.dataset.key] = v;
      });
      if (!anyFilled) return;
      if (fields.length === 1 && fields[0].key === "_value") { out.push(obj._value); return; }
      let merged = obj;
      if (row.dataset.hidden) {
        try { merged = Object.assign(JSON.parse(row.dataset.hidden), obj); } catch (e) { /* ignore, garde obj tel quel */ }
      }
      out.push(merged);
    });
    return out;
  }

  return { el: wrap, getValues };
}

// Éditeur en formulaire pour les fiches de points_canaux : plus de JSON brut à taper à la main
// (source d'erreurs fréquentes sur mobile : retour à la ligne littéral qui casse le JSON, guillemets
// mal fermés, etc.) — chaque champ est un input/textarea normal, les listes (indications, actions...)
// ont des rangées ajoutables/supprimables, et l'objet JSON n'est reconstruit qu'au moment d'enregistrer.
function openPointEditor(container, relPath, obj, opts) {
  const original = container.innerHTML;
  const wrap = document.createElement("div");
  wrap.className = "fiche-form-editor";
  wrap.innerHTML = `
    <div class="edit-bar">
      <button type="button" id="edit-save">💾 Enregistrer</button>
      <button type="button" id="edit-cancel">Annuler</button>
      <span id="edit-status" class="muted"></span>
    </div>
    <p class="muted ff-hint">${opts && opts.champ ? "Un seul champ : <strong>" + escapeHtml(prettifyKey(opts.champ)) + "</strong> — le reste de la fiche ne change pas." : "Formulaire — chaque champ s'enregistre séparément, pas besoin d'écrire du JSON."} ${opts && opts.champ ? "" : `<button type="button" id="ff-switch-json" class="ff-link-btn">Passer en mode JSON brut (avancé)</button>`}</p>
  `;
  const fieldsHost = document.createElement("div");
  fieldsHost.className = "ff-fields";
  wrap.appendChild(fieldsHost);

  const textField = (key, label, value) => {
    const div = document.createElement("div");
    div.className = "ff-field";
    const lab = document.createElement("label");
    lab.textContent = label;
    div.appendChild(lab);
    const input = document.createElement("input");
    input.type = "text";
    input.dataset.key = key;
    input.value = value || "";
    div.appendChild(input);
    fieldsHost.appendChild(div);
  };
  const areaField = (key, label, value) => {
    const div = document.createElement("div");
    div.className = "ff-field";
    const lab = document.createElement("label");
    lab.textContent = label;
    div.appendChild(lab);
    const ta = document.createElement("textarea");
    ta.dataset.key = key;
    ta.value = value || "";
    div.appendChild(ta);
    fieldsHost.appendChild(div);
  };
  const listField = (label, editor) => {
    const div = document.createElement("div");
    div.className = "ff-field";
    const lab = document.createElement("label");
    lab.textContent = label;
    div.appendChild(lab);
    div.appendChild(editor.el);
    fieldsHost.appendChild(div);
  };

  textField("pinyin", "Pinyin", obj.pinyin);
  textField("hanzi", "Hanzi", obj.hanzi);
  textField("nom_fr", "Nom (français)", obj.nom_fr);
  textField("canal_indicatif", "Canal indicatif (si applicable)", obj.canal_indicatif);
  areaField("localisation", "Localisation", obj.localisation);
  areaField("methode_localisation", "Méthode de localisation", obj.methode_localisation);
  areaField("methode_travail", "Méthode de travail", obj.methode_travail);
  areaField("categories_point", "Catégories du point", obj.categories_point);

  const indicEditor = buildListEditor(obj.indications || [], [
    { key: "categorie", label: "Catégorie (ex: Cœur)" },
    { key: "indication", label: "Indication", big: true }
  ]);
  listField("Indications (classiques)", indicEditor);

  const psychoEditor = buildListEditor(obj.indications_psycho_emotionnelles || [], [
    { key: "indication", label: "Indication", big: true },
    { key: "source", label: "Source (livre / chapitre / page)" },
    { key: "auteur_lignee", label: "Auteur ou lignée" }
  ]);
  listField("Indications psycho-émotionnelles", psychoEditor);

  const contempEditor = buildListEditor(obj.indications_contemporaines || [], [{ key: "_value", label: "Indication" }]);
  listField("Indications contemporaines", contempEditor);

  const actionsEditor = buildListEditor(obj.actions || [], [{ key: "_value", label: "Action" }]);
  listField("Actions", actionsEditor);

  const assocIsArray = Array.isArray(obj.associations);
  const assocEditor = buildListEditor(assocIsArray ? obj.associations : (obj.associations ? obj.associations.split("\n") : []), [{ key: "_value", label: "Association", big: true }]);
  listField("Associations", assocEditor);

  const corrEditor = buildListEditor(obj.correspondances || [], [{ key: "_value", label: "Correspondance" }]);
  listField("Correspondances", corrEditor);

  const imgEditor = buildListEditor(obj.images || [], [{ key: "_value", label: "nom_fichier.jpg" }]);
  listField("Images (noms de fichiers)", imgEditor);

  areaField("note", "Note", obj.note);

  container.innerHTML = "";
  container.appendChild(wrap);

  document.getElementById("edit-cancel").addEventListener("click", () => { container.innerHTML = original; });
  document.getElementById("ff-switch-json").addEventListener("click", () => openJsonEditor(container, relPath, obj, opts));
  document.getElementById("edit-save").addEventListener("click", async () => {
    const status = document.getElementById("edit-status");
    const val = (key) => { const el = fieldsHost.querySelector(`[data-key="${key}"]`); return el ? el.value.trim() : ""; };
    const parsed = Object.assign({}, obj, {
      pinyin: val("pinyin") || null,
      hanzi: val("hanzi") || null,
      nom_fr: val("nom_fr") || null,
      canal_indicatif: val("canal_indicatif") || null,
      localisation: val("localisation") || null,
      methode_localisation: val("methode_localisation") || null,
      methode_travail: val("methode_travail") || null,
      categories_point: val("categories_point") || null,
      note: val("note") || null,
      indications: indicEditor.getValues(),
      indications_psycho_emotionnelles: psychoEditor.getValues(),
      indications_contemporaines: contempEditor.getValues(),
      actions: actionsEditor.getValues(),
      correspondances: corrEditor.getValues(),
      images: imgEditor.getValues(),
      associations: assocIsArray ? assocEditor.getValues() : assocEditor.getValues().join("\n")
    });
    try {
      await saveFicheObject(relPath, opts, parsed, obj, status);
    } catch (e) {
      status.textContent = "⚠ " + e.message;
    }
  });
}

// Récolte récursivement tous les chemins de clés d'un objet JSON (les tableaux ne comptent pas
// comme un niveau de clé, seuls les noms de champs comptent) — sert à détecter si un formatage a
// accidentellement modifié un NOM DE CHAMP plutôt que le contenu d'une valeur.
function jsonKeyPaths(obj, prefix, out) {
  if (Array.isArray(obj)) {
    obj.forEach(v => jsonKeyPaths(v, prefix, out));
  } else if (obj && typeof obj === "object") {
    Object.keys(obj).forEach(k => {
      out.add(prefix + "/" + k);
      jsonKeyPaths(obj[k], prefix + "/" + k, out);
    });
  }
}

// Après une action de la barre d'outils, vérifie que l'ensemble des noms de champs JSON n'a pas
// changé (ex: sélectionner "critere" et cliquer Gras transformerait la clé "critere" en clé
// "**critere**", qui devient introuvable pour l'app — la fiche perd silencieusement ce contenu).
// Si un nom de champ a changé, annule l'action et prévient l'utilisatrice plutôt que de laisser
// passer une corruption silencieuse.
function guardKeyIntegrity(textarea, beforeValue, statusEl) {
  let before, after;
  try { before = JSON.parse(beforeValue); } catch (e) { return; }
  try { after = JSON.parse(textarea.value); } catch (e) { return; }
  const beforeKeys = new Set(), afterKeys = new Set();
  jsonKeyPaths(before, "", beforeKeys);
  jsonKeyPaths(after, "", afterKeys);
  let changed = beforeKeys.size !== afterKeys.size;
  if (!changed) for (const k of beforeKeys) if (!afterKeys.has(k)) { changed = true; break; }
  if (changed) {
    textarea.value = beforeValue;
    if (statusEl) statusEl.textContent = "⚠ Annulé : ce formatage aurait modifié le nom d'un champ JSON (pas son contenu). Sélectionne uniquement le texte à l'intérieur d'une valeur, après les « : », pas le nom du champ lui-même.";
  } else if (statusEl) {
    statusEl.textContent = "";
  }
}

// Enrobe (ou déroule si déjà présent) la sélection courante du textarea avec un marqueur
// de mise en forme (**gras**, *italique*, __souligné__), utilisé par la barre d'outils.
function wrapTextareaSelection(textarea, marker, statusEl) {
  const start = textarea.selectionStart, end = textarea.selectionEnd;
  const val = textarea.value;
  const selected = val.slice(start, end);
  const already = selected.startsWith(marker) && selected.endsWith(marker) && selected.length >= marker.length * 2;
  const newSelected = already ? selected.slice(marker.length, selected.length - marker.length) : marker + selected + marker;
  textarea.value = val.slice(0, start) + newSelected + val.slice(end);
  guardKeyIntegrity(textarea, val, statusEl);
  textarea.focus();
  textarea.selectionStart = start;
  textarea.selectionEnd = start + newSelected.length;
}

// Préfixe chaque ligne couverte par la sélection avec "- " (puce), ou l'enlève si déjà présente.
function toggleBulletLines(textarea, statusEl) {
  const start = textarea.selectionStart, end = textarea.selectionEnd;
  const val = textarea.value;
  const lineStart = val.lastIndexOf("\n", start - 1) + 1;
  let lineEnd = val.indexOf("\n", end - 1 >= start ? end - 1 : end);
  if (lineEnd === -1) lineEnd = val.length;
  const block = val.slice(lineStart, lineEnd);
  const lines = block.split("\n");
  const allBulleted = lines.every(l => l.startsWith("- ") || l.trim() === "");
  const newLines = lines.map(l => {
    if (l.trim() === "") return l;
    return allBulleted ? l.replace(/^-\s+/, "") : (l.startsWith("- ") ? l : "- " + l);
  });
  const newBlock = newLines.join("\n");
  textarea.value = val.slice(0, lineStart) + newBlock + val.slice(lineEnd);
  guardKeyIntegrity(textarea, val, statusEl);
  textarea.focus();
  textarea.selectionStart = lineStart;
  textarea.selectionEnd = lineStart + newBlock.length;
}

function openJsonEditor(container, relPath, obj, opts) {
  const original = container.innerHTML;
  const editorDiv = document.createElement("div");
  editorDiv.innerHTML = `
    <div class="edit-bar">
      <button type="button" id="edit-save">💾 Enregistrer</button>
      <button type="button" id="edit-cancel">Annuler</button>
      <span id="edit-status" class="muted"></span>
    </div>
    <div class="edit-toolbar">
      <button type="button" id="fmt-bold" title="Gras : **texte sélectionné**"><strong>G</strong></button>
      <button type="button" id="fmt-italic" title="Italique : *texte sélectionné*"><em>I</em></button>
      <button type="button" id="fmt-underline" title="Souligné : __texte sélectionné__"><u>S</u></button>
      <button type="button" id="fmt-list" title="Liste à puces (préfixe chaque ligne par « - »)">• Liste</button>
      <span class="muted edit-toolbar-hint">sélectionne du texte dans une valeur, puis clique</span>
    </div>
    <textarea id="edit-textarea" class="json-editor" spellcheck="false"></textarea>
  `;
  container.innerHTML = "";
  container.appendChild(editorDiv);
  document.getElementById("edit-textarea").value = JSON.stringify(obj, null, 2);
  document.getElementById("edit-cancel").addEventListener("click", () => { container.innerHTML = original; });
  document.getElementById("fmt-bold").addEventListener("click", () => wrapTextareaSelection(document.getElementById("edit-textarea"), "**", document.getElementById("edit-status")));
  document.getElementById("fmt-italic").addEventListener("click", () => wrapTextareaSelection(document.getElementById("edit-textarea"), "*", document.getElementById("edit-status")));
  document.getElementById("fmt-underline").addEventListener("click", () => wrapTextareaSelection(document.getElementById("edit-textarea"), "__", document.getElementById("edit-status")));
  document.getElementById("fmt-list").addEventListener("click", () => toggleBulletLines(document.getElementById("edit-textarea"), document.getElementById("edit-status")));
  document.getElementById("edit-save").addEventListener("click", async () => {
    const status = document.getElementById("edit-status");
    let parsed;
    try { parsed = JSON.parse(document.getElementById("edit-textarea").value); }
    catch (e) { status.textContent = "⚠ JSON invalide : " + e.message; return; }
    try {
      await saveFicheObject(relPath, opts, parsed, obj, status);
    } catch (e) {
      status.textContent = "⚠ " + e.message;
    }
  });
}

// Transforme une clé JSON (snake_case) en libellé lisible : "chapitre_ou_page" -> "Chapitre ou page".
function prettifyKey(k) {
  const s = k.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function isArrayOfPrimitives(arr) {
  return Array.isArray(arr) && arr.every(x => x === null || typeof x === "string" || typeof x === "number");
}
function isArrayOfPlainObjects(arr) {
  return Array.isArray(arr) && arr.length > 0 && arr.every(x => x && typeof x === "object" && !Array.isArray(x));
}
function unionKeysOfArray(arr) {
  const seen = new Set(), keys = [];
  arr.forEach(item => Object.keys(item).forEach(k => { if (!seen.has(k)) { seen.add(k); keys.push(k); } }));
  return keys;
}

// Éditeur en formulaire GÉNÉRIQUE : couvre n'importe quelle fiche JSON de l'outil en parcourant
// dynamiquement ses clés (au lieu d'un formulaire écrit à la main par type de fiche). Chaque clé de
// premier niveau devient un champ, selon la forme de sa valeur (texte, liste simple, liste d'objets,
// sous-objet). Comme il parcourt TOUTES les clés existantes sans en présélectionner, il ne peut pas
// silencieusement perdre un champ à l'enregistrement (contrairement à un formulaire à liste de champs
// fixe) — voir le bug qui a fait sauter source_detail sur un point avant ce correctif.
function openGenericFormEditor(container, relPath, obj, opts) {
  const original = container.innerHTML;
  const wrap = document.createElement("div");
  wrap.className = "fiche-form-editor";
  wrap.innerHTML = `
    <div class="edit-bar">
      <button type="button" id="edit-save">💾 Enregistrer</button>
      <button type="button" id="edit-cancel">Annuler</button>
      <span id="edit-status" class="muted"></span>
    </div>
    <p class="muted ff-hint">${opts && opts.champ ? "Un seul champ : <strong>" + escapeHtml(prettifyKey(opts.champ)) + "</strong> — le reste de la fiche ne change pas." : "Formulaire — chaque champ s'enregistre séparément, pas besoin d'écrire du JSON."} ${opts && opts.champ ? "" : `<button type="button" id="ff-switch-json" class="ff-link-btn">Passer en mode JSON brut (avancé)</button>`}</p>
  `;
  const fieldsHost = document.createElement("div");
  fieldsHost.className = "ff-fields";
  wrap.appendChild(fieldsHost);

  const addField = (label, contentEl) => {
    const div = document.createElement("div");
    div.className = "ff-field";
    const lab = document.createElement("label");
    lab.textContent = label;
    div.appendChild(lab);
    div.appendChild(contentEl);
    fieldsHost.appendChild(div);
    return div;
  };

  const handlers = {}; // key -> () => nouvelle valeur

  Object.keys(obj).forEach(key => {
    if (opts && opts.champ && key !== opts.champ) return;          // édition d'un seul champ
    const val = obj[key];
    const label = prettifyKey(key);

    // Liste de textes simples (ou tableau vide : on suppose le cas le plus courant, une liste de textes)
    if (Array.isArray(val) && (val.length === 0 || isArrayOfPrimitives(val))) {
      const editor = buildListEditor(val, [{ key: "_value", label: label, big: val.some(v => (v || "").length > 60) }]);
      addField(label, editor.el);
      handlers[key] = () => editor.getValues();
      return;
    }
    // Liste d'objets (ex: composition, points...) : un champ par clé rencontrée dans N'IMPORTE LEQUEL
    // des éléments (pas seulement le premier), pour ne rien perdre de la structure. Seulement si tous
    // les champs sont "plats" (texte/nombre) : buildListEditor ne sait pas rendre un sous-tableau/
    // sous-objet À L'INTÉRIEUR d'une rangée (ex. "types" d'une page transversale, où chaque type
    // contient lui-même des tableaux points/pharmacopée) — dans ce cas, repli JSON pour tout le champ
    // plutôt que de risquer de corrompre la structure en la forçant dans de simples champs texte.
    if (isArrayOfPlainObjects(val)) {
      const allShallow = val.every(item => Object.values(item).every(v => v === null || typeof v !== "object"));
      if (allShallow) {
        const subKeys = unionKeysOfArray(val);
        const fields = subKeys.map(k => ({
          key: k, label: prettifyKey(k),
          big: val.some(item => typeof item[k] === "string" && item[k].length > 60)
        }));
        const editor = buildListEditor(val, fields);
        addField(label, editor.el);
        handlers[key] = () => editor.getValues();
        return;
      }
      const ta = document.createElement("textarea");
      ta.value = JSON.stringify(val, null, 2);
      ta.rows = 14;
      addField(label + " (structure imbriquée — JSON)", ta);
      handlers[key] = () => { try { return JSON.parse(ta.value); } catch (e) { return val; } };
      return;
    }
    // Sous-objet simple (ex: source: {livre, chapitre_ou_page}) : un champ texte par sous-clé.
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const subDiv = document.createElement("div");
      subDiv.className = "ff-subobject";
      const subHandlers = {};
      Object.keys(val).forEach(subKey => {
        const subVal = val[subKey];
        const subFieldWrap = document.createElement("div");
        subFieldWrap.className = "ff-subfield";
        const subLab = document.createElement("label");
        subLab.textContent = prettifyKey(subKey);
        subFieldWrap.appendChild(subLab);
        if (subVal !== null && typeof subVal === "object") {
          // Structure trop profonde pour un rendu générique simple : repli JSON scopé à ce seul champ.
          const ta = document.createElement("textarea");
          ta.value = JSON.stringify(subVal, null, 2);
          subFieldWrap.appendChild(ta);
          subHandlers[subKey] = () => { try { return JSON.parse(ta.value); } catch (e) { return subVal; } };
        } else {
          const isLong = typeof subVal === "string" && (subVal.length > 60 || subVal.includes("\n"));
          const input = document.createElement(isLong ? "textarea" : "input");
          if (!isLong) input.type = "text";
          input.value = subVal === null || subVal === undefined ? "" : subVal;
          subFieldWrap.appendChild(input);
          subHandlers[subKey] = () => { const v = input.value.trim(); return v === "" ? null : v; };
        }
        subDiv.appendChild(subFieldWrap);
      });
      addField(label, subDiv);
      handlers[key] = () => { const o = {}; Object.keys(subHandlers).forEach(sk => o[sk] = subHandlers[sk]()); return o; };
      return;
    }
    // Valeur simple : texte, nombre, booléen ou null.
    const isLong = typeof val === "string" && (val.length > 80 || val.includes("\n"));
    const input = document.createElement(isLong ? "textarea" : "input");
    if (!isLong) input.type = "text";
    input.value = val === null || val === undefined ? "" : val;
    addField(label, input);
    handlers[key] = () => { const v = input.value.trim(); return v === "" ? null : v; };
  });

  container.innerHTML = "";
  container.appendChild(wrap);

  document.getElementById("edit-cancel").addEventListener("click", () => { container.innerHTML = original; });
  const versJson = document.getElementById("ff-switch-json");
  if (versJson) versJson.addEventListener("click", () => openJsonEditor(container, relPath, obj, opts));
  document.getElementById("edit-save").addEventListener("click", async () => {
    const status = document.getElementById("edit-status");
    const parsed = opts && opts.champ ? { ...obj } : {};          // un seul champ : on repart de la fiche entière
    Object.keys(handlers).forEach(k => { parsed[k] = handlers[k](); });
    try {
      await saveFicheObject(relPath, opts, parsed, obj, status);
    } catch (e) {
      status.textContent = "⚠ " + e.message;
    }
  });
}

const Ajout = {
  compositionEditor: null,

  initCompositionEditor(items) {
    const host = document.getElementById("aj-composition-editor");
    if (!host) return;
    host.innerHTML = "";
    this.compositionEditor = buildListEditor(items || [{}], [
      { key: "substance_pinyin", label: "Substance (pinyin)" },
      { key: "hanzi", label: "Hanzi" },
      { key: "dose", label: "Dose" },
      { key: "role_hierarchique", label: "Rôle (jun/chen/zuo/shi)" }
    ]);
    host.appendChild(this.compositionEditor.el);
  },

  populateCategories() {
    const sel = document.getElementById("aj-categorie-existante");
    if (!sel) return;
    const seen = new Map();
    (Formules.index || []).forEach(f => seen.set(f.categorie_id, f.categorie_nom));
    seen.forEach((nom, id) => {
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = nom;
      sel.appendChild(opt);
    });
    sel.addEventListener("change", () => {
      if (!sel.value) return;
      document.getElementById("aj-categorie-id").value = sel.value;
      document.getElementById("aj-categorie-nom").value = seen.get(sel.value) || "";
    });
  },

  buildObject() {
    const v = (elId) => { const el = document.getElementById(elId); const val = el ? el.value.trim() : ""; return val || null; };
    const pinyin = v("aj-pinyin") || "";
    const aVerifierRaw = v("aj-a-verifier");
    return {
      id: slugify(pinyin),
      pinyin,
      hanzi: v("aj-hanzi"),
      nom_fr: v("aj-nom-fr"),
      categorie_id: (document.getElementById("aj-categorie-id").value || "").trim(),
      categorie_nom: (document.getElementById("aj-categorie-nom").value || "").trim(),
      sous_type: v("aj-sous-type"),
      composition: this.compositionEditor ? this.compositionEditor.getValues() : [],
      mode_de_preparation_posologie: v("aj-preparation"),
      actions_therapeutiques: v("aj-actions"),
      indications_syndrome: v("aj-indications"),
      tableau_clinique: v("aj-tableau"),
      contre_indications_precautions: v("aj-contre"),
      modifications_courantes: v("aj-modifications"),
      comparaison_formules_proches: v("aj-comparaison"),
      source: { fichier: v("aj-source") },
      a_verifier: aVerifierRaw ? aVerifierRaw.split("\n").map(s => s.trim()).filter(Boolean) : []
    };
  },

  validate(obj) {
    if (!obj.pinyin) return "Le champ Pinyin est obligatoire.";
    if (!obj.categorie_id) return "L'ID de catégorie est obligatoire.";
    if (!obj.categorie_nom) return "Le nom de catégorie est obligatoire.";
    return null;
  },

  async saveToFS(obj) {
    if (Store.mode === "local" && !window.showDirectoryPicker) {
      throw new Error("Ton navigateur ne supporte pas cette fonction (utilise Chrome ou Edge) — essaie le téléchargement à la place.");
    }
    const relFile = "formules/" + obj.categorie_id + "/" + obj.id + ".json";
    await Store.writeJSON(relFile, obj);

    let indexArr = [];
    try { indexArr = await Store.readJSON("formules/index.json"); } catch (e) { /* pas encore d'index.json existant */ }
    const entry = {
      id: obj.id, pinyin: obj.pinyin, nom_fr: obj.nom_fr,
      categorie_id: obj.categorie_id, categorie_nom: obj.categorie_nom,
      indications_syndrome: obj.indications_syndrome,
      chemin: obj.categorie_id + "/" + obj.id + ".json"
    };
    const i = indexArr.findIndex(e => e.id === obj.id);
    if (i >= 0) indexArr[i] = entry; else indexArr.push(entry);
    await Store.writeJSON("formules/index.json", indexArr);
    return entry;
  },

  download(obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = obj.id + ".json";
    a.click();
    URL.revokeObjectURL(a.href);
  }
};

document.getElementById("aj-save-fs").addEventListener("click", async () => {
  const status = document.getElementById("aj-status");
  const obj = Ajout.buildObject();
  const err = Ajout.validate(obj);
  if (err) { status.textContent = "⚠ " + err; return; }
  try {
    status.textContent = Store.mode === "github" ? "Enregistrement sur GitHub..." : "Choisis le dossier 'data' de Assistant-Diagnostic dans la fenêtre qui s'ouvre...";
    const entry = await Ajout.saveToFS(obj);
    const i = Formules.index.findIndex(e => e.id === entry.id);
    if (i >= 0) Formules.index[i] = entry; else Formules.index.push(entry);
    Formules.renderCategories();
    Formules.applyFilters();
    status.textContent = `✅ Enregistré (${Store.mode === "github" ? "GitHub" : "local"}) : formules/${obj.categorie_id}/${obj.id}.json — déjà recherchable, y compris dans la recherche globale.`;
  } catch (e) {
    status.textContent = "⚠ " + e.message;
  }
});

document.getElementById("aj-download").addEventListener("click", () => {
  const obj = Ajout.buildObject();
  const err = Ajout.validate(obj);
  const status = document.getElementById("aj-status");
  if (err) { status.textContent = "⚠ " + err; return; }
  Ajout.download(obj);
  status.textContent = `Téléchargé : ${obj.id}.json — à déposer dans data/formules/${obj.categorie_id}/, puis ajoute une ligne dans data/formules/index.json (voir README).`;
});

document.getElementById("aj-reset").addEventListener("click", () => {
  document.getElementById("ajout-form").reset();
  Ajout.initCompositionEditor();
  document.getElementById("aj-status").textContent = "";
});
Ajout.initCompositionEditor();

/* ============================= Recherche globale ============================= */
const GlobalSearch = {
  input: null,
  results: null,

  init() {
    this.input = document.getElementById("global-search");
    this.results = document.getElementById("global-search-results");
    this.input.addEventListener("input", () => this.runSearch());
    this.input.addEventListener("focus", () => { this.preparer(); if (this.input.value.trim()) this.runSearch(); });
    setTimeout(() => this.preparer(), 5000);                 // circuits, points Tung et texte des syndromes : prêts avant la première recherche
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".global-search-wrap")) this.close();
    });
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { this.close(); this.input.blur(); }
    });
  },

  close() {
    this.results.classList.remove("open");
  },

  gotoTab(tab) {
    const btn = document.querySelector(`.tab-btn[data-tab="${tab}"]`);
    if (btn) btn.click();
  },

  // termes de la recherche : chaque mot séparément (tous doivent être présents), ou une expression exacte entre guillemets
  // (« foie gras » ne trouve que « foie gras », pas « foie » ici et « gras » là) ; le bouton « Expression exacte » fait de toute la saisie une expression
  // quatre façons de chercher (au choix, mémorisées) : tous les mots n'importe où / mots proches (même passage) / expression exacte / un des mots
  MODES: [["tous", "Tous les mots", "Tous les mots doivent être dans la fiche, où que ce soit."],
    ["proches", "Mots proches", "Tous les mots, mais rapprochés : dans un même passage (quelques mots d'écart au plus)."],
    ["exact", "« » Expression exacte", "La suite de mots telle quelle (ex. « foie gras » sans « foie » seul ni « gras » seul). Tu peux aussi mettre une expression entre guillemets dans n'importe quel mode."],
    ["un", "Un des mots", "Au moins un des mots ; les fiches qui en contiennent le plus sont en tête."]],
  mode: (() => { try { const m = localStorage.getItem("gsr_mode"); if (m) return m; return localStorage.getItem("gsr_exact") === "1" ? "exact" : "tous"; } catch (e) { return "tous"; } })(),
  // les mots sont-ils rapprochés ? chacun doit avoir une occurrence à moins de `fen` caractères d'une occurrence du mot le plus rare
  proche(h, mots, fen = 80) {
    if (mots.length < 2) return true;
    const pos = mots.map(m => { const l = []; let i = 0, j; while ((j = h.indexOf(m, i)) >= 0 && l.length < 400) { l.push(j); i = j + 1; } return l; });
    if (pos.some(l => !l.length)) return false;
    let bi = 0; pos.forEach((l, k) => { if (l.length < pos[bi].length) bi = k; });
    return pos[bi].some(p => pos.every((l, k) => k === bi || l.some(q => Math.abs(q - p) <= fen)));
  },
  termes(query) {
    const brut = String(query || "");
    if (this.mode === "exact") { const t = normalizeSearch(brut.replace(/["«»“”]/g, " ")); return t ? [t] : []; }
    const res = [];
    let reste = brut.replace(/["«“]([^"»”]+)["»”]/g, (_, p) => { const t = normalizeSearch(p); if (t) res.push(t); return " "; });
    const ouv = reste.match(/["«“]([^"»”]*)$/);                              // guillemet pas encore refermé : la fin est déjà une expression
    if (ouv) { const t = normalizeSearch(ouv[1]); if (t) res.push(t); reste = reste.slice(0, ouv.index); }
    normalizeSearch(reste).split(" ").filter(Boolean).forEach(w => res.push(w));
    return res;
  },
  barreExact() {
    return `<span class="gsr-modes" role="group" aria-label="Façon de chercher">${this.MODES.map(([k, lib, aide]) => `<button type="button" class="cat-chip gsr-mode${k === this.mode ? " active" : ""}" data-mode="${k}" aria-pressed="${k === this.mode}" title="${escapeHtml(aide)}">${escapeHtml(lib)}</button>`).join("")}</span>`;
  },
  collect(query) {
    const mots = this.termes(query);
    if (!mots.length) return [];
    const un = this.mode === "un", proches = this.mode === "proches";
    const ok = hay => { const h = normalizeSearch(hay); return un ? mots.some(m => h.includes(m)) : mots.every(m => h.includes(m)) && (!proches || this.proche(h, mots)); };
    const out = [];

    (Formules.index || []).forEach(f => {
      const hay = [f.pinyin, f.nom_fr, f.indications_syndrome, f.categorie_nom].filter(Boolean).join(" ");
      if (ok(hay)) out.push({
        group: "Formules", title: f.pinyin || f.id, sub: f.indications_syndrome || f.categorie_nom || "", champs: () => [f.indications_syndrome, f.nom_fr, f.categorie_nom],
        go: () => { this.gotoTab("formules"); Formules.showDetail(f); },
        onglet: o => Onglets.ouvrirFormule(f.id, o),
        comparer: () => Comparateur.ajouterFormule(f.id),
        reseau: () => Reseau.ajouterFormule(f.id)
      });
    });

    (Psy.entries || []).forEach(e => {
      const hay = [e.nom, e.categorie_source, e.resume_court, e._searchText].filter(Boolean).join(" ");
      if (ok(hay)) out.push({
        group: "Principes Taoïstes", champs: () => [e.resume_court, e._searchText], title: e.nom, sub: e.kind === "niveau" ? "Farrell — Niveau de latence" : e.kind === "vaisseau" ? "Farrell — Vaisseau / confluence" : e.kind === "yuen" ? "Jeffrey Yuen — " + (e.categorie_source || "") : "Sterman — " + (e.categorie_source || ""),
        go: () => { this.gotoTab("psy"); Psy.showDetail(e); }
      });
    });

    (Syndromes.entries || []).forEach(e => {
      const hay = [e.nom, e.sousLabel, e._searchText].filter(Boolean).join(" ");
      if (ok(hay)) out.push({
        group: "Syndromes", champs: () => [e._searchText, e.sousLabel], title: e.nom, sub: (Syndromes.domaineLabels[e.domaine] || "") + (e.sousLabel ? " · " + e.sousLabel : ""),
        go: () => { this.gotoTab("syndromes"); Syndromes.showDetail(e); },
        onglet: o => Onglets.ouvrirSyndrome(e, o),
        comparer: () => Comparateur.ajouterSyndrome(e),
        reseau: () => Reseau.ajouterDiagnostic(e)
      });
    });

    (CasPratique.cas || []).forEach(c => {
      const hay = [c.titre_original, c.resume_court, c._searchText].filter(Boolean).join(" ");
      if (ok(hay)) out.push({
        group: "Exemples de cas cliniques", champs: () => [c.resume_court, c._searchText], title: c.titre_original || c.id, sub: CasPratique.sources[c.source_id] || "",
        go: () => { this.gotoTab("cas-pratique"); CasPratique.showDetail(c); }
      });
    });

    (Points.entries || []).forEach(e => {
      const hay = [e.id, e.data.pinyin, e.data.nom_fr, e._searchText].filter(Boolean).join(" ");
      if (ok(hay)) out.push({
        group: "Points", champs: () => [e._searchText, e.data.nom_fr], title: e.id + (e.data.pinyin ? " — " + e.data.pinyin : ""), sub: e.canalNom,
        onglet: o => Onglets.ouvrirPoint(e.id, o),
        reseau: () => Reseau.ajouter({ point: e.id, source: "recherche" }),
        go: () => {
          this.gotoTab("points");
          const fichesBtn = document.getElementById("pts-view-fiches");
          if (fichesBtn) fichesBtn.click();
          Points.showDetail(e);
        }
      });
    });

    ((window.TdahData && window.TdahData.types) || []).forEach(t => {
      const hay = [t.nom, t.mecanisme, t.approche, ...(t.signes_cles || [])].filter(Boolean).join(" ");
      if (ok(hay)) out.push({
        group: "TDAH", champs: () => [t.mecanisme, t.approche, ...(t.signes_cles || [])], title: t.nom, sub: t.approche || "",
        go: () => {
          this.gotoTab("tableaux-psy");
          document.querySelector('#tableaux-psy-switch .cat-chip[data-subtab="tdah"]').click();
          setTimeout(() => {
            const el = document.getElementById("psy-tdah-" + (t.id || slugify(t.nom)));
            if (el) { el.open = true; el.scrollIntoView({ behavior: "auto", block: "start" }); }
          }, 50);
        }
      });
    });

    { const hay = "protocole nada auriculotherapie oreille auriculaire point autonome sympathique shen men shén mén rein kidney foie liver poumon lung espt ptsd stress post traumatique sous cortex subcortex thalamus tabac arret fumer cigarette nicotine addiction addictions omega chiapi";
      if (ok(hay)) out.push({
        group: "Points", champs: () => [hay], title: "Oreille : protocoles NADA, ESPT et arrêt du tabac", sub: "Auriculothérapie · NADA (5 points) ; état de stress post-traumatique ; arrêt du tabac et planche de tous les points des addictions",
        go: () => { this.gotoTab("points"); document.getElementById("pts-view-nada").click(); }
      }); }

    const PSY_THEME_LABELS = { depression: "Dépression", anxiete: "Anxiété", insomnie: "Insomnie" };
    ((window.DepressionAnxieteInsomnieData && window.DepressionAnxieteInsomnieData.types) || []).forEach(t => {
      const hay = [t.nom, t.mecanisme, t.approche, ...(t.signes_cles || [])].filter(Boolean).join(" ");
      if (!ok(hay)) return;
      (t.themes || []).forEach(theme => {
        out.push({
          group: PSY_THEME_LABELS[theme] || theme, title: t.nom, sub: t.approche || "",
          go: () => {
            this.gotoTab("tableaux-psy");
            document.querySelector('#tableaux-psy-switch .cat-chip[data-subtab="' + theme + '"]').click();
            setTimeout(() => {
              const el = document.getElementById("psy-" + theme + "-" + (t.id || slugify(t.nom)));
              if (el) { el.open = true; el.scrollIntoView({ behavior: "auto", block: "start" }); }
            }, 50);
          }
        });
      });
    });

    ((Croisement.data && Croisement.data.points) || []).forEach(p => {
      const hay = [p.point, p.canal_principal, ...(p.canaux_recoupes || []).map(c => c.canal + " " + c.nom),
        ...(p.vaisseaux_extraordinaires_recoupes || []).map(v => v.vaisseau)].filter(Boolean).join(" ");
      if (ok(hay)) out.push({
        group: "Croisements de canaux", title: p.point,
        sub: [...(p.canaux_recoupes || []).map(c => c.canal), ...(p.vaisseaux_extraordinaires_recoupes || []).map(v => v.vaisseau)].join(", "),
        go: () => {
          this.gotoTab("points");
          const croiseBtn = document.getElementById("pts-view-croisements");
          if (croiseBtn) croiseBtn.click();
          setTimeout(() => { document.getElementById("croise-search").value = p.point; document.getElementById("croise-search").dispatchEvent(new Event("input")); }, 50);
        }
      });
    });

    ((CanauxDistincts.data && CanauxDistincts.data.confluences) || []).forEach(conf => conf.canaux.forEach(can => {
      const hay = [can.nom, can.code, ...Object.values(can.champs).filter(Boolean).map(x => x.texte),
        ...Object.values(conf.champs || {}).filter(Boolean).map(x => x.texte)].join(" ");
      if (ok(hay)) out.push({
        group: "Canaux distincts", title: `${can.nom} (${can.code}) — ${conf.rang}${conf.rang === 1 ? "ʳᵉ" : "ᵉ"} confluence`, sub: "Tableaux pathologiques · " + conf.paire,
        go: () => {
          this.gotoTab("points");
          document.getElementById("pts-view-distincts").click();
          setTimeout(() => CanauxDistincts.focusRow(can.code), 50);
        }
      });
    }));

    [[typeof ObstructionsBi !== "undefined" && ObstructionsBi, "bi-obstructions", "Obstructions bì"], [typeof PathologiesResp !== "undefined" && PathologiesResp, "resp-pathologies", "Pathologies respiratoires"], [typeof Dietetique !== "undefined" && Dietetique, "dietetique", "Diététique"]].forEach(([mod, onglet, label]) => {
      if (!mod || !mod.data) return;
      mod.data.fiches.forEach(f => {
        if (f._rech === undefined) f._rech = mod.texteRecherche(f);
        if (ok(f._rech)) out.push({
          group: label, champs: () => [f._rech], title: f.nom, sub: [f.groupe, f.pinyin].filter(Boolean).join(" · "),
          go: () => { Fenetre.allerModule(onglet); mod.show(f.id); }
        });
      });
    });
    if (typeof Circuits !== "undefined" && (Circuits.liste || []).length) Circuits.liste.forEach(c => {
      if (ok(Circuits.texteRecherche(c))) out.push({
        group: "Circuits", champs: () => [...(c.mots_cles || []), ...(c.indications || []), ...(c.actions || []), ...(c.alias || []), ...(c.associations || []).map(x => x.tableau)], title: Circuits.nomCourt(c), sub: c.grille.join(" · ") + ((c.mots_cles || []).length ? " — " + c.mots_cles.slice(0, 2).join(" · ") : ""),
        go: () => Onglets.ouvrirCircuit(c.id),
        comparer: () => Comparateur.ajouterCircuit(c.id),
        reseau: () => Reseau.choisirCircuit(c.id)
      });
    });
    if (typeof Tung !== "undefined" && (Tung.liste || []).length) Tung.liste.forEach(f => {
      if (f._rech === undefined) f._rech = Tung.texteRecherche(f);
      if (ok(f._rech)) out.push({
        group: "Points Tung", champs: () => f.blocs.flatMap(b => b.champs.map(x => [x.k, ...(Array.isArray(x.v) ? x.v : [x.v])].join(" "))), title: f.nom + ((f.numeros || []).length ? " " + f.numeros.join("/") : ""), sub: [((f.canaux || {}).codes || []).join("+"), sansHanzi(Tung.action(f) || "")].filter(Boolean).join(" — "),
        go: () => Onglets.ouvrirTung(f.id),
        reseau: () => Reseau.ajouterTung(f)
      });
    });
    // dans chaque groupe : d'abord les résultats dont le titre contient les mots cherchés
    const sc = it => { const t = normalizeSearch(it.title); return mots.every(m => t.includes(m)) ? 0 : mots.some(m => t.includes(m)) ? 1 : 2; };
    out.forEach((it, i) => { it._s = sc(it); it._i = i; it.type = this.TYPE_GROUPE[it.group] || "autres"; it._n = 0; });
    if (un) out.forEach(it => { const t = normalizeSearch([it.title, it.sub, ...(it.champs ? it.champs() : [])].join(" ")); it._n = mots.filter(m => t.includes(m)).length; });       // « un des mots » : ceux qui en ont le plus d'abord
    return out.sort((x, y) => y._n - x._n || x._s - y._s || x._i - y._i);
  },

  // un seul champ pour tout : filtres par type, et sur chaque résultat ⧉ (onglet de travail) et ＋ (réseau de la patiente)
  TYPES: [["tout", "Tout"], ["syndromes", "Syndromes"], ["formules", "Formules"], ["circuits", "Circuits"], ["points", "Points"], ["tung", "Points Tung"], ["autres", "Théorie et cas"]],
  TYPE_GROUPE: { "Formules": "formules", "Syndromes": "syndromes", "Circuits": "circuits", "Points": "points", "Croisements de canaux": "points", "Canaux distincts": "points", "Points Tung": "tung" },
  filtre: "tout",
  preparer() {
    if (this._pret) return;
    this._pret = true;
    const relance = () => { if (this.input.value.trim() && this.results.classList.contains("open")) this.runSearch(); };
    [typeof Circuits !== "undefined" && Circuits.ensureLoaded && Circuits.ensureLoaded(), typeof Tung !== "undefined" && Tung.ensureLoaded && Tung.ensureLoaded(),
      Syndromes.ensureDeepIndexed(), Psy.ensureDeepIndexed(), CasPratique.ensureDeepIndexed()].filter(Boolean).forEach(p => Promise.resolve(p).then(relance).catch(() => {}));
  },

  runSearch() {
    this.render(this.collect(this.input.value));
  },

  indexation() { return [Syndromes, Psy, CasPratique].some(m => m._deepIndexing); },

  render(items) {
    const q = this.input.value.trim(), mots = this.termes(q);
    if (!mots.length) { this.results.innerHTML = ""; this.results.classList.remove("open"); return; }
    const brancherExact = () => this.results.querySelectorAll("[data-mode]").forEach(b => b.addEventListener("click", ev => { ev.stopPropagation(); this.mode = b.dataset.mode; try { localStorage.setItem("gsr_mode", this.mode); } catch (e) { /* stockage indisponible */ } this.runSearch(); }));
    if (!items.length) { this.results.innerHTML = `<div class="gsr-filtres">${this.barreExact()}</div>${this.indexation() ? `<p class="gsr-note">Lecture du texte des fiches en cours : d'autres résultats peuvent encore s'ajouter.</p>` : ""}<p class="gsr-empty">Aucun résultat pour « ${escapeHtml(mots.join(" + "))} » (${escapeHtml((this.MODES.find(m => m[0] === this.mode) || [])[1] || "")}).${this.mode === "un" ? "" : " Essaie un mode plus large ci-dessus."}</p>`; this.results.classList.add("open"); brancherExact(); return; }
    const nb = {}; items.forEach(it => { nb[it.type] = (nb[it.type] || 0) + 1; });
    if (this.filtre !== "tout" && !nb[this.filtre]) this.filtre = "tout";
    const note = this.indexation() ? `<p class="gsr-note">Lecture du texte des fiches en cours : d'autres résultats (syndromes surtout) peuvent encore s'ajouter.</p>` : "";
    const tout = this.filtre === "tout", PAS = 40;
    const chips = `<div class="gsr-filtres">` + this.TYPES.filter(([k]) => k === "tout" || nb[k]).map(([k, lib]) =>
      `<button type="button" class="cat-chip${k === this.filtre ? " active" : ""}" data-f="${k}">${lib} <span class="gsr-nb">${k === "tout" ? items.length : nb[k]}</span></button>`).join("") + this.barreExact() + `</div>`;
    const groups = new Map();
    items.filter(it => tout || it.type === this.filtre).forEach(it => { if (!groups.has(it.group)) groups.set(it.group, []); groups.get(it.group).push(it); });
    const ordre = ["Syndromes", "Formules", "Circuits", "Points", "Points Tung"];
    const cles = [...groups.keys()].sort((x, y) => (ordre.indexOf(x) < 0 ? 99 : ordre.indexOf(x)) - (ordre.indexOf(y) < 0 ? 99 : ordre.indexOf(y)));
    const flat = [];
    // une colonne par catégorie de résultat, qui défile ; tous les résultats y sont listés (par paquets de 40, la suite se charge en descendant)
    const liHtml = it => {
      const i = flat.push(it) - 1;
      const ctx = it.champs ? dsExtrait(it.champs(), mots, 60, 130, it.title) : "";
      return `<li data-i="${i}"><span class="gsr-txt"><span class="gsr-title">${dsMarqueMots(it.title, mots)}</span>${it.sub ? `<span class="gsr-sub">${dsMarqueMots(it.sub, mots)}</span>` : ""}${ctx ? `<span class="gsr-ctx">${dsMarqueMots(ctx, mots)}</span>` : ""}</span>` +
        `<span class="gsr-actions">${it.comparer ? `<button type="button" data-act="comparer" title="Mettre sur le plateau de comparaison" aria-label="Mettre sur le plateau de comparaison">⇄</button>` : ""}${it.onglet ? `<button type="button" data-act="onglet" title="Ouvrir dans un onglet de travail" aria-label="Ouvrir dans un onglet de travail">⧉</button>` : ""}${it.reseau ? `<button type="button" data-act="reseau" title="Ajouter à la consultation en cours" aria-label="Ajouter à la consultation en cours">＋</button>` : ""}</span></li>`;
    };
    let html = chips + note + `<div class="gsr-grille${tout ? "" : " seul"}">`;
    cles.forEach((group, gi) => {
      const list = groups.get(group);
      html += `<div class="gsr-groupe"><div class="gsr-group-label">${escapeHtml(group)} (${list.length})</div><ul data-g="${gi}">`;
      list.slice(0, PAS).forEach(it => { html += liHtml(it); });
      html += `</ul></div>`;
    });
    html += `</div>`;
    this.results.innerHTML = html;
    this.results.classList.add("open");
    brancherExact();
    this.results.querySelectorAll("[data-f]").forEach(x => x.addEventListener("click", ev => { ev.stopPropagation(); this.filtre = x.dataset.f; this.results.scrollTop = 0; this.runSearch(); }));
    const brancherLi = li => li.addEventListener("click", ev => {
      const it = flat[+li.dataset.i], act = ev.target.closest("[data-act]");
      if (act && act.dataset.act === "comparer") { ev.stopPropagation(); it.comparer(); return; }
      if (act && act.dataset.act === "reseau") { ev.stopPropagation(); it.reseau(); return; }      // la liste reste ouverte : on peut en ajouter plusieurs
      if (act && act.dataset.act === "onglet") {                    // idem : l'onglet s'ouvre dans la barre du bas, la recherche reste affichée
        ev.stopPropagation(); it.onglet({ differe: true });
        const t = act.textContent; act.textContent = "✓"; act.disabled = true;
        setTimeout(() => { act.textContent = t; act.disabled = false; }, 1200);
        return;
      }
      it.go();
      this.close();
      this.input.value = "";
      setTimeout(() => dsSurlignerOuvert(mots), 450);
    });
    this.results.querySelectorAll("li[data-i]").forEach(brancherLi);
    const grille = this.results.querySelector(".gsr-grille"), pile = window.matchMedia("(max-width: 700px)");       // petit écran : catégories empilées, c'est la grille qui défile
    const suites = [];
    this.results.querySelectorAll("ul[data-g]").forEach(ul => {
      const list = groups.get(cles[+ul.dataset.g]); let pos = PAS;
      const suite = () => {
        const proche = () => pile.matches ? grille.scrollHeight - grille.scrollTop - grille.clientHeight < 300 : ul.scrollHeight - ul.scrollTop - ul.clientHeight < 300;
        while (pos < list.length && proche()) {
          const fin = Math.min(list.length, pos + PAS), debut = ul.children.length;
          ul.insertAdjacentHTML("beforeend", list.slice(pos, fin).map(liHtml).join(""));
          [...ul.children].slice(debut).forEach(brancherLi);
          pos = fin;
        }
      };
      suites.push(suite);
      ul.addEventListener("scroll", suite, { passive: true });
    });
    if (grille) grille.addEventListener("scroll", () => { if (pile.matches) suites.forEach(s => s()); }, { passive: true });
  }
};
GlobalSearch.init();

/* ============================= Paramètres de synchronisation ============================= */
const SyncSettings = {
  open() {
    document.getElementById("sync-settings-panel").style.display = "block";
    const radio = document.getElementById(Store.mode === "github" ? "sync-mode-github" : "sync-mode-local");
    radio.checked = true;
    document.getElementById("sync-github-fields").style.display = Store.mode === "github" ? "flex" : "none";
    document.getElementById("sync-gh-owner").value = Store.gh.owner || "";
    document.getElementById("sync-gh-repo").value = Store.gh.repo || "";
    document.getElementById("sync-gh-branch").value = Store.gh.branch || "main";
    document.getElementById("sync-gh-token").value = Store.gh.token || "";
    document.getElementById("sync-status").textContent = "Mode actuel : " + (Store.mode === "github" ? "GitHub (" + Store.gh.owner + "/" + Store.gh.repo + ")" : "dossier local");
  },
  close() {
    document.getElementById("sync-settings-panel").style.display = "none";
  }
};

document.getElementById("sync-settings-btn").addEventListener("click", () => SyncSettings.open());
document.getElementById("sync-close-btn").addEventListener("click", () => SyncSettings.close());
document.querySelectorAll('input[name="sync-mode"]').forEach(r => {
  r.addEventListener("change", () => {
    document.getElementById("sync-github-fields").style.display = r.value === "github" && r.checked ? "flex" : "none";
  });
});

document.getElementById("sync-test-btn").addEventListener("click", async () => {
  const status = document.getElementById("sync-status");
  const owner = document.getElementById("sync-gh-owner").value.trim();
  const repo = document.getElementById("sync-gh-repo").value.trim();
  const branch = document.getElementById("sync-gh-branch").value.trim() || "main";
  const token = document.getElementById("sync-gh-token").value.trim();
  if (!owner || !repo || !token) { status.textContent = "⚠ Renseigne au minimum le propriétaire, le dépôt et le token."; return; }
  status.textContent = "Test en cours...";
  const prevMode = Store.mode, prevGh = Store.gh;
  Store.mode = "github";
  Store.gh = { owner, repo, branch, token };
  Store._shaCache.clear();
  try {
    await Store.testConnection();
    status.textContent = "✅ Connexion réussie — formules/index.json lu avec succès depuis " + owner + "/" + repo + ".";
  } catch (e) {
    status.textContent = "⚠ Échec : " + e.message;
    Store.mode = prevMode;
    Store.gh = prevGh;
  }
});

document.getElementById("sync-save-btn").addEventListener("click", () => {
  const status = document.getElementById("sync-status");
  const mode = document.querySelector('input[name="sync-mode"]:checked').value;
  if (mode === "local") {
    Store.useLocal();
    status.textContent = "✅ Mode local activé. Recharge la page pour repartir avec le dossier local.";
    return;
  }
  const owner = document.getElementById("sync-gh-owner").value.trim();
  const repo = document.getElementById("sync-gh-repo").value.trim();
  const branch = document.getElementById("sync-gh-branch").value.trim() || "main";
  const token = document.getElementById("sync-gh-token").value.trim();
  if (!owner || !repo || !token) { status.textContent = "⚠ Renseigne au minimum le propriétaire, le dépôt et le token."; return; }
  Store.useGithub(owner, repo, branch, token);
  status.textContent = "✅ Mode GitHub activé (" + owner + "/" + repo + "). Recharge la page pour charger les données depuis ce dépôt.";
});

if (Store._needsTokenPrompt) {
  SyncSettings.open();
  document.getElementById("sync-status").textContent = "Cette copie hébergée n'a pas d'accès disque local : colle ton token GitHub (permission Contents) pour charger tes données, puis « Enregistrer ».";
}

/* ============================= Aide « ? » : les textes d'explication sont masqués derrière un bouton ============================= */
/* Tout élément portant l'attribut data-aide (présent dans la page ou ajouté plus tard) est caché ;
   un petit bouton « ? » placé juste avant le montre / le cache. */
const Aide = {
  scan(racine) {
    if (!racine || racine.nodeType !== 1) return;
    const cibles = racine.matches && racine.matches("[data-aide]:not([data-aide-ok])") ? [racine] : [];
    racine.querySelectorAll("[data-aide]:not([data-aide-ok])").forEach(e => cibles.push(e));
    cibles.forEach(e => this.brancher(e));
  },
  brancher(texte) {
    if (!texte.parentNode) return;          // élément déjà retiré de la page (contenu réécrit entre-temps)
    texte.setAttribute("data-aide-ok", "1");
    texte.hidden = true;
    texte.classList.add("aide-texte");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "aide-btn";
    b.textContent = "?";
    b.title = "Afficher l'aide";
    b.setAttribute("aria-label", "Afficher l'aide");
    b.setAttribute("aria-expanded", "false");
    b.addEventListener("click", ev => {
      ev.preventDefault(); ev.stopPropagation();
      const ouvert = texte.hidden;
      texte.hidden = !ouvert;
      b.classList.toggle("on", ouvert);
      b.setAttribute("aria-expanded", String(ouvert));
      b.title = ouvert ? "Masquer l'aide" : "Afficher l'aide";
      b.setAttribute("aria-label", b.title);
    });
    texte.parentNode.insertBefore(b, texte);
  },
  init() {
    this.scan(document.body);
    new MutationObserver(muts => muts.forEach(m => m.addedNodes.forEach(n => this.scan(n))))
      .observe(document.body, { childList: true, subtree: true });
  },
};
Aide.init();

/* ============================= PWA (installation Android + hors-ligne) ============================= */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => { /* pas de contexte sécurisé (http non-localhost) — dégrade silencieusement */ });
  });
}

/* ============================= Formules > Plantes occidentales =============================
   Les 141 plantes des fiches Imderplam : data/approches_prescription/occidental/ (index.json, plantes/<id>.json).
   Chaque fiche porte « fiche_complete », copiée de l'herbothèque : seulement ce qui sert à soigner (phytothérapie, autres
   approches, MTC, précautions et législation) — ni la botanique ni le jardin. Les champs résumés d'avant restent en dessous. */
const Plantes = {
  index: [], cache: new Map(),
  async load() {
    const ul = document.getElementById("pl-list");
    try { this.index = await Store.readJSON("approches_prescription/occidental/index.json"); }
    catch (e) { ul.innerHTML = `<li class="muted">Plantes indisponibles (${escapeHtml(e.message)}).</li>`; return; }
    this.index.sort((a, b) => a.nom_commun.localeCompare(b.nom_commun, "fr"));
    document.getElementById("pl-search").addEventListener("input", e => { this.renderList(e.target.value); this.toutLire(); });
    this.renderList("");
  },
  renderList(q) {
    const nq = dsNorm((q || "").trim()), ul = document.getElementById("pl-list");
    const liste = this.index.filter(p => !nq || dsNorm([p.nom_commun, p.nom_latin, p.indications_courtes, this.texte(this.cache.get(p.id))].join(" ")).includes(nq));
    ul.innerHTML = "";
    for (const p of liste) {
      const li = document.createElement("li");
      li.innerHTML = `<span class="fl-pinyin">${dsMarque(p.nom_commun, q)}</span><span class="fl-syndrome">${dsMarque(p.nom_latin || "", q)}</span>`;
      li.addEventListener("click", () => this.showDetail(p, li));
      ul.appendChild(li);
    }
    document.getElementById("pl-count").textContent = liste.length + " plante(s)";
  },
  // à la première recherche : toutes les fiches sont lues, pour chercher aussi dans leur texte complet
  toutLire() {
    if (this._tout) return;
    this._tout = Promise.all(this.index.map(p => this.cache.has(p.id) ? null : Store.readJSON("approches_prescription/occidental/" + p.chemin_relatif).then(d => this.cache.set(p.id, d)).catch(() => {})))
      .then(() => this.renderList(document.getElementById("pl-search").value));
  },
  texte(d) { return d && d.fiche_complete ? d.fiche_complete.sections.map(s => s.champs.map(c => c.texte).join(" ")).join(" ") : ""; },
  // **gras** et retours à la ligne, comme dans l'herbothèque
  mise(t) { return escapeHtml(String(t || "")).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>"); },
  async showDetail(p, li) {
    document.querySelectorAll("#pl-list li").forEach(x => x.classList.remove("selected"));
    if (li) li.classList.add("selected");
    const el = document.getElementById("pl-detail"), chemin = "approches_prescription/occidental/" + p.chemin_relatif;
    el.innerHTML = "<p class='muted'>Chargement...</p>";
    let d;
    try { d = this.cache.get(p.id) || await Store.readJSON(chemin); this.cache.set(p.id, d); }
    catch (e) { el.innerHTML = `<p class="muted">Fiche indisponible (${escapeHtml(e.message)}).</p>`; return; }
    const fc = d.fiche_complete;
    const sections = fc ? fc.sections.map(s => `<section><h3>${escapeHtml(s.titre)}</h3>${s.champs.map(c => `<div class="pl-champ"><h4>${escapeHtml(c.titre)}</h4><p>${this.mise(c.texte)}</p></div>`).join("")}</section>`).join("") : "";
    const liste = (t, a) => a && a.length ? `<section><h3>${t}</h3><ul>${a.map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul></section>` : "";
    const resume = `<details><summary>Résumé (propriétés, indications, posologie)</summary>${liste("Propriétés", d.proprietes)}${liste("Indications", d.indications)}` +
      `${d.posologie ? `<section><h3>Posologie</h3><p>${escapeHtml(d.posologie)}</p></section>` : ""}${d.contre_indications_interactions ? `<section><h3>Contre-indications et interactions</h3><p>${escapeHtml(d.contre_indications_interactions)}</p></section>` : ""}</details>`;
    el.innerHTML = `<h2>${escapeHtml(d.nom_commun)}</h2><p class="muted"><em>${escapeHtml(d.nom_latin || "")}</em>${d.source && d.source.page ? ` · fiche Imderplam p. ${escapeHtml(d.source.page)}` : ""}</p>${sections}${resume}`;
    addEditControls(el, chemin, d);
  }
};
Plantes.load();

/* ============================= Théorie > Sù Wèn 74 : les dix-neuf mécanismes pathologiques =============================
   Notes privées (résumés en français d'une traduction anglaise et de ses notes de bas de page) : data/notes_livres/su_wen_74.json, jamais copié dans la base partagée. */
const SuWen74 = {
  data: null,
  async load() {
    const el = document.getElementById("sw74-detail");
    try { this.data = await Store.readJSON("notes_livres/su_wen_74.json"); }
    catch (e) { el.innerHTML = `<p class="muted">Notes indisponibles (${escapeHtml(e.message)}).</p>`; return; }
    this.render();
  },
  commentaires(liste) {
    return (liste || []).map(c => `<div class="sw74-comm"><strong>${escapeHtml(c.auteur)}</strong> : ${escapeHtml(c.resume)}</div>`).join("");
  },
  render() {
    const d = this.data, el = document.getElementById("sw74-detail");
    const lignes = d.enonces.map(e => `<tr data-n="${e.n}"><td class="sw74-n">${e.n}</td><td>${escapeHtml(e.signes)}</td><td class="sw74-attr">${escapeHtml(e.attribue)}</td>` +
      `<td>${this.commentaires(e.commentaires)}</td><td class="sw74-ref">p. ${escapeHtml(e.page)}<br>note ${e.note_n}</td></tr>`).join("");
    const intro = d.introduction ? `<section><h3>Introduction (note ${d.introduction.note_n})</h3><p>${escapeHtml(d.introduction.resume)}</p>${this.commentaires(d.introduction.commentaires)}<p class="muted">p. ${escapeHtml(d.introduction.page)}</p></section>` : "";
    const concl = d.conclusion ? `<section><h3>Conclusion (note ${d.conclusion.note_n})</h3><p>${escapeHtml(d.conclusion.resume)}</p>${this.commentaires(d.conclusion.commentaires)}<p class="muted">p. ${escapeHtml(d.conclusion.page)}</p></section>` : "";
    el.innerHTML = `<h2>${escapeHtml(d.titre)}</h2><p class="muted">Source : ${escapeHtml(d.source.livre)} ; pages PDF ${escapeHtml(d.source.pages_pdf)} (pages du livre ${escapeHtml(d.source.pages_livre)}).</p>` +
      `<p class="muted">${escapeHtml(d.note)}</p>${intro}` +
      `<section><table class="sw74-table"><thead><tr><th>N°</th><th>Signes</th><th>Relève de</th><th>Ce qu'en disent les commentateurs</th><th>Livre</th></tr></thead><tbody>${lignes}</tbody></table></section>${concl}`;
  }
};
SuWen74.load();

/* ============================= Théorie > Pouls selon les classiques =============================
   Fiche à sections (titre, tableau, remarques) lue dans data/notes_livres/pouls_classiques.json, jamais copiée dans la base partagée.
   Sur écran étroit, chaque ligne devient une carte : l'intitulé de la colonne est repris dans data-col. */
const PoulsClassiques = {
  async load() {
    const el = document.getElementById("pouls-classiques-detail");
    let d;
    try { d = await Store.readJSON("notes_livres/pouls_classiques.json"); }
    catch (e) { el.innerHTML = `<p class="muted">Notes indisponibles (${escapeHtml(e.message)}).</p>`; return; }
    const section = s => `<section><h3>${escapeHtml(s.titre)}</h3><table class="notes-table"><thead><tr>${s.colonnes.map(c => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead><tbody>` +
      s.lignes.map(l => `<tr>${l.map((v, i) => `<td data-col="${escapeHtml(s.colonnes[i])}">${escapeHtml(v)}</td>`).join("")}</tr>`).join("") +
      `</tbody></table>${(s.remarques || []).map(r => `<p class="muted notes-rem">${escapeHtml(r)}</p>`).join("")}</section>`;
    el.innerHTML = `<h2>${escapeHtml(d.titre)}</h2><p class="muted">${escapeHtml(d.note)}</p>${d.sections.map(section).join("")}`;
  }
};
PoulsClassiques.load();

/* ===== Info-bulle « Esprit » d'une substance : au survol de son nom, au clavier ou au toucher ===== */
const BulleEsprit = {
  el: null, cible: null,
  montrer(n) {
    const texte = SubstanceNature.espritParId.get(n.dataset.esprit);
    if (!texte) return;
    if (!this.el) { this.el = document.createElement("div"); this.el.id = "esprit-bulle"; this.el.setAttribute("role", "tooltip"); document.body.appendChild(this.el); }
    const s = n.dataset.base && SubstanceNature.data ? SubstanceNature.data.substances.find(x => x.id === n.dataset.esprit) : null;
    this.el.innerHTML = `<div class="esp-titre">Esprit${s ? ` de ${escapeHtml(s.pinyin)} (substance de base)` : ""}</div><div class="esp-texte">${escapeHtml(texte)}</div>`;
    this.el.hidden = false;
    this.cible = n;
    const r = n.getBoundingClientRect(), b = this.el.getBoundingClientRect(), L = document.documentElement.clientWidth, H = window.innerHeight;
    const dessous = r.bottom + 6 + b.height <= H || r.top < H - r.bottom;
    const haut = dessous ? r.bottom + 6 : Math.max(6, r.top - 6 - b.height);
    this.el.style.left = Math.max(6, Math.min(r.left, L - b.width - 6)) + "px";
    this.el.style.top = haut + "px";
    this.el.style.maxHeight = Math.max(120, dessous ? H - haut - 6 : r.top - 12) + "px";
  },
  cacher() { if (this.el) this.el.hidden = true; this.cible = null; },
  init() {
    const de = e => e.target && e.target.closest ? e.target.closest("[data-esprit]") : null;
    const tactile = () => window.matchMedia("(hover: none)").matches;
    document.addEventListener("mouseover", e => { const n = de(e); if (n && !tactile() && n !== this.cible) this.montrer(n); });
    document.addEventListener("mouseout", e => {
      const n = de(e);
      if (tactile() || (!n && !(this.el && this.el.contains(e.target)))) return;
      const vers = e.relatedTarget;
      if (vers && ((this.cible && this.cible.contains(vers)) || (this.el && this.el.contains(vers)))) return;
      this.minuterie = setTimeout(() => { if (!this.el.matches(":hover") && !(this.cible && this.cible.matches(":hover"))) this.cacher(); }, 150);
    });
    document.addEventListener("focusin", e => { const n = de(e); if (n) this.montrer(n); });
    document.addEventListener("focusout", e => { if (de(e)) this.cacher(); });
    // au toucher : un appui sur le nom ouvre la bulle (sans cocher la case qui l'entoure), un appui ailleurs la ferme
    document.addEventListener("click", e => {
      const n = de(e);
      if (n && tactile()) { e.preventDefault(); this.montrer(n); }
      else if (!n && !(this.el && this.el.contains(e.target))) this.cacher();
    }, true);
    document.addEventListener("keydown", e => { if (e.key === "Escape") this.cacher(); });
    document.addEventListener("scroll", e => { if (this.el && !this.el.contains(e.target)) this.cacher(); }, true);
  }
};
BulleEsprit.init();
