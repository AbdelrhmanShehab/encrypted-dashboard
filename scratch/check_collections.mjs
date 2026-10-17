import { initializeApp } from "firebase/app";
import { getFirestore, collection, getDocs, doc, getDoc } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyCQa6Nx0YPRM6v4A9-mXlIFP0-Gw_MSPCg",
  authDomain: "hedoomyy.firebaseapp.com",
  projectId: "hedoomyy",
  storageBucket: "gs://hedoomyy.firebasestorage.app",
  messagingSenderId: "298566845163",
  appId: "1:298566845163:web:5c284e9ce1f53bc33474ae",
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

const candidateCollections = [
  "products", "productStats", "orders", "activity_logs", "leads", "offers", 
  "categories", "users", "cities", "expenses", "activePresence", 
  "archived_products", "archivedProducts", "deleted_products", "deletedProducts",
  "products_archive", "products_history", "backups", "products_backup"
];

async function main() {
  console.log("Checking candidate collections...");
  for (const c of candidateCollections) {
    try {
      const snap = await getDocs(collection(db, c));
      console.log(`Collection "${c}": ${snap.size} documents`);
    } catch (e) {
      console.log(`Collection "${c}": error (${e.message})`);
    }
  }
  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
