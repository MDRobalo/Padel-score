# Padel-score

Een eenvoudige web-app om bij padel bij te houden hoeveel games elke speler en elk team wint.

## Functies

- Games tellen per team (Johan & Elmer tegen Michel & John) en per speler (Elmer, Johan, John, Michel)
- Laatste actie ongedaan maken
- Stand vastzetten, zodat er niets meer aan verandert
- Nieuwe sessie starten: de huidige stand wordt met datum en tijd opgeslagen
- Ranglijst met alle gewonnen games over alle sessies
- Eerdere sessies bewerken of verwijderen. Na bewerken wordt een sessie vastgezet.
- Gegevens overzetten naar een ander apparaat of een andere website met een kopieerbare code
- Licht en donker thema (volgt je apparaat)

Alle gegevens worden bewaard in de browser van het apparaat (localStorage). Er is geen server nodig.
Wil je naar een andere telefoon of website, open dan onderaan **Gegevens overzetten**: kopieer de code op het oude apparaat en importeer hem op het nieuwe.

## Gebruiken

Open `index.html` in een browser. Je kunt de app ook online zetten met GitHub Pages:
Settings → Pages → Branch `main`, map `/ (root)`.

## Bestanden

- `index.html`: de pagina
- `style.css`: de opmaak
- `app.js`: de logica

Spelers en teams pas je aan bovenin `app.js` (`NAMES` en `TEAMS`).
