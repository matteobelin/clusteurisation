# Module M1 · La tour de contrôle

> **La question :** le drop de 18 h se passe mal. En combien de temps le savez-vous, et savez-vous pourquoi ?

## La réponse

**Pour un arrêt des paiements, nous sommes prévenus sur Discord en 2 min 20 s environ.** Le tableau de bord le montre plus tôt : ses données sont collectées et rafraîchies toutes les 5 s. La cause se lit en croisant la file d'attente, l'activité du worker et les journaux.

| Besoin | Outil |
|---|---|
| Métriques de l'application, des conteneurs et des nœuds | Prometheus, cAdvisor, node-exporter |
| Journaux centralisés, filtrables par environnement | Alloy et Loki |
| Tableau de bord « Drop en direct » | Grafana, `http://grafana.localhost` |
| Alertes | Alertmanager, vers Discord |

Nous collectons toutes les 5 s, car une ruée dure 2 à 3 s : avec un intervalle de 15 s, elle passerait presque inaperçue.

## Les deux alertes

| Alerte | Seuil | Pourquoi |
|---|---|---|
| `PaiementsBloques` | Un paiement attend depuis plus de 120 s, pendant 15 s | Un paiement prend moins d'une seconde, et le worker reprend seul ceux de plus de 30 s. À 120 s, cette reprise a échoué elle aussi |
| `ErreursServeurAPI` | Plus de 2 % de réponses 5xx sur 1 min, pendant 30 s | Aucune 5xx dans nos ruées, même pendant une mise à jour. 2 % écarte une erreur isolée |

## Les mesures

Panne provoquée le 13 décembre 2026 : worker arrêté, puis ruée de 300 acheteurs pour 100 paires ([preuves](../preuves/M1/)).

| Moment | Ce qu'on observe |
|---|---|
| 16:51:50 | Les paiements s'accumulent : 100 en attente, aucun encaissé |
| 16:52:58 | La tuile « Plus vieux paiement en attente » est orange, à 1,13 min |
| 16:54:08 | `PaiementsBloques` est active, avec un paiement en attente depuis 2 min 18 s |
| 16:54 | Le message arrive sur Discord, suivi d'un message de résolution après la réparation |

**Le diagnostic :** la file reste à 100 et le worker n'encaisse rien, alors que l'API répond vite et garde ses 2 répliques. Le problème vient donc du worker, pas de l'API.

En temps normal, trois ruées de 1 000 acheteurs donnent une latence p95 d'environ 250 ms, une file vidée en quelques secondes et aucune survente.

## Les limites

- **Panne connue d'avance.** Nous savions quoi chercher : cette mesure donne le temps d'alerte, pas notre temps de diagnostic sur une panne surprise.
- **`ErreursServeurAPI` n'a pas de déclenchement enregistré.**
- **Une API totalement arrêtée peut ne déclencher aucune alerte.** Les deux règles utilisent ses métriques : sans elles, il n'y a rien à comparer. Il faudrait une alerte sur l'absence de l'API (`absent(up{job="api"} == 1)`).
- **La tuile « Erreurs 5xx » affiche « — »** quand il n'y a eu aucune erreur, comme quand la donnée manque.
- **La supervision est sur le manager.** S'il tombe, elle tombe aussi, sans prévenir.
- **Grafana est lisible sans compte**, un choix réservé au lab.

## Ce qu'un autre groupe peut réutiliser

- **La stack :** [`stack/monitoring.yml`](../stack/monitoring.yml), [`stack/monitoring/`](../stack/monitoring/) et [`scripts/deploy-monitoring.sh`](../scripts/deploy-monitoring.sh). Il faut adapter le préfixe `lastpair-`, le réseau de la production et les ports des métriques.
- **La méthode :** alerter sur ce que vit l'acheteur (« un paiement attend ») plutôt que sur une cause (« le worker est arrêté »). La même alerte couvre ainsi plusieurs pannes.
