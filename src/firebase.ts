import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json";

// Initialize Firebase safely
let app;
let auth: any;
let db: any;

try {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app, (firebaseConfig as any).firestoreDatabaseId);
} catch (error) {
  console.error("Firebase initialization failed:", error);
}

export { app, auth, db };


