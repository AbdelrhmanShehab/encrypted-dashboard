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
  const [leadsSnap, logsSnap, ordersSnap] = await Promise.all([
    getDocs(collection(db, "leads")),
    getDocs(collection(db, "activity_logs")),
    getDocs(collection(db, "orders")),
  ]);

  const testIds = ["0HWPnqFJBtZ9b2P2dmg3", "6HerDaohrVBhqeCNmFnj", "6scMPaw4raWZwy9pZHBF"];

  for (const tid of testIds) {
    console.log(`\n=== INSPECTING ${tid} ===`);
    // leads
    leadsSnap.docs.forEach(d => {
      const str = JSON.stringify(d.data());
      if (str.includes(tid) || d.id.includes(tid)) {
        console.log(`Lead doc ${d.id}:`, d.data());
      }
    });
    // logs
    logsSnap.docs.forEach(d => {
      const str = JSON.stringify(d.data());
      if (str.includes(tid) || d.id.includes(tid)) {
        console.log(`Log doc ${d.id}:`, d.data());
      }
    });
    // orders
    ordersSnap.docs.forEach(d => {
      const str = JSON.stringify(d.data());
      if (str.includes(tid) || d.id.includes(tid)) {
        console.log(`Order doc ${d.id}:`, d.data());
      }
    });
  }

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
