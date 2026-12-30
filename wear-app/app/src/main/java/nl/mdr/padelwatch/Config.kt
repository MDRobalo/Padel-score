package nl.mdr.padelwatch

// Dezelfde (openbare) Firebase-sleutel als de web-app (firebase-config.js). Toegang regelen de Firestore-regels:
// het horloge mag alleen de live stand bijwerken van een spel waaraan het met een code is gekoppeld.
object Config {
    const val API_KEY = "AIzaSyAmJqXo6QxZc4uyHfrFPX_qepAKOiUaUtU"
    const val PROJECT_ID = "padel-games-2ea64"
}
