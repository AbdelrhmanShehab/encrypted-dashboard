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
  console.log("Checking Firestore collections...");
  
  // 1. productStats
  const statsSnap = await getDocs(collection(db, "productStats"));
  console.log(`productStats count: ${statsSnap.size}`);
  const stats = [];
  statsSnap.forEach(d => stats.push({ id: d.id, ...d.data() }));

  // 2. products
  const productsSnap = await getDocs(collection(db, "products"));
  console.log(`products count: ${productsSnap.size}`);
  const products = [];
  productsSnap.forEach(d => products.push({ id: d.id, ...d.data() }));

  // 3. orders
  const ordersSnap = await getDocs(collection(db, "orders"));
  console.log(`orders count: ${ordersSnap.size}`);
  
  // 4. activity_logs
  const logsSnap = await getDocs(collection(db, "activity_logs"));
  console.log(`activity_logs count: ${logsSnap.size}`);

  // 5. leads
  const leadsSnap = await getDocs(collection(db, "leads"));
  console.log(`leads count: ${leadsSnap.size}`);

  // 6. offers
  const offersSnap = await getDocs(collection(db, "offers"));
  console.log(`offers count: ${offersSnap.size}`);

  // Let's sample productStats
  console.log("\nSample productStats (first 5):", JSON.stringify(stats.slice(0, 5), null, 2));
  
  // Let's see how many stats IDs exist in products
  const productIds = new Set(products.map(p => p.id));
  const matched = stats.filter(s => productIds.has(s.id));
  console.log(`\nStats matching existing products: ${matched.length} / ${stats.length}`);
  console.log(`Stats missing from products (deleted): ${stats.length - matched.length}`);

  // Let's inspect where missing product data could be found
  const missingIds = new Set(stats.filter(s => !productIds.has(s.id)).map(s => s.id));
  console.log(`Sample missing IDs:`, Array.from(missingIds).slice(0, 5));

  // Check orders for missing IDs
  const foundInOrders = new Map();
  ordersSnap.forEach(d => {
    const order = d.data();
    const items = order.items || order.products || [];
    items.forEach(item => {
      const pId = item.productId || item.id;
      if (pId && missingIds.has(pId) && !foundInOrders.has(pId)) {
        foundInOrders.set(pId, {
          title: item.title || item.productName || item.name,
          category: item.category,
          image: item.image || item.productImage || (item.images && item.images[0]),
          price: item.price,
          sampleItem: item
        });
      }
    });
  });
  console.log(`Missing products found in orders: ${foundInOrders.size} / ${missingIds.size}`);

  // Check activity_logs for missing IDs
  const foundInLogs = new Map();
  logsSnap.forEach(d => {
    const log = d.data();
    const text = JSON.stringify(log);
    for (const id of missingIds) {
      if (text.includes(id) && !foundInLogs.has(id)) {
        foundInLogs.set(id, log);
      }
    }
  });
  console.log(`Missing products mentioned in activity_logs: ${foundInLogs.size} / ${missingIds.size}`);

  // Check leads for missing IDs
  const foundInLeads = new Map();
  leadsSnap.forEach(d => {
    const lead = d.data();
    const items = lead.items || lead.cartItems || lead.products || [];
    items.forEach(item => {
      const pId = item.productId || item.id;
      if (pId && missingIds.has(pId) && !foundInLeads.has(pId)) {
        foundInLeads.set(pId, item);
      }
    });
    if (lead.productId && missingIds.has(lead.productId) && !foundInLeads.has(lead.productId)) {
      foundInLeads.set(lead.productId, lead);
    }
  });
  console.log(`Missing products found in leads: ${foundInLeads.size} / ${missingIds.size}`);
}

main().catch(console.error);
