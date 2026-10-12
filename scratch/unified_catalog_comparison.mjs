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

  const catalog = new Map();

  function getOrCreate(id) {
    if (!catalog.has(id)) {
      catalog.set(id, {
        id,
        title: null,
        category: null,
        image: null,
        price: 0,
        cost: 0,
        // Order stats (delivered)
        deliveredOrdersCount: 0,
        deliveredUnitsSold: 0,
        deliveredRevenue: 0,
        // Order stats (all)
        allOrdersCount: 0,
        allUnitsSold: 0,
        allRevenue: 0,
        // Product stats collection metrics
        statClicks: 0,
        statViews: 0,
        statCartAdds: 0,
        statPurchases: 0,
        statRevenue: 0,
        statShareCount: 0,
        inProductStats: false,
        inOrders: false,
        inLogs: false,
        inLeads: false,
      });
    }
    return catalog.get(id);
  }

  // 1. Ingest productStats
  for (const s of stats) {
    const item = getOrCreate(s.id);
    item.inProductStats = true;
    item.statClicks = s.clicks || 0;
    item.statViews = s.views || 0;
    item.statCartAdds = s.cartAdds || 0;
    item.statPurchases = s.purchases || 0;
    item.statRevenue = s.revenue || 0;
    item.statShareCount = s.shareCount || 0;
  }

  // 2. Ingest logs (Deleted products, updated products, etc.)
  for (const l of logs) {
    const details = l.details || "";
    const m = details.match(/Permanently deleted product ["']?(.*?)["']? \(([a-zA-Z0-9_-]+)\)/i);
    if (m) {
      const title = m[1].trim();
      const id = m[2].trim();
      const item = getOrCreate(id);
      item.inLogs = true;
      if (!item.title) item.title = title;
    }
    // Also check other log patterns if ID is in details
    for (const [id, item] of catalog.entries()) {
      if (details.includes(id)) {
        item.inLogs = true;
      }
    }
  }

  // 3. Ingest Orders
  for (const o of orders) {
    const isCancelled = o.status === "cancelled" || o.status === "refunded";
    const items = o.items || o.products || [];
    for (const it of items) {
      const id = it.productId || it.id;
      if (!id) continue;
      const item = getOrCreate(id);
      item.inOrders = true;
      if (!item.title && (it.title || it.productName || it.name)) item.title = (it.title || it.productName || it.name).trim();
      if (!item.category && it.category) item.category = it.category.trim();
      if (!item.image && (it.image || it.productImage)) item.image = it.image || it.productImage;
      if (!item.price && it.price) item.price = Number(it.price) || 0;
      if (!item.cost && it.cost) item.cost = Number(it.cost) || 0;

      const qty = Number(it.quantity ?? it.qty ?? 1);
      const price = Number(it.price ?? 0);

      item.allOrdersCount++;
      item.allUnitsSold += qty;
      item.allRevenue += price * qty;

      if (!isCancelled) {
        item.deliveredOrdersCount++;
        item.deliveredUnitsSold += qty;
        item.deliveredRevenue += price * qty;
      }
    }
  }

  // 4. Ingest Leads
  for (const l of leads) {
    let id = l.productId;
    if (!id && l.id && l.id.includes("_")) {
      const parts = l.id.split("_");
      id = parts[parts.length - 1];
    }
    if (id) {
      const item = getOrCreate(id);
      item.inLeads = true;
      if (!item.title && (l.productTitle || l.productName || l.title)) item.title = (l.productTitle || l.productName || l.title).trim();
      if (!item.category && l.category) item.category = l.category.trim();
      if (!item.image && (l.productImage || l.image)) item.image = l.productImage || l.image;
      if (!item.price && l.price) item.price = Number(l.price) || 0;
    }
  }

  // Infer missing categories from titles
  for (const item of catalog.values()) {
    if (!item.category && item.title) {
      const t = item.title.toLowerCase();
      if (t.includes("blouse")) item.category = "Blouse";
      else if (t.includes("chemise")) item.category = "Chemise";
      else if (t.includes("pijama") || t.includes("pyjama")) item.category = "Pijama";
      else if (t.includes("dress")) item.category = "Dress";
      else if (t.includes("swimsuit")) item.category = "Swimsuit";
      else if (t.includes("set")) item.category = "Set";
      else if (t.includes("skirt")) item.category = "Skirt";
      else if (t.includes("bottom") || t.includes("pants") || t.includes("trousers")) item.category = "Bottoms";
      else if (t.includes("top")) item.category = "Top";
      else if (t.includes("hoodie")) item.category = "Hoodie";
      else item.category = "Other";
    } else if (!item.category) {
      item.category = "Uncategorized";
    }
  }

  console.log(`Total unique products found: ${catalog.size}`);
  console.log(`Products in productStats: ${Array.from(catalog.values()).filter(p => p.inProductStats).length}`);
  console.log(`Products in orders: ${Array.from(catalog.values()).filter(p => p.inOrders).length}`);
  console.log(`Products with known title: ${Array.from(catalog.values()).filter(p => p.title).length}`);

  // Let's inspect the discrepancy between productStats purchases/revenue vs Order purchases/revenue
  let statsTotalPurchases = 0, statsTotalRev = 0;
  let orderDeliveredUnits = 0, orderDeliveredRev = 0;
  let orderAllUnits = 0, orderAllRev = 0;

  for (const p of catalog.values()) {
    if (p.inProductStats) {
      statsTotalPurchases += p.statPurchases;
      statsTotalRev += p.statRevenue;
      orderDeliveredUnits += p.deliveredUnitsSold;
      orderDeliveredRev += p.deliveredRevenue;
      orderAllUnits += p.allUnitsSold;
      orderAllRev += p.allRevenue;
    }
  }

  console.log("\n=== METRICS COMPARISON FOR PRODUCTSTATS ITEMS ===");
  console.log(`productStats doc values: Purchases=${statsTotalPurchases}, Revenue=${statsTotalRev} EGP`);
  console.log(`Actual Orders (Delivered/Confirmed): Units=${orderDeliveredUnits}, Revenue=${orderDeliveredRev} EGP`);
  console.log(`Actual Orders (All incl Cancelled): Units=${orderAllUnits}, Revenue=${orderAllRev} EGP`);

  // Let's check products that have purchases in productStats but 0 in delivered orders
  const discrepancies = [];
  for (const p of catalog.values()) {
    if (p.inProductStats) {
      if (p.statPurchases !== p.deliveredUnitsSold || p.statRevenue !== p.deliveredRevenue) {
        discrepancies.push({
          id: p.id,
          title: p.title || p.id,
          statPurchases: p.statPurchases,
          deliveredUnits: p.deliveredUnitsSold,
          allUnits: p.allUnitsSold,
          statRevenue: p.statRevenue,
          deliveredRev: p.deliveredRevenue,
          allRev: p.allRevenue
        });
      }
    }
  }
  console.log(`\nProducts with discrepancy between productStats and actual delivered orders: ${discrepancies.length}`);
  console.log("Top 5 discrepancies:", JSON.stringify(discrepancies.slice(0, 5), null, 2));

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
