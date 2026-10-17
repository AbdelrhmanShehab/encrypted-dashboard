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
  const [statsSnap, logsSnap, ordersSnap, leadsSnap] = await Promise.all([
    getDocs(collection(db, "productStats")),
    getDocs(collection(db, "activity_logs")),
    getDocs(collection(db, "orders")),
    getDocs(collection(db, "leads")),
  ]);

  const stats = statsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const logs = logsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const orders = ordersSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const leads = leadsSnap.docs.map(d => ({ id: d.id, ...d.data() }));

  const idMap = new Map();
  for (const s of stats) {
    idMap.set(s.id, {
      id: s.id,
      title: null,
      category: null,
      image: null,
      price: null,
      sources: new Set()
    });
  }

  // 1. From Deleted Product logs:
  for (const l of logs) {
    const details = l.details || "";
    // e.g. Permanently deleted product "Bottom #6" (XK1DLwz5WXE90IK0I7Ce)
    const m = details.match(/Permanently deleted product ["']?(.*?)["']? \(([a-zA-Z0-9_-]+)\)/i);
    if (m) {
      const title = m[1].trim();
      const pId = m[2].trim();
      if (idMap.has(pId)) {
        const item = idMap.get(pId);
        item.title = item.title || title;
        item.sources.add("deleted_log");
      }
    }
  }

  // 2. From Orders:
  for (const o of orders) {
    const items = o.items || o.products || [];
    for (const it of items) {
      const pId = it.productId || it.id;
      if (idMap.has(pId)) {
        const item = idMap.get(pId);
        item.sources.add("orders");
        if (!item.title && (it.title || it.productName || it.name)) item.title = (it.title || it.productName || it.name).trim();
        if (!item.category && it.category) item.category = it.category.trim();
        if (!item.image && (it.image || it.productImage)) item.image = it.image || it.productImage;
        if (!item.price && it.price) item.price = it.price;
      }
    }
  }

  // 3. From Leads:
  for (const lead of leads) {
    let pId = lead.productId;
    if (!pId && lead.id && lead.id.includes("_")) {
      const parts = lead.id.split("_");
      pId = parts[parts.length - 1];
    }
    if (idMap.has(pId)) {
      const item = idMap.get(pId);
      item.sources.add("leads");
      if (!item.title && (lead.productTitle || lead.productName || lead.title)) item.title = (lead.productTitle || lead.productName || lead.title).trim();
      if (!item.category && lead.category) item.category = lead.category.trim();
      if (!item.image && (lead.productImage || lead.image)) item.image = lead.productImage || lead.image;
      if (!item.price && lead.price) item.price = lead.price;
    }
  }

  console.log(`After Deleted Logs + Orders + Leads:`);
  let withTitle = 0, withoutTitle = [];
  for (const [id, item] of idMap.entries()) {
    if (item.title) withTitle++;
    else withoutTitle.push(id);
  }
  console.log(`With title: ${withTitle} / ${stats.length}`);
  console.log(`Without title: ${withoutTitle.length} / ${stats.length}`);
  console.log(`Remaining IDs without title:`, withoutTitle);

  // For the remaining IDs without title, let's search if their IDs appear ANYWHERE in logs
  console.log("\nSearching logs for remaining IDs:");
  for (const id of withoutTitle) {
    const matchingLogs = logs.filter(l => JSON.stringify(l).includes(id));
    console.log(`ID ${id}: ${matchingLogs.length} logs found`);
    matchingLogs.forEach(l => console.log(`   [${l.action}] ${l.details}`));
  }

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
