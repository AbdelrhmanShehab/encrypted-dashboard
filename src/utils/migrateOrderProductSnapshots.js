/**
 * Safe Historical Order Snapshot Migration
 * 
 * Backfills missing historical snapshot fields on existing order items:
 * - Reads existing product metadata if product still exists
 * - Populates: title, productName, image, productImage, price, cost, variantId, color, size, variant, sku, category, qty, quantity
 * - PRESERVES: original order price, quantities, returnedQty, order totals, status, payment, and stock
 * - If product was already deleted and data is missing: logs UNRECOVERABLE HISTORICAL FIELD
 */

export async function migrateOrderProductSnapshots(db) {
  const stats = {
    totalOrdersScanned: 0,
    ordersMigrated: 0,
    itemsMigrated: 0,
    unrecoverableRecords: [],
    skippedAlreadyComplete: 0,
  };

  const ordersSnap = await db.collection('orders').get();
  stats.totalOrdersScanned = ordersSnap.size;

  // Cache fetched products to minimize reads
  const productCache = {};

  for (const doc of ordersSnap.docs) {
    const orderData = doc.data();
    const orderId = doc.id;
    const items = orderData.items || [];
    let orderNeedsUpdate = false;
    const updatedItems = [];

    for (let i = 0; i < items.length; i++) {
      const item = { ...items[i] };
      const missingFields = [];

      if (!item.title && !item.productName) missingFields.push('title/productName');
      if (item.cost == null) missingFields.push('cost');
      if (!item.image && !item.productImage && (!item.images || !item.images[0])) missingFields.push('image');
      if (!item.color && !item.size && !item.variant) missingFields.push('variant_details');
      if (!item.sku) missingFields.push('sku');
      if (!item.category) missingFields.push('category');

      // If item is missing historical fields, attempt backfill from catalog product
      if (missingFields.length > 0 && item.productId && !item.productId.startsWith('manual_')) {
        let productData = null;
        if (productCache[item.productId] !== undefined) {
          productData = productCache[item.productId];
        } else {
          const pSnap = await db.collection('products').doc(item.productId).get();
          if (pSnap.exists) {
            productData = pSnap.data();
            productCache[item.productId] = productData;
          } else {
            productCache[item.productId] = null; // Mark as deleted
          }
        }

        if (productData) {
          const variants = productData.variants || [];
          const matchedVariant = variants.find(
            (v) => v.id === item.variantId || (!item.variantId && variants.length === 1)
          );

          // Populate authoritative snapshot data
          const title = item.title || item.productName || productData.title || 'Product';
          const image = item.image || item.productImage || matchedVariant?.image || productData.images?.[0] || '';
          const color = item.color || matchedVariant?.color || '';
          const size = item.size || matchedVariant?.size || '';
          const variantDesc = item.variant || matchedVariant?.name || [color, size].filter(Boolean).join(' / ') || '';
          const sku = item.sku || matchedVariant?.sku || productData.sku || '';
          const category = item.category || productData.category || '';
          const cost = item.cost != null
            ? Number(item.cost)
            : (matchedVariant?.cost != null ? Number(matchedVariant.cost) : Number(productData.cost) || 0);

          item.title = title;
          item.productName = title;
          item.image = image;
          item.productImage = image;
          item.color = color;
          item.size = size;
          item.variant = variantDesc;
          item.sku = sku;
          item.category = category;
          item.cost = cost;

          // Standardize quantities & aliases without modifying values
          item.qty = Number(item.qty) || Number(item.quantity) || 1;
          item.quantity = item.qty;
          item.returnedQty = Number(item.returnedQty) || 0;

          // Guarantee price is NEVER overwritten
          item.price = Number(item.price) || 0;

          orderNeedsUpdate = true;
          stats.itemsMigrated++;
        } else {
          // Product was permanently deleted and cannot be read
          const unrecoverableForThisItem = [];
          if (!item.title && !item.productName) unrecoverableForThisItem.push('title');
          if (item.cost == null) unrecoverableForThisItem.push('cost');
          if (!item.image && !item.productImage) unrecoverableForThisItem.push('image');
          if (!item.sku) unrecoverableForThisItem.push('sku');

          if (unrecoverableForThisItem.length > 0) {
            stats.unrecoverableRecords.push({
              orderId,
              productId: item.productId,
              variantId: item.variantId || 'unknown',
              missingFields: unrecoverableForThisItem,
            });
          }

          // Populate safe aliases from whatever the item already contains
          item.title = item.title || item.productName || 'Historical Item';
          item.productName = item.title;
          item.image = item.image || item.productImage || '';
          item.productImage = item.image;
          item.qty = Number(item.qty) || Number(item.quantity) || 1;
          item.quantity = item.qty;
          item.returnedQty = Number(item.returnedQty) || 0;
          item.price = Number(item.price) || 0;
          if (item.cost != null) item.cost = Number(item.cost);
        }
      } else {
        // Standardize aliases for already complete or manual items
        item.productName = item.productName || item.title || 'Item';
        item.title = item.title || item.productName;
        item.productImage = item.productImage || item.image || '';
        item.image = item.image || item.productImage;
        item.quantity = item.quantity || item.qty || 1;
        item.qty = item.qty || item.quantity;
        item.returnedQty = Number(item.returnedQty) || 0;
        item.price = Number(item.price) || 0;
        if (item.cost != null) item.cost = Number(item.cost);
      }

      updatedItems.push(item);
    }

    if (orderNeedsUpdate) {
      // ONLY update the items array. Never alter totals, status, payment, stock, or dates.
      await db.collection('orders').doc(orderId).update({
        items: updatedItems,
        migratedAt: new Date(),
      });
      stats.ordersMigrated++;
    } else {
      stats.skippedAlreadyComplete++;
    }
  }

  return stats;
}
