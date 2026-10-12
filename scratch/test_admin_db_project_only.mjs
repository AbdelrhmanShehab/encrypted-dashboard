import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

try {
  const app = getApps().length === 0 ? initializeApp({ projectId: "hedoomyy" }) : getApps()[0];
  const db = getFirestore(app);
  console.log("Admin db initialized with projectId only:", !!db);
  const snap = await db.collection("orders").limit(1).get();
  console.log("Firestore read succeeded:", snap.size);
} catch (err) {
  console.error("Firestore read error:", err.message);
}
process.exit(0);
