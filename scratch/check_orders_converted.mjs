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

  const emails = [
    "rawaanadell96@gmail.com",
    "rawanmohamedragab@gmail.com",
    "mariam.amien99@gmail.com",
    "ananabanana47@gmail.com",
    "sehamgafaar@gmail.com"
  ];

  for (const email of emails) {
    const matched = orders.filter(o => JSON.stringify(o).toLowerCase().includes(email.toLowerCase()));
    console.log(`\nEmail: ${email} -> ${matched.length} orders`);
    matched.forEach(o => {
      console.log(`Order ${o.id}: status=${o.status}, items=`, JSON.stringify(o.items || o.products));
    });
  }

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
