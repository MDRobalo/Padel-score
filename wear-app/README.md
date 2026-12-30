# Padel Games voor Galaxy Watch

Een Wear OS-app waarmee je tijdens de wedstrijd de stand bijhoudt vanaf je pols. Het horloge wordt met een code
aan een spel in Padel Games gekoppeld; elke tik telt direct mee in het live spel en iedereen ziet het meteen in de app.

## Eenmalig in Firebase (console.firebase.google.com › padel-games-2ea64)
1. **Authentication › Sign-in method › Anoniem (Anonymous) › Inschakelen.** Het horloge logt anoniem in; het krijgt
   alleen toegang tot een spel nadat jij het op de telefoon hebt gekoppeld.
2. **Firestore › Regels:** publiceer de nieuwste `firestore.rules` uit de repo (met `watchlinks` en `watchers`).
3. Werkt het koppelen niet en meldt het horloge "Geen verbinding"? Kijk dan in Google Cloud Console › API's en
   services › Inloggegevens of de "Browser key" beperkt is tot websites. Zet de beperking dan op "Geen" of maak een
   aparte sleutel voor Android en zet die in `app/src/main/java/nl/mdr/padelwatch/Config.kt`.

## Bouwen en op je horloge zetten (Android Studio)
1. Open deze map (`padel-watch`) in Android Studio (Ladybug of nieuwer) en laat Gradle synchroniseren.
2. Horloge: **Instellingen › Over horloge › Software-info**, tik 7× op *Softwareversie* (ontwikkelaarsopties aan).
3. **Instellingen › Ontwikkelaarsopties:** zet *ADB-foutopsporing* en *Foutopsporing via wifi* aan. Horloge en laptop
   op hetzelfde wifi-netwerk.
4. Android Studio: **Device Manager › Pair Devices Using Wi-Fi** (of `adb pair` / `adb connect` met het IP-adres en de
   code die het horloge toont onder *Foutopsporing via wifi › Nieuw apparaat koppelen*).
5. Kies je horloge bovenin en druk op **Run ▶**. De app heet *Padel Games*.

## Gebruik
1. Telefoon: open het spel › **Stand** › **⌚ Horloge koppelen**. Je ziet een code van 6 cijfers (10 minuten geldig).
2. Horloge: open Padel Games, typ de code en tik **OK**. Na een paar seconden staat de stand op je horloge.
3. Tik op het bovenste (groene) of onderste (gele) vlak voor een game; **↶ Ongedaan maken** draait de laatste tik terug.
4. Zijn er meerdere wedstrijden tegelijk? Tik op de titel bovenaan om naar *Wedstrijd 2, 3…* te gaan.
5. Lang drukken op de titel = ontkoppelen. Op de telefoon kan het ook: **⌚ Horloge koppelen › Horloges ontkoppelen**.

Opslaan van de sessie doe je in de app op de telefoon.

## Hoe het werkt (techniek)
- Geen extra bibliotheken voor Firebase: het horloge gebruikt de REST-API van Firebase Auth en Firestore.
- Een tik wordt meteen getoond en daarna opgeslagen met een versiecontrole (`updateTime`); heeft iemand anders
  intussen gescoord, dan leest het horloge opnieuw en telt de tik er alsnog bij.
- De Firestore-regels staan een gekoppeld horloge alleen toe om `live` (en `updated`) te wijzigen.
- `ScoreTest.kt` controleert dat de telling hetzelfde werkt als in de web-app (`./gradlew test`).
