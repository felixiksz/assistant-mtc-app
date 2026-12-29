/* ============================= Diététique =============================
   Trois vues dans une seule base, data/notes_livres/dietetique.json (dépôt de données privé) :
   si le fichier est absent, l'onglet disparaît.
     Concepts      → le cadre de lecture d'un aliment (construire/dégager, direction, saveurs, foyers…),
                     résumé de Welcoming Food, Book 1 d'Andrew Sterman ; les pages renvoient au livre.
     Par organe    → ce que chaque organe demande, les aliments et les cuissons qui vont dans ce sens.
     Vérifications → les règles de rédaction des fiches de conseils du cabinet, et les divergences
                     déjà tranchées entre Eyssalet, Chapellet et Sterman, pour ne pas les rouvrir.
   Les fiches se renvoient les unes aux autres avec [[id|texte]].
   Dépend de bi.js (classe FichesNotes), chargé avant. */
const Dietetique = new FichesNotes("diet", "notes_livres/dietetique.json");
Dietetique.load();
