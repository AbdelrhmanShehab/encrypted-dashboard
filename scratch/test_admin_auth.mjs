import { getAdminAuth } from "../src/firebaseAdmin.js";

try {
  console.log("Testing getAdminAuth()...");
  console.log("FIREBASE_PROJECT_ID:", process.env.FIREBASE_PROJECT_ID);
  console.log("FIREBASE_CLIENT_EMAIL:", process.env.FIREBASE_CLIENT_EMAIL ? "exists" : "missing");
  console.log("FIREBASE_PRIVATE_KEY:", process.env.FIREBASE_PRIVATE_KEY ? "exists" : "missing");
  const auth = getAdminAuth();
  console.log("Admin auth initialized:", !!auth);
} catch (err) {
  console.error("getAdminAuth threw:", err.message);
}
process.exit(0);
