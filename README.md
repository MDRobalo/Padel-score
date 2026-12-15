# Padel-score

Een web-app om bij padel de stand bij te houden: per duo en per speler, per sessie, met een ranglijst en een eigen profiel. Nederlands en Engels.

Live: <https://mdrobalo.github.io/Padel-score/> · Testversie: <https://mdrobalo.github.io/Padel-score/test/>

## Pagina's

- **Start / profiel**: inloggen met Google. Ingelogd zie je je eigen stand over al je spellen: games gespeeld, gewonnen en verloren.
- **Mijn spellen**: je spellen (zelf gemaakt of via een deellink gedeeld) en een nieuw spel starten.
- Per spel: **Stand**, **Sessies** en **Ranglijst**.

Tik op de titel *Padel Games* om altijd terug te gaan naar de startpagina.

## Functies

- **Spelers en duo's**: een spel heeft 4 tot 12 spelers. Elke twee spelers vormen een duo (6 spelers = 3 duo's). Spelers toevoegen kan later via het menu; nieuwe spelers kun je met de prullenbak weer weghalen.
- **Stand**: per sessie kies je op de duo-kaarten welke twee duo's tegen elkaar spelen. Een game voor een duo telt ook voor beide spelers van dat duo, andersom niet.
- **Sessie opslaan**: de eindstand gaat naar Sessies en telt mee in de ranglijst. Een stand kun je vastzetten; een bewerkte sessie wordt vastgezet.
- **Ranglijst**
  - Duo's: sessies, W (gewonnen games), G (games in gelijke sessies), V (verloren games).
  - Spelers: sessies, gespeelde games (een duo-game is 1 game), W (zelf gewonnen games), V (verloren games).
- **Wie ben jij?**: koppel jezelf aan een speler, dan telt jouw stand mee op je profiel.
- **Delen**: kopieer de deellink; wie hem opent en inlogt met Google, doet mee en scoort live mee. Alleen de maker kan een spel verwijderen.
- **Opslaan alleen met Google**: zonder inloggen kun je een spel uitproberen, maar het wordt niet bewaard. Log je in, dan wordt het automatisch opgeslagen.
- Gegevens overzetten met een kopieerbare code (ook vanuit het scorebord op claude.ai).
- Nederlands en Engels (taalknop rechtsboven), licht en donker thema.

## Bestanden

- `index.html`, `style.css`, `app.js`: de app
- `i18n.js`: alle teksten in het Nederlands en Engels
- `firebase-config.js`: Firebase-instellingen voor Google-login en de database
- `firestore.rules`: beveiligingsregels voor de database
- `test/`: testversie met eigen lokale opslag, om nieuwe functies eerst te proberen

## Firebase instellen

Eenmalig, gratis (Firebase Spark-abonnement):

1. Maak op <https://console.firebase.google.com> een project aan.
2. Authentication → Sign-in method → **Google** inschakelen.
3. Authentication → Settings → Authorized domains → `mdrobalo.github.io` toevoegen.
4. Firestore Database aanmaken (Europese locatie, production mode).
5. Firestore → Rules: de inhoud van [`firestore.rules`](firestore.rules) plakken en publiceren.
6. Project settings → Your apps → Web-app registreren en de `firebaseConfig` in [`firebase-config.js`](firebase-config.js) zetten.

De gegevens in `firebase-config.js` zijn niet geheim. De beveiliging zit in de regels: alleen ingelogde mensen met de link kunnen een spel openen, alleen deelnemers kunnen scoren en alleen de maker kan het spel verwijderen.
