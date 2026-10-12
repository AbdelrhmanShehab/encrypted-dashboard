import { initializeApp } from "firebase/app";
import { getFirestore, collection, getDocs } from "firebase/firestore";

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

async function main() {
  const usersSnap = await getDocs(collection(db, "users"));
  console.log(`Total users in Firestore: ${usersSnap.size}`);
  usersSnap.docs.forEach(d => {
    const u = d.data();
    if (u.role === "admin" || u.role === "worker") {
      console.log(`User ID: ${d.id} | Email: ${u.email} | Role: ${u.role} | Name: ${u.name || u.displayName}`);
    }
  });
  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
