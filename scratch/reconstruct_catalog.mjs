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

  // See all unique keys across all stats docs
  const statKeys = new Set();
  stats.forEach(s => Object.keys(s).forEach(k => statKeys.add(k)));
  console.log("All unique keys in productStats:", Array.from(statKeys));

  // Build unified catalog
  const catalog = {};
  for (const s of stats) {
    catalog[s.id] = {
      id: s.id,
      title: s.title || null,
      name: s.name || null,
      category: s.category || null,
      image: s.image || null,
      price: s.price || null,
      cost: s.cost || null,
      stats: { ...s },
      sources: []
    };
  }

  // 1. Scan orders
  for (const o of orders) {
    const items = o.items || o.products || [];
    for (const item of items) {
      const pId = item.productId || item.id;
      if (pId && catalog[pId]) {
        const c = catalog[pId];
        if (!c.sources.includes("orders")) c.sources.push("orders");
        if (!c.title && (item.title || item.productName || item.name)) c.title = item.title || item.productName || item.name;
        if (!c.category && item.category) c.category = item.category;
        if (!c.image && (item.image || item.productImage)) c.image = item.image || item.productImage;
        if (!c.price && item.price) c.price = item.price;
        if (!c.cost && item.cost) c.cost = item.cost;
      }
    }
  }

  // 2. Scan leads
  for (const l of leads) {
    // leads can have id like `${email}_${productId}` or l.productId or l.items
    let pId = l.productId;
    if (!pId && l.id && l.id.includes("_")) {
      const parts = l.id.split("_");
      pId = parts[parts.length - 1];
    }
    if (pId && catalog[pId]) {
      const c = catalog[pId];
      if (!c.sources.includes("leads")) c.sources.push("leads");
      if (!c.title && (l.productTitle || l.productName || l.title)) c.title = l.productTitle || l.productName || l.title;
      if (!c.category && l.category) c.category = l.category;
      if (!c.image && (l.productImage || l.image)) c.image = l.productImage || l.image;
      if (!c.price && l.price) c.price = l.price;
    }
    const items = l.items || l.cartItems || [];
    for (const item of items) {
      const ipId = item.productId || item.id;
      if (ipId && catalog[ipId]) {
        const c = catalog[ipId];
        if (!c.sources.includes("leads")) c.sources.push("leads");
        if (!c.title && (item.title || item.productName || item.name)) c.title = item.title || item.productName || item.name;
        if (!c.category && item.category) c.category = item.category;
        if (!c.image && (item.image || item.productImage)) c.image = item.image || item.productImage;
        if (!c.price && item.price) c.price = item.price;
      }
    }
  }

  // 3. Scan logs
  for (const log of logs) {
    const details = log.details || "";
    for (const [id, c] of Object.entries(catalog)) {
      if (details.includes(id)) {
        if (!c.sources.includes("logs")) c.sources.push("logs");
        if (!c.title) {
          const mDelete = details.match(/deleted product ["']?(.*?)["']? \(/i);
          if (mDelete) c.title = mDelete[1];
          const mUpdate = details.match(/updated product:?\s*["']?(.*?)["']?(?:\s*\(|$)/i);
          if (mUpdate) c.title = mUpdate[1];
          const mAdd = details.match(/added new product:?\s*["']?(.*?)["']?(?:\s*\(|$)/i);
          if (mAdd) c.title = mAdd[1];
        }
      }
    }
  }

  let haveTitle = 0, noTitle = 0;
  const noTitleList = [];
  for (const c of Object.values(catalog)) {
    if (c.title) haveTitle++;
    else {
      noTitle++;
      noTitleList.push(c);
    }
  }

  console.log(`\nCatalog status: Total=${stats.length}, With Title=${haveTitle}, Without Title=${noTitle}`);
  console.log("Without title sample:", JSON.stringify(noTitleList.slice(0, 10), null, 2));

  // For products with title, check categories
  const categoryCounts = {};
  for (const c of Object.values(catalog)) {
    if (c.title) {
      // If category is missing, can we infer category from title (e.g. "Blouse #19" -> "Blouse" / "Chemise #12" -> "Chemise")?
      let cat = c.category;
      if (!cat) {
        if (/^blouse/i.test(c.title)) cat = "Blouse";
        else if (/^chemise/i.test(c.title)) cat = "Chemise";
        else if (/^pijama|^pyjama/i.test(c.title)) cat = "Pijama";
        else if (/^dress/i.test(c.title)) cat = "Dress";
        else if (/^swimsuit/i.test(c.title)) cat = "Swimsuit";
        else if (/^set/i.test(c.title)) cat = "Set";
        else if (/^skirt/i.test(c.title)) cat = "Skirt";
        else if (/^pants|^trousers/i.test(c.title)) cat = "Pants";
        else if (/^top/i.test(c.title)) cat = "Top";
        else if (/^hoodie/i.test(c.title)) cat = "Hoodie";
        else cat = "Uncategorized";
      }
      categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
    }
  }
  console.log("\nInferred/resolved categories:", categoryCounts);

  // Now, why do 70 products have NO title? Where did they come from?
  // Let's check when/how productStats are populated!
  console.log("\nInspecting products without title...");
  for (const item of noTitleList.slice(0, 5)) {
    console.log(`ID: ${item.id}, stats:`, item.stats);
  }

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
