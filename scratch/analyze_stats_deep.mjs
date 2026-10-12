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
  console.log("Loading all collections...");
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

  console.log(`Loaded: stats=${stats.length}, orders=${orders.length}, leads=${leads.length}, logs=${logs.length}`);

  // 1. Analyze stats fields and totals
  let totalClicks = 0, totalViews = 0, totalCartAdds = 0, totalPurchases = 0, totalRevenue = 0;
  for (const s of stats) {
    totalClicks += s.clicks || 0;
    totalViews += s.views || 0;
    totalCartAdds += s.cartAdds || 0;
    totalPurchases += s.purchases || 0;
    totalRevenue += s.revenue || 0;
  }
  console.log(`Stats totals: clicks=${totalClicks}, views=${totalViews}, cartAdds=${totalCartAdds}, purchases=${totalPurchases}, revenue=${totalRevenue}`);

  // 2. Check orders structure and calculate product metrics from orders
  console.log("\nSample order structure:", JSON.stringify({
    id: orders[0]?.id,
    status: orders[0]?.status,
    total: orders[0]?.total,
    items: orders[0]?.items || orders[0]?.products,
    createdAt: orders[0]?.createdAt
  }, null, 2));

  // Count orders per status
  const statusCounts = {};
  for (const o of orders) {
    statusCounts[o.status] = (statusCounts[o.status] || 0) + 1;
  }
  console.log("\nOrder status counts:", statusCounts);

  // Group orders items by product ID
  const orderProductMetrics = {};
  for (const o of orders) {
    const items = o.items || o.products || [];
    // Check if order is cancelled or valid
    for (const item of items) {
      const pId = item.productId || item.id;
      if (!pId) continue;
      if (!orderProductMetrics[pId]) {
        orderProductMetrics[pId] = {
          titles: new Set(),
          categories: new Set(),
          images: new Set(),
          prices: new Set(),
          totalPurchasesAllStatuses: 0,
          totalQtyAllStatuses: 0,
          totalRevenueAllStatuses: 0,
          totalPurchasesDeliveredConfirmed: 0,
          totalQtyDeliveredConfirmed: 0,
          totalRevenueDeliveredConfirmed: 0,
          orderStatuses: {},
          sampleItem: null
        };
      }
      const m = orderProductMetrics[pId];
      if (item.title || item.productName || item.name) m.titles.add(item.title || item.productName || item.name);
      if (item.category) m.categories.add(item.category);
      if (item.image || item.productImage) m.images.add(item.image || item.productImage);
      if (item.price) m.prices.add(item.price);
      if (!m.sampleItem) m.sampleItem = item;

      const qty = Number(item.quantity ?? item.qty ?? 1);
      const price = Number(item.price ?? 0);
      const lineRev = price * qty;

      m.totalPurchasesAllStatuses += 1;
      m.totalQtyAllStatuses += qty;
      m.totalRevenueAllStatuses += lineRev;
      m.orderStatuses[o.status] = (m.orderStatuses[o.status] || 0) + qty;

      if (o.status !== "cancelled" && o.status !== "refunded") {
        m.totalPurchasesDeliveredConfirmed += 1;
        m.totalQtyDeliveredConfirmed += qty;
        m.totalRevenueDeliveredConfirmed += lineRev;
      }
    }
  }

  // 3. Inspect leads for product info and metrics
  const leadProductMetrics = {};
  console.log("\nSample lead structure:", JSON.stringify({
    id: leads[0]?.id,
    status: leads[0]?.status,
    productTitle: leads[0]?.productTitle,
    items: leads[0]?.items,
    data: leads[0]
  }, null, 2));

  for (const l of leads) {
    const pId = l.productId || (l.items && l.items[0] && (l.items[0].productId || l.items[0].id));
    if (pId) {
      if (!leadProductMetrics[pId]) {
        leadProductMetrics[pId] = { count: 0, titles: new Set(), images: new Set(), categories: new Set() };
      }
      leadProductMetrics[pId].count++;
      const t = l.productTitle || l.productName || (l.items && l.items[0] && (l.items[0].title || l.items[0].name));
      if (t) leadProductMetrics[pId].titles.add(t);
      const img = l.productImage || (l.items && l.items[0] && (l.items[0].image || l.items[0].productImage));
      if (img) leadProductMetrics[pId].images.add(img);
      const cat = l.category || (l.items && l.items[0] && l.items[0].category);
      if (cat) leadProductMetrics[pId].categories.add(cat);
    }
  }

  // 4. Inspect activity_logs
  console.log("\nSample activity_logs with product actions:");
  const sampleProductLogs = logs.filter(l => (l.action && l.action.toLowerCase().includes("product")) || JSON.stringify(l).includes("product")).slice(0, 5);
  console.log(JSON.stringify(sampleProductLogs, null, 2));

  // 5. Cross-check stats vs order metrics
  console.log("\nCross-check comparison for top 10 stats products by revenue:");
  const sortedStats = [...stats].sort((a, b) => (b.revenue || 0) - (a.revenue || 0));
  for (const s of sortedStats.slice(0, 10)) {
    const om = orderProductMetrics[s.id];
    console.log(`Product ${s.id}:`);
    console.log(`  Stat doc: revenue=${s.revenue}, purchases=${s.purchases}, cartAdds=${s.cartAdds}, clicks=${s.clicks}, views=${s.views}`);
    if (om) {
      console.log(`  From Orders: titles=${Array.from(om.titles).join(" | ")}, categories=${Array.from(om.categories).join(", ")}`);
      console.log(`  Order non-cancelled: revenue=${om.totalRevenueDeliveredConfirmed}, qty=${om.totalQtyDeliveredConfirmed}, ordersCount=${om.totalPurchasesDeliveredConfirmed}`);
      console.log(`  Order all statuses: revenue=${om.totalRevenueAllStatuses}, qty=${om.totalQtyAllStatuses}, ordersCount=${om.totalPurchasesAllStatuses}`);
      console.log(`  Order status breakdown:`, om.orderStatuses);
    } else {
      console.log(`  NOT FOUND IN ORDERS!`);
      // check leads
      if (leadProductMetrics[s.id]) {
        console.log(`  Found in leads: count=${leadProductMetrics[s.id].count}, titles=${Array.from(leadProductMetrics[s.id].titles).join(" | ")}`);
      }
    }
  }

  // Check how many of the 173 stats can be reconstructed
  let reconstructedCount = 0;
  let missingAnyInfo = [];
  for (const s of stats) {
    const om = orderProductMetrics[s.id];
    const lm = leadProductMetrics[s.id];
    const title = (om && om.titles.size > 0 && Array.from(om.titles)[0]) || (lm && lm.titles.size > 0 && Array.from(lm.titles)[0]);
    if (title) reconstructedCount++;
    else missingAnyInfo.push(s.id);
  }
  console.log(`\nReconstructed products with titles: ${reconstructedCount} / ${stats.length}`);
  console.log(`Missing titles count: ${missingAnyInfo.length}`);
  if (missingAnyInfo.length > 0) {
    console.log(`IDs missing titles:`, missingAnyInfo);
  }

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
