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
  const ordersSnap = await getDocs(collection(db, "orders"));
  const orders = ordersSnap.docs.map(d => ({ id: d.id, ...d.data() }));

  const emails = ["abdelrhmaan.17@gmail.com", "alaahhesham01@gmail.com", "sehamgafaar@gmail.com"];

  for (const email of emails) {
    const matched = orders.filter(o => (o.customer && o.customer.email === email) || o.email === email || (o.customerInfo && o.customerInfo.email === email));
    console.log(`Orders for ${email}: ${matched.length}`);
    for (const m of matched) {
      console.log(`Order ${m.id}: items=`, JSON.stringify(m.items || m.products));
    }
  }

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
