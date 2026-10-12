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

  // Reconstruct title, category, image for all 173 stats
  const productMap = new Map();
  for (const s of stats) {
    productMap.set(s.id, {
      id: s.id,
      title: null,
      category: null,
      image: null,
      price: null,
      statPurchases: s.purchases || 0,
      statRevenue: s.revenue || 0,
      statClicks: s.clicks || 0,
      statCartAdds: s.cartAdds || 0,
      statShareCount: s.shareCount || 0,
      statViews: s.views || 0,
    });
  }

  // From deleted logs:
  for (const l of logs) {
    const details = l.details || "";
    const m = details.match(/Permanently deleted product ["']?(.*?)["']? \(([a-zA-Z0-9_-]+)\)/i);
    if (m) {
      const title = m[1].trim();
      const pId = m[2].trim();
      if (productMap.has(pId)) {
        const item = productMap.get(pId);
        item.title = item.title || title;
      }
    }
  }

  // From orders:
  for (const o of orders) {
    const items = o.items || o.products || [];
    for (const it of items) {
      const pId = it.productId || it.id;
      if (productMap.has(pId)) {
        const item = productMap.get(pId);
        if (!item.title && (it.title || it.productName || it.name)) item.title = (it.title || it.productName || it.name).trim();
        if (!item.category && it.category) item.category = it.category.trim();
        if (!item.image && (it.image || it.productImage)) item.image = it.image || it.productImage;
        if (!item.price && it.price) item.price = it.price;
      }
    }
  }

  // From leads:
  for (const lead of leads) {
    let pId = lead.productId;
    if (!pId && lead.id && lead.id.includes("_")) {
      const parts = lead.id.split("_");
      pId = parts[parts.length - 1];
    }
    if (productMap.has(pId)) {
      const item = productMap.get(pId);
      if (!item.title && (lead.productTitle || lead.productName || lead.title)) item.title = (lead.productTitle || lead.productName || lead.title).trim();
      if (!item.category && lead.category) item.category = lead.category.trim();
      if (!item.image && (lead.productImage || lead.image)) item.image = lead.productImage || lead.image;
      if (!item.price && lead.price) item.price = lead.price;
    }
  }

  // Check for duplicate titles!
  const titleGroups = {};
  for (const [id, item] of productMap.entries()) {
    const normTitle = (item.title || id).toLowerCase().trim();
    if (!titleGroups[normTitle]) titleGroups[normTitle] = [];
    titleGroups[normTitle].push(item);
  }

  console.log("=== CHECKING DUPLICATE TITLES ===");
  const duplicateTitles = Object.entries(titleGroups).filter(([t, items]) => items.length > 1);
  console.log(`Titles appearing multiple times with different IDs: ${duplicateTitles.length}`);
  for (const [t, items] of duplicateTitles) {
    console.log(`\nTitle "${t}" appears ${items.length} times:`);
    items.forEach(it => {
      console.log(`  ID: ${it.id} | clicks=${it.statClicks} | cartAdds=${it.statCartAdds} | purchases=${it.statPurchases} | rev=${it.statRevenue}`);
    });
  }

  // Also check order stats per product ID vs productStats numbers
  console.log("\n=== COMPARING ORDERS METRICS VS PRODUCTSTATS ===");
  const orderAgg = {};
  for (const o of orders) {
    // Only non-cancelled orders? Or all orders?
    const isCancelled = o.status === "cancelled" || o.status === "refunded";
    const items = o.items || o.products || [];
    for (const it of items) {
      const pId = it.productId || it.id;
      if (!pId) continue;
      if (!orderAgg[pId]) {
        orderAgg[pId] = {
          ordersCount: 0,
          deliveredOrdersCount: 0,
          totalQty: 0,
          deliveredQty: 0,
          totalRev: 0,
          deliveredRev: 0,
        };
      }
      const qty = Number(it.quantity ?? it.qty ?? 1);
      const price = Number(it.price ?? 0);
      orderAgg[pId].ordersCount++;
      orderAgg[pId].totalQty += qty;
      orderAgg[pId].totalRev += price * qty;
      if (!isCancelled) {
        orderAgg[pId].deliveredOrdersCount++;
        orderAgg[pId].deliveredQty += qty;
        orderAgg[pId].deliveredRev += price * qty;
      }
    }
  }

  let totalOrderDeliveredRev = 0;
  let totalOrderDeliveredPurchases = 0;
  for (const agg of Object.values(orderAgg)) {
    totalOrderDeliveredRev += agg.deliveredRev;
    totalOrderDeliveredPurchases += agg.deliveredQty;
  }
  console.log(`Total from actual orders (delivered/valid): Qty/Purchases=${totalOrderDeliveredPurchases}, Revenue=${totalOrderDeliveredRev}`);

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
