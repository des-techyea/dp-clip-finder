# DP Clip Finder: updates via GitHub

Zo werkt het, net als bij DPtoolkit: je zet een nieuwe versie op GitHub, en in de app verschijnt een banner **New update**. Eén klik op **Update now** en de app downloadt, controleert, herstart en draait de nieuwe versie. Niemand hoeft opnieuw te installeren.

Alleen de code in `app/` wordt bijgewerkt. De app zelf (Electron en ffmpeg) blijft staan. Is er ooit een nieuwe download nodig, dan zegt de app dat.

## Eenmalig instellen (ongeveer 10 minuten)

1. **Repository maken.** GitHub > New repository, bijvoorbeeld `dp-clip-finder`. Zet hem op **Public** (de app leest de releases zonder wachtwoord).
2. **Deze map uploaden:**
   ```bash
   cd dp-clip-finder-github
   git init -b main
   git add .
   git commit -m "DP Clip Finder 1.0.0"
   git remote add origin https://github.com/JOUWNAAM/dp-clip-finder.git
   git push -u origin main
   ```
3. **Handtekening-sleutel als geheim opslaan.** Repository > Settings > Secrets and variables > Actions > New repository secret.
   Naam: `CF_SIGNING_KEY`. Waarde: de volledige tekst van `clipfinder-signing-key.pem` (inclusief de regels met BEGIN en END).
   Bewaar dat .pem-bestand daarna ook ergens veilig (wachtwoordmanager). Zet het **nooit** in de repository. `.gitignore` blokkeert `*.pem`.
4. **Rechten voor Actions.** Settings > Actions > General > Workflow permissions > **Read and write permissions** > Save.
5. **In de app de bron instellen (een keer).** Open DP Clip Finder > Settings > Updates > Update source: vul `JOUWNAAM/dp-clip-finder` in en klik Save.
   Alle versies die je vanaf nu publiceert bevatten de naam van je repository al, dus dit hoeft maar een keer.

## Elke nieuwe versie

1. Pas de code aan in `app/`.
2. Schrijf onder `## [Unreleased]` in `CHANGELOG.md` wat er nieuw is. Dat verschijnt in de app onder "What's new".
3. Verhoog het versienummer en publiceer:
   ```bash
   node scripts/bump.mjs patch        # of minor / major
   git commit -am "Release v1.0.1"
   git tag v1.0.1
   git push --follow-tags
   ```
   (De versie in het `git tag` moet dezelfde zijn als die `bump` noemt.)
4. Wacht 1 of 2 minuten. GitHub (Actions > Release) bouwt het pakket, ondertekent het en zet het in Releases.
5. Elke geïnstalleerde app ziet de update binnen een paar uur, of meteen via Settings > Updates > Check now.

## Zonder GitHub Actions (met de hand)

```bash
node scripts/bump.mjs patch
CF_SIGNING_KEY_FILE=~/clipfinder-signing-key.pem node scripts/make-release.mjs
```
Daarna: GitHub > Releases > Draft a new release > tag `v1.0.1` > sleep de 3 bestanden uit de map `release/` erin (de .zip, `update-manifest.json` en `update-manifest.json.sig`) > Publish.

## Veiligheid en terugvallen

- Elke update is ondertekend met jouw sleutel. De app weigert alles wat niet met die sleutel is ondertekend, of waarvan de bestanden niet kloppen.
- Start een nieuwe versie niet goed (twee keer achter elkaar), dan gaat de app vanzelf terug naar de vorige.
- Sleutel kwijt of gelekt? `node scripts/keygen.mjs` maakt een nieuwe. Publiceer eerst een versie die met de **oude** sleutel is ondertekend en de nieuwe publieke sleutel bevat, daarna kun je de oude weghalen.
