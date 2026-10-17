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

  console.log(`Checking ${orders.length} orders for duplicates...`);

  // Check duplicate order IDs or order numbers
  const orderNumMap = new Map();
  const duplicateOrders = [];

  for (const o of orders) {
    const key = o.orderNumber || o.id;
    if (orderNumMap.has(key)) {
      duplicateOrders.push({ key, orig: orderNumMap.get(key), dup: o });
    } else {
      orderNumMap.set(key, o);
    }
  }
  console.log(`Duplicate orders by ID/orderNumber: ${duplicateOrders.length}`);

  // Check duplicate customer orders placed within seconds with identical items
  const placedMap = new Map();
  let suspiciousDuplicates = 0;
  for (const o of orders) {
    const cust = o.customer?.phone || o.customerInfo?.phone || o.phone || o.customer?.email || "";
    const itemsKey = JSON.stringify((o.items || []).map(i => ({ p: i.productId, q: i.qty, v: i.variantId })));
    const timeSec = o.createdAt?.seconds || 0;
    const sig = `${cust}_${itemsKey}`;
    if (cust && placedMap.has(sig)) {
      const prev = placedMap.get(sig);
      if (Math.abs(timeSec - prev.timeSec) < 300) { // within 5 minutes
        suspiciousDuplicates++;
        console.log(`Potential duplicate order: ${o.id} & ${prev.id} (within ${Math.abs(timeSec - prev.timeSec)}s for ${cust})`);
      }
    }
    placedMap.set(sig, { id: o.id, timeSec });
  }
  console.log(`Suspicious rapid duplicate orders: ${suspiciousDuplicates}`);

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
