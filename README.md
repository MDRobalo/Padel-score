# Padel-score

Een eenvoudige web-app om bij padel bij te houden hoeveel games elke speler en elk team wint.

## Functies

- **Drie pagina's**: *Stand* (scoren), *Wedstrijden* (alle afgesloten wedstrijden) en *Ranglijst* (gespeeld, winst, gelijk, verlies en games per team en speler)
- **Hoofdcompetitie Padel Games** met alle eerdere wedstrijden van Elmer, Johan, John en Michel staat standaard in de app (`seed.js`). Bij inloggen met Google wordt die automatisch online gezet, of doe je mee als hij al online staat.
- **Spellen met je eigen namen**: start een nieuw spel, vul vier spelers in en kies wie met wie speelt. Je kunt meerdere spellen hebben en ertussen wisselen.
- Namen later aanpassen, de scores blijven staan
- Games tellen per team en per speler
- Laatste actie ongedaan maken
- Stand vastzetten, zodat er niets meer aan verandert
- Nieuwe sessie starten: de huidige stand wordt met datum en tijd opgeslagen
- Ranglijst met alle gewonnen games over alle sessies
- Eerdere sessies bewerken of verwijderen. Na bewerken wordt een sessie vastgezet.
- **Inloggen met Google (optioneel)**: zet een spel online en deel de link. Iedereen die meedoet scoort live mee op zijn eigen telefoon.
- Gegevens overzetten met een kopieerbare code (ook vanuit het scorebord op claude.ai)
- Licht en donker thema (volgt je apparaat)

Zonder inloggen staat alles in de browser van het apparaat (localStorage). Er is geen server nodig.

## Gebruiken

Open `index.html` in een browser, of zet de app online met GitHub Pages:
Settings → Pages → Branch `main`, map `/ (root)`.

## Online spellen aanzetten (Google-login)

Dit doe je één keer. Het is gratis (Firebase Spark-abonnement).

1. Ga naar <https://console.firebase.google.com> en klik op **Project toevoegen**. Geef het een naam, bijvoorbeeld `padel-score`. Google Analytics mag uit.
2. **Inloggen met Google aanzetten**: Build → **Authentication** → Aan de slag → tabblad *Sign-in method* → **Google** → Inschakelen → kies je e-mailadres als ondersteunend adres → Opslaan.
3. **Je website toestaan**: in Authentication → tabblad *Settings* → **Authorized domains** → Add domain → `mdrobalo.github.io`.
4. **Database aanmaken**: Build → **Firestore Database** → Database maken → locatie `eur3 (Europe)` → start in *production mode*.
5. **Regels instellen**: in Firestore → tabblad *Regels* → vervang alles door de inhoud van [`firestore.rules`](firestore.rules) → Publiceren.
6. **Web-app registreren**: Projectoverzicht (tandwiel) → Projectinstellingen → bij *Je apps* op het `</>`-icoon → naam `padel-score` → App registreren. Je ziet nu een `firebaseConfig` met onder meer `apiKey`, `authDomain`, `projectId` en `appId`.
7. Zet die waarden in [`firebase-config.js`](firebase-config.js) (in plaats van `null`) en commit.

De gegevens in `firebase-config.js` zijn niet geheim: ze staan in elke Firebase-website. De beveiliging zit in de regels: alleen ingelogde mensen met de link kunnen een spel openen, alleen deelnemers kunnen scoren en alleen de maker kan het spel verwijderen.

### Hoofdcompetitie

De eerste die inlogt nadat de site online staat, zet de hoofdcompetitie in de database en wordt eigenaar. Iedereen die daarna inlogt doet automatisch mee en kan scoren.

### Delen

1. Log in met Google en start een nieuw spel met *Online* aangevinkt, of open **Spellen en namen** → **Online zetten** voor een bestaand spel.
2. Tik op **Deellink kopiëren** en stuur de link naar je medespelers.
3. Zij openen de link, loggen in met Google en doen dan automatisch mee.

## Bestanden

- `index.html`: de pagina
- `style.css`: de opmaak
- `app.js`: de logica
- `firebase-config.js`: Firebase-instellingen (leeg = alleen op dit apparaat)
- `seed.js`: de standaardgegevens van de hoofdcompetitie
- `firestore.rules`: beveiligingsregels voor de online spellen
