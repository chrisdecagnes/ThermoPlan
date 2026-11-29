# Publier ThermoPlan 2.16.1

Dossiers du projet (`C:\Users\chris\OneDrive\Documents\projet thermo-plan`) :

- `develop_thermo-plan` : version en cours de développement et de test ;
- `install_thermo-plan` : dernière version installée sur la Homey ;
- `github_thermo-plan` : clone du dépôt GitHub (dernière version poussée) ;
- `publication_thermo-plan` : dernière version publiée (GitHub et Homey).

Deux paquets sont livrés pour chaque version :

- `thermoplan-<version>-github.zip` : le dépôt complet (sources, tests, banc d'essai, docs), sans `node_modules` ;
- `thermoplan-<version>-homey-store.zip` : uniquement ce que Homey installe (fichiers listés dans `.homeyignore` exclus), sans `node_modules`.

## 1. Sur GitHub (dépôt chrisdecagnes/ThermoPlan, avec GitHub Desktop)

1. Décompressez `thermoplan-2.16.1-github.zip`. Ouvrez le dossier `ThermoPlan` qu'il contient, sélectionnez **tout son contenu** (Ctrl+A) et copiez-le dans `github_thermo-plan` (le clone), en acceptant de **remplacer** les fichiers. Pour voir `.github`, `.gitignore` et `.homeyignore` : **Affichage → Afficher → Éléments masqués**. Ne copiez pas de dossier `node_modules`.
2. Onglet **Changes** de GitHub Desktop : vérifiez la liste, tout cocher.
3. **Summary** : `ThermoPlan v2.16.1`, puis **Commit to main** et **Push origin**.
4. Onglet **Actions** sur github.com : les tests se lancent (Node 18, 20 et 22).
5. **Releases → Draft a new release** : tag `v2.16.1`, titre `ThermoPlan 2.16.1`, texte = contenu de `docs/RELEASE-2.16.1.md`. Vous pouvez joindre `thermoplan-2.16.1-homey-store.zip`.

Le dépôt doit rester public : l'app d'origine est sous GPL-3.0 et `app.json` pointe vers https://github.com/chrisdecagnes/ThermoPlan.

## 2. Sur le Homey App Store

Décompressez `thermoplan-2.16.1-homey-store.zip` dans `publication_thermo-plan`, puis depuis le dossier `ThermoPlan` obtenu, dans PowerShell (Node.js 18 ou plus) :

```powershell
npm install
homey login
homey app validate --level publish
homey app publish
```

- `npm install` est indispensable : il ajoute la dépendance `homey-api` (sinon : « missing: homey-api »).
- Quand `homey app publish` propose d'augmenter la version, répondez **Non** : elle est déjà à 2.16.1 dans `app.json` et `package.json`.
- Sur [tools.developer.homey.app](https://tools.developer.homey.app) : la version arrive en **Test** ; avant de la passer en certification, **lisez `docs/RESOUMISSION-HOMEY.md`** et collez le texte de justification (refus précédent : rapprochement avec Heating Controller).
- Si `homey app validate` signale un problème sur les images d'aperçu du widget (`widgets/thermoplan/preview-*.png`, 1024×1024 transparent), régénérez-les avec `npm run previews`.

## 3. Versions suivantes

Travaillez dans `develop_thermo-plan`. Mettez à jour la version dans `scripts/compose-src.py` et `package.json`, ajoutez l'entrée dans `.homeychangelog.json` (fr/en/nl/de) et `CHANGELOG.md`, lancez `npm run compose` et `npm test`, installez sur la Homey (`homey app install`) et copiez la version validée dans `install_thermo-plan`, puis publiez comme ci-dessus.
