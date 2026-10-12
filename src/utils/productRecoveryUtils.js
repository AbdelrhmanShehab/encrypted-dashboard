import {
    collection,
    getDocs,
    doc,
    setDoc,
    addDoc,
    serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebaseConfig.js";

/**
 * Normalizes title for deduplication & category matching.
 */
export function normalizeTitle(t) {
    if (!t) return "";
    return String(t).trim().toLowerCase();
}

/**
 * Infers category from a title if category is missing or generic.
 */
export function inferCategory(title, currentCategory) {
    if (currentCategory && currentCategory !== "Uncategorized" && currentCategory !== "Other") {
        // Standardize common categories
        const c = currentCategory.trim();
        const lower = c.toLowerCase();
        if (lower.startsWith("blouse")) return "Blouse";
        if (lower.startsWith("chemise")) return "Chemise";
        if (lower.startsWith("set")) return "Set";
        if (lower.startsWith("pijama") || lower.startsWith("pyjama")) return "Pijama";
        if (lower.startsWith("swimsuit")) return "Swimsuit";
        if (lower.startsWith("top")) return "Top";
        if (lower.startsWith("bottom") || lower.startsWith("pant")) return "Bottoms";
        if (lower.startsWith("dress")) return "Dress";
        return c.charAt(0).toUpperCase() + c.slice(1);
    }

    if (!title) return "Uncategorized";
    const t = title.toLowerCase();
    if (t.includes("blouse")) return "Blouse";
    if (t.includes("chemise")) return "Chemise";
    if (t.includes("pijama") || t.includes("pyjama")) return "Pijama";
    if (t.includes("dress")) return "Dress";
    if (t.includes("swimsuit")) return "Swimsuit";
    if (t.includes("set")) return "Set";
    if (t.includes("skirt")) return "Skirt";
    if (t.includes("bottom") || t.includes("pants") || t.includes("trousers")) return "Bottoms";
    if (t.includes("top")) return "Top";
    if (t.includes("hoodie")) return "Hoodie";
    if (t.includes("jacket")) return "Jacket";

    return "Uncategorized";
}

/**
 * Reconstructs complete product catalog and reconciles stats with orders, logs, and leads.
 */
export async function fetchReconstructedProductCatalog() {
    try {
        const [
            productsSnap,
            archivedSnap,
            statsSnap,
            ordersSnap,
            leadsSnap,
            logsSnap
        ] = await Promise.all([
            getDocs(collection(db, "products")),
            getDocs(collection(db, "archived_products")).catch(() => ({ docs: [] })),
            getDocs(collection(db, "productStats")),
            getDocs(collection(db, "orders")),
            getDocs(collection(db, "leads")),
            getDocs(collection(db, "activity_logs")),
        ]);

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
                    variants: [],
                    status: "active",
                    isArchived: false,
                    source: "stats_only",
                    // Raw stats collection counters
                    rawClicks: 0,
                    rawViews: 0,
                    rawCartAdds: 0,
                    rawPurchases: 0,
                    rawRevenue: 0,
                    rawShareCount: 0,
                    // Reconciled orders metrics
                    deliveredPurchases: 0,
                    deliveredRevenue: 0,
                    deliveredOrdersCount: 0,
                    allPurchases: 0,
                    allRevenue: 0,
                    allOrdersCount: 0,
                    cancelledPurchases: 0,
                    cancelledRevenue: 0,
                    associatedIds: [id],
                });
            }
            return catalog.get(id);
        }

        // 1. Process active products
        productsSnap.docs.forEach((d) => {
            const data = d.data();
            const item = getOrCreate(d.id);
            item.title = data.title || null;
            item.category = data.category || null;
            item.image = (data.images || [])[0] || data.image || null;
            item.price = Number(data.price || 0);
            item.cost = Number(data.cost || 0);
            item.variants = data.variants || [];
            item.status = data.isArchived ? "archived" : "active";
            item.isArchived = !!data.isArchived;
            item.source = "products";
        });

        // 2. Process archived products collection (if any previously saved)
        archivedSnap.docs.forEach((d) => {
            const data = d.data();
            const item = getOrCreate(d.id);
            if (!item.title && data.title) item.title = data.title;
            if (!item.category && data.category) item.category = data.category;
            if (!item.image && (data.image || (data.images && data.images[0]))) {
                item.image = data.image || data.images[0];
            }
            if (!item.price && data.price) item.price = Number(data.price || 0);
            if (!item.cost && data.cost) item.cost = Number(data.cost || 0);
            item.isArchived = true;
            item.status = "archived";
            item.source = "archived_collection";
        });

        // 3. Process productStats documents
        statsSnap.docs.forEach((d) => {
            const s = d.data();
            const item = getOrCreate(d.id);
            item.rawClicks = Number(s.clicks || 0);
            item.rawViews = Number(s.views || 0);
            item.rawCartAdds = Number(s.cartAdds || 0);
            item.rawPurchases = Number(s.purchases || 0);
            item.rawRevenue = Number(s.revenue || 0);
            item.rawShareCount = Number(s.shareCount || 0);
        });

        // 4. Recover product metadata from deletion & update logs
        logsSnap.docs.forEach((d) => {
            const log = d.data();
            const details = log.details || "";

            // Matches: Permanently deleted product "Title" (id)
            const mDelete = details.match(/Permanently deleted product ["']?(.*?)["']? \(([a-zA-Z0-9_-]+)\)/i);
            if (mDelete) {
                const title = mDelete[1].trim();
                const pId = mDelete[2].trim();
                const item = getOrCreate(pId);
                if (!item.title) item.title = title;
                item.source = "activity_logs";
                item.isArchived = true;
            }

            // Matches: Archived product ID
            const mArch = details.match(/Archived product ([a-zA-Z0-9_-]+)/i);
            if (mArch) {
                const pId = mArch[1].trim();
                const item = getOrCreate(pId);
                item.isArchived = true;
            }
        });

        // 5. Recover product metadata & compute authoritative sales metrics from orders
        ordersSnap.docs.forEach((d) => {
            const order = d.data();
            const isCancelled = order.status === "cancelled" || order.status === "refunded";
            const items = order.items || order.products || [];

            for (const it of items) {
                const pId = it.productId || it.id;
                if (!pId) continue;

                const item = getOrCreate(pId);
                if (!item.title && (it.title || it.productName || it.name)) {
                    item.title = (it.title || it.productName || it.name).trim();
                }
                if (!item.category && it.category) {
                    item.category = it.category.trim();
                }
                if (!item.image && (it.image || it.productImage)) {
                    item.image = it.image || it.productImage;
                }
                if (!item.price && it.price) {
                    item.price = Number(it.price || 0);
                }
                if (!item.cost && it.cost) {
                    item.cost = Number(it.cost || 0);
                }

                const qty = Number(it.quantity ?? it.qty ?? 1);
                const price = Number(it.price ?? 0);
                const lineTotal = price * qty;

                item.allPurchases += qty;
                item.allRevenue += lineTotal;
                item.allOrdersCount += 1;

                if (!isCancelled) {
                    item.deliveredPurchases += qty;
                    item.deliveredRevenue += lineTotal;
                    item.deliveredOrdersCount += 1;
                } else {
                    item.cancelledPurchases += qty;
                    item.cancelledRevenue += lineTotal;
                }
            }
        });

        // 6. Recover missing metadata from leads
        leadsSnap.docs.forEach((d) => {
            const lead = d.data();
            let pId = lead.productId;
            if (!pId && d.id && d.id.includes("_")) {
                const parts = d.id.split("_");
                pId = parts[parts.length - 1];
            }
            if (pId && catalog.has(pId)) {
                const item = catalog.get(pId);
                if (!item.title && (lead.productTitle || lead.productName || lead.title)) {
                    item.title = (lead.productTitle || lead.productName || lead.title).trim();
                }
                if (!item.category && lead.category) {
                    item.category = lead.category.trim();
                }
                if (!item.image && (lead.productImage || lead.image)) {
                    item.image = lead.productImage || lead.image;
                }
                if (!item.price && lead.price) {
                    item.price = Number(lead.price || 0);
                }
            }
        });

        // 7. Post-processing: infer categories, fallback titles, resolve status
        const result = Array.from(catalog.values()).map((p) => {
            const resolvedTitle = p.title || (p.rawClicks > 0 || p.deliveredPurchases > 0 ? `Product #${p.id.slice(0, 6)}` : p.id);
            const resolvedCategory = inferCategory(resolvedTitle, p.category);

            // Reconcile status: if not in active products collection, it is archived / deleted historical product
            const isCurrentlyActive = productsSnap.docs.some((d) => d.id === p.id && !d.data().isArchived);
            const statusLabel = isCurrentlyActive ? "Active" : (p.isArchived ? "Archived" : "Recovered");

            return {
                ...p,
                title: resolvedTitle,
                category: resolvedCategory,
                statusLabel,
                isArchived: !isCurrentlyActive,
            };
        });

        return result;
    } catch (err) {
        console.error("fetchReconstructedProductCatalog error:", err);
        throw err;
    }
}

/**
 * Deduplicates and groups items with the same product title.
 * Aggregates clicks, cart adds, purchases, and revenue.
 */
export function deduplicateCatalogByName(catalogItems) {
    const groups = new Map();

    for (const item of catalogItems) {
        const key = normalizeTitle(item.title);
        if (!groups.has(key)) {
            groups.set(key, {
                ...item,
                associatedIds: [item.id],
                hasDuplicates: false,
            });
        } else {
            const existing = groups.get(key);
            existing.hasDuplicates = true;
            if (!existing.associatedIds.includes(item.id)) {
                existing.associatedIds.push(item.id);
            }
            // Prefer non-null images & prices
            if (!existing.image && item.image) existing.image = item.image;
            if (!existing.price && item.price) existing.price = item.price;
            if (existing.category === "Uncategorized" && item.category !== "Uncategorized") {
                existing.category = item.category;
            }

            // Sum engagement counters
            existing.rawClicks += item.rawClicks;
            existing.rawViews += item.rawViews;
            existing.rawCartAdds += item.rawCartAdds;
            existing.rawPurchases += item.rawPurchases;
            existing.rawRevenue += item.rawRevenue;
            existing.rawShareCount += item.rawShareCount;

            // Sum order metrics
            existing.deliveredPurchases += item.deliveredPurchases;
            existing.deliveredRevenue += item.deliveredRevenue;
            existing.deliveredOrdersCount += item.deliveredOrdersCount;
            existing.allPurchases += item.allPurchases;
            existing.allRevenue += item.allRevenue;
            existing.allOrdersCount += item.allOrdersCount;
            existing.cancelledPurchases += item.cancelledPurchases;
            existing.cancelledRevenue += item.cancelledRevenue;
        }
    }

    return Array.from(groups.values());
}

/**
 * Bulk archives recovered products into Firestore (archived_products collection)
 * and logs the action for permanent safe preservation.
 */
export async function archiveRecoveredProductsBulk(productsToArchive, user = null) {
    if (!Array.isArray(productsToArchive) || productsToArchive.length === 0) {
        return { success: false, count: 0, message: "No products to archive" };
    }

    let archivedCount = 0;
    const now = new Date();

    for (const p of productsToArchive) {
        try {
            const docRef = doc(db, "archived_products", p.id);
            await setDoc(docRef, {
                id: p.id,
                title: p.title || "Archived Product",
                category: p.category || "Uncategorized",
                images: p.image ? [p.image] : [],
                price: Number(p.price || 0),
                cost: Number(p.cost || 0),
                isArchived: true,
                status: "archived",
                archivedAt: now,
                archivedBy: user?.email || "Admin",
                statsSnapshot: {
                    clicks: p.rawClicks || 0,
                    cartAdds: p.rawCartAdds || 0,
                    deliveredPurchases: p.deliveredPurchases || 0,
                    deliveredRevenue: p.deliveredRevenue || 0,
                    allPurchases: p.allPurchases || 0,
                    allRevenue: p.allRevenue || 0,
                },
                metadata: {
                    recoveredFrom: p.source,
                    restoredAt: now,
                }
            }, { merge: true });

            archivedCount++;
        } catch (err) {
            console.error(`Failed to archive product ${p.id}:`, err);
        }
    }

    // Add activity log
    try {
        await addDoc(collection(db, "activity_logs"), {
            action: "Archived Products Bulk",
            details: `Archived ${archivedCount} recovered products for permanent safe storage and future analytics use`,
            user: {
                uid: user?.uid || "admin",
                email: user?.email || "admin@store.com",
                name: user?.displayName || user?.name || "Admin",
            },
            timestamp: serverTimestamp(),
            count: archivedCount,
        });
    } catch (logErr) {
        console.warn("Failed to write activity log for bulk archive:", logErr);
    }

    return {
        success: true,
        count: archivedCount,
        message: `Successfully archived ${archivedCount} products for later use.`,
    };
}
