import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

try {
  const app = getApps().length === 0 ? initializeApp({ projectId: "hedoomyy" }) : getApps()[0];
  const auth = getAuth(app);
  console.log("Admin app initialized with projectId only:", !!app);
  console.log("Admin auth initialized:", !!auth);
} catch (err) {
  console.error("Failed:", err);
}
process.exit(0);
