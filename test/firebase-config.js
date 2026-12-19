// Google-login en online spellen.
// Zet dit op null om alleen op dit apparaat te werken.
// Deze gegevens zijn niet geheim: ze staan in elke Firebase-website. De beveiliging zit in firestore.rules.
window.PADEL_FIREBASE = {
  apiKey: "AIzaSyAmJqXo6QxZc4uyHfrFPX_qepAKOiUaUtU",
  authDomain: "padel-games-2ea64.firebaseapp.com",
  projectId: "padel-games-2ea64",
  storageBucket: "padel-games-2ea64.firebasestorage.app",
  messagingSenderId: "948075801806",
  appId: "1:948075801806:web:b40a0ec9376b90cd5ff49f",
  // Voor snel inloggen via Google's eigen venster (niet geheim)
  // Google Places (club zoeken): sleutel werkt alleen vanaf mdrobalo.github.io en alleen voor de Places API
  googlePlacesKey: "AIzaSyCejbtzNL7WYvnNb8bC0wIeOnmog-pPhv0",
  googleClientId: "948075801806-j7n06cdu2lnn0pjftpiju2hl4h2gjgf0.apps.googleusercontent.com",
  // Vragen & hulp: hier komen verzoeken binnen (via FormSubmit, zolang EmailJS niet is ingesteld)
  requestsTo: "diasrobalo.m@gmail.com"
};
