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
  const [statsSnap, ordersSnap, leadsSnap, logsSnap] = await Promise.all([
    getDocs(collection(db, "productStats")),
    getDocs(collection(db, "orders")),
    getDocs(collection(db, "leads")),
    getDocs(collection(db, "activity_logs")),
  ]);

  const stats = statsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const orders = ordersSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const leads = leadsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const logs = logsSnap.docs.map(d => ({ id: d.id, ...d.data() }));

  const titles = new Map();

  // From logs:
  for (const l of logs) {
    const details = l.details || "";
    const m = details.match(/Permanently deleted product ["']?(.*?)["']? \(([a-zA-Z0-9_-]+)\)/i);
    if (m) titles.set(m[2].trim(), m[1].trim());
  }

  // From orders:
  for (const o of orders) {
    const items = o.items || o.products || [];
    for (const it of items) {
      const id = it.productId || it.id;
      if (id && !titles.has(id)) {
        const t = it.title || it.productName || it.name;
        if (t) titles.set(id, t.trim());
      }
    }
  }

  // From leads:
  for (const l of leads) {
    let id = l.productId;
    if (!id && l.id && l.id.includes("_")) {
      const parts = l.id.split("_");
      id = parts[parts.length - 1];
    }
    if (id && !titles.has(id)) {
      const t = l.productTitle || l.productName || l.title;
      if (t) titles.set(id, t.trim());
    }
  }

  const noTitle = stats.filter(s => !titles.has(s.id));
  console.log(`Stats with NO title anywhere: ${noTitle.length}`);
  
  // Sort by revenue/purchases/clicks
  noTitle.sort((a, b) => (b.revenue || 0) - (a.revenue || 0) || (b.clicks || 0) - (a.clicks || 0));

  for (const s of noTitle) {
    console.log(`ID: ${s.id} | clicks=${s.clicks || 0} | cartAdds=${s.cartAdds || 0} | purchases=${s.purchases || 0} | rev=${s.revenue || 0}`);
  }

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
