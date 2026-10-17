import { getAdminDb } from '../src/firebaseAdmin.js';

async function inspectExistingOrders() {
  const db = getAdminDb();
  const snap = await db.collection('orders').get();
  console.log(`Total orders in Firestore: ${snap.size}`);

  let missingFieldStats = {
    title: 0,
    price: 0,
    cost: 0,
    image: 0,
    color: 0,
    size: 0,
    sku: 0,
    category: 0,
  };

  snap.forEach((doc) => {
    const data = doc.data();
    const items = data.items || [];
    items.forEach((item, idx) => {
      if (!item.title && !item.productName) missingFieldStats.title++;
      if (item.price == null) missingFieldStats.price++;
      if (item.cost == null) missingFieldStats.cost++;
      if (!item.image && !item.productImage && (!item.images || !item.images[0])) missingFieldStats.image++;
      if (!item.color) missingFieldStats.color++;
      if (!item.size) missingFieldStats.size++;
      if (!item.sku) missingFieldStats.sku++;
      if (!item.category) missingFieldStats.category++;
    });
  });

  console.log('Missing field counts in order items:', missingFieldStats);

  // Show a couple of sample order items
  snap.docs.slice(0, 3).forEach((doc) => {
    console.log(`\nOrder ID: ${doc.id}`);
    const data = doc.data();
    console.log('Items:', JSON.stringify(data.items, null, 2));
  });
}

inspectExistingOrders().catch(console.error);
