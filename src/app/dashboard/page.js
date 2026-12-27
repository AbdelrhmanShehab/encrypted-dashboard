"use client";
import useDashboardData from "../../hooks/useDashboardData";

import { useEffect, useMemo, memo, useState } from "react";
import { useRouter } from "next/navigation";
import { collection, query, where, orderBy, limit, getCountFromServer } from "firebase/firestore";
import { useCollection } from "react-firebase-hooks/firestore";
import { db } from "../../firebaseConfig";
import { useAuth } from "../../context/AuthContext";
import Link from "next/link";
import Image from "next/image";
import { formatDistanceToNow } from "date-fns";
import { calculateRevenue, REVENUE_MODES } from "../../utils/revenueUtils";

import RoleGuard from "../../components/RoleGuard";
import InfoTip from "../../components/InfoTip";
import { useClock } from "../../hooks/useClock";
import { isActiveCart, timestampMs, buildPurchaseIndex } from "../../utils/storeOperations";
import ArchiveTrackingButton from "../../components/ArchiveTrackingButton";

export default function DashboardPage() {
  return (
    <RoleGuard allowedRoles={["admin", "worker"]}>
      <DashboardContent />
    </RoleGuard>
  );
}

function DashboardContent() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const now = useClock();
  const [trackingData, , trackingError] = useDashboardData("/api/dashboard-data/tracking", { interval: 120000 });
  const tracking = trackingData?.docs[0];
  const cartsResetAt = timestampMs(tracking?.data()?.cartsResetAt);
  const [showLowStockModal, setShowLowStockModal] = useState(false);

  // KPI counts fetched via aggregation (cheap single reads)
  const [totalProducts, setTotalProducts] = useState(0);
  const [totalOrders, setTotalOrders] = useState(0);

  /* ---------------- AUTH GUARD ---------------- */
  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login");
    }
  }, [user, loading, router]);

  /* ---------------- FETCH COUNTS (aggregation - very cheap) ---------------- */
  useEffect(() => {
    if (!user) return;
    const fetchCounts = async () => {
      try {
        const [prodSnap, ordSnap] = await Promise.all([
          getCountFromServer(query(collection(db, "products"), where("status", "==", "active"))),
          getCountFromServer(collection(db, "orders")),
        ]);
        setTotalProducts(prodSnap.data().count);
        setTotalOrders(ordSnap.data().count);
      } catch (err) {
        console.error("Count fetch error:", err);
      }
    };
    fetchCounts();
  }, [user]);

  /* ---------------- FIRESTORE QUERIES (limited) ---------------- */
  const recentProductsQuery = query(
    collection(db, "products"),
    where("status", "==", "active"),
    orderBy("createdAt", "desc"),
    limit(5)
  );

  const recentOrdersQuery = query(
    collection(db, "orders"),
    orderBy("createdAt", "desc"),
    limit(5)
  );

  // Fetch all orders for revenue + low stock KPIs
  const ordersForMetricsQuery = query(
    collection(db, "orders"),
    orderBy("createdAt", "desc")
  );

  const productsForMetricsQuery = query(
    collection(db, "products"),
    orderBy("createdAt", "desc")
  );

  const [recentProductsSnap] = useCollection(recentProductsQuery);
  const [recentOrdersSnap] = useCollection(recentOrdersQuery);
  const [ordersSnap] = useCollection(ordersForMetricsQuery);
  const [productsSnap] = useCollection(productsForMetricsQuery);
  const [liveSnap, , liveError] = useDashboardData("/api/dashboard-data/presence", { interval: 30000 });
  const [leadsSnap, , cartsError] = useDashboardData("/api/dashboard-data/recent-carts", { interval: 60000 });

  const purchaseIndex = useMemo(() => buildPurchaseIndex(ordersSnap?.docs.map(item => ({ ...item.data(), id: item.id })) || []), [ordersSnap]);

  /* ---------------- METRICS (memoized) ---------------- */
  const revenue = useMemo(() => {
    if (!ordersSnap) return 0;
    const orders = ordersSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    // Using GROSS revenue by default for the dashboard
    return calculateRevenue(orders, REVENUE_MODES.GROSS);
  }, [ordersSnap]);

  const lowStockCount = productsSnap?.docs.filter((doc) => {
    const variants = doc.data().variants || [];
    const totalStock = variants.reduce((sum, v) => sum + (v.stock || 0), 0);
    return totalStock > 0 && totalStock < 5;
  }).length ?? 0;

  // Real-time Live Counters
  const liveDocs = liveSnap?.docs.filter(item => timestampMs(item.data().lastActive) >= now - 120000) || [];
  const liveCount = liveDocs.length;

  const activeCartsCount = useMemo(() => {
    if (!leadsSnap) return 0;
    const pendingCartLeads = leadsSnap.docs.filter(d => isActiveCart(d.data(), now, cartsResetAt, purchaseIndex));
return new Set(pendingCartLeads.map(item => item.data().email?.trim().toLowerCase() || item.data().sessionId || item.id)).size;
  }, [leadsSnap, now, cartsResetAt, purchaseIndex]);

  if (loading) return <p className="p-8" role="status">Loading dashboard...</p>;
  if (!user) return null;

  return (
    <main className="min-h-screen bg-[#f6f7fb] px-8 py-10 dark:bg-[#0a0a0a] dark:text-white">
      {/* HEADER */}
      <div className="mb-10 flex justify-between items-end">
        <div>
          <h1 className="text-3xl font-bold">Dashboard<InfoTip label="Dashboard" /></h1>
          <p className="text-gray-500 mt-2 text-sm">Real-time store overview</p>
        </div>
      </div>

      {/* KPI CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-6">
        <DashboardCard title="Live Now" value={liveCount} highlighted={liveCount > 0} />
        <DashboardCard title="Active Carts" value={activeCartsCount} highlighted={activeCartsCount > 0} />
        <DashboardCard title="Products" value={totalProducts} />
        <DashboardCard title="Orders" value={totalOrders} />
        <DashboardCard title="Revenue" value={`${revenue.toLocaleString()} EGP`} />
        <DashboardCard
          title="Low Stock"
          value={lowStockCount}
          onClick={() => setShowLowStockModal(true)}
          className="cursor-pointer hover:bg-rose-50/50 dark:hover:bg-rose-900/10 transition-colors"
        />
      </div>

      {/* LOW STOCK MODAL */}
      {showLowStockModal && (
        <LowStockModal
          products={productsSnap?.docs || []}
          onClose={() => setShowLowStockModal(false)}
        />
      )}

      {/* RECENT SECTIONS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 mt-12">

        {/* RECENT PRODUCTS */}
        <div className="bg-white rounded-3xl shadow-sm p-5 md:p-8 border border-gray-100 flex flex-col h-full dark:bg-[#0a0a0a] dark:border-gray-800">
          <div className="flex justify-between items-center mb-8">
            <h2 className="text-xl font-bold text-gray-900">Recent Products<InfoTip label="Recent Products" /></h2>
            <Link href="/products" className="text-xs font-bold text-blue-600 hover:text-blue-700 bg-blue-50 px-3 py-1.5 rounded-full transition-colors">
              View All
            </Link>
          </div>

          <div className="flex-1 space-y-2">
            {recentProductsSnap?.docs.length === 0 && (
              <p className="text-gray-400 text-sm text-center py-10">No products yet.</p>
            )}

            {!recentProductsSnap && (
              <div className="space-y-4">
                {[...Array(5)].map((_, i) => (
                  <div key={i} className="h-16 bg-gray-50 rounded-2xl animate-pulse" />
                ))}
              </div>
            )}

            {recentProductsSnap?.docs.map((doc) => {
              const data = doc.data();
              // Support both legacy and new schemas
              const title = data.title || data.Name || "Untitled Product";
              const price = data.price || data.Price || 0;
              const image = data.images?.[0] || data.imageUrl;
              const stock = data.totalStock !== undefined ? data.totalStock : (data.Stock || 0);
              const category = data.category || "General";

              return (
                <div
                  key={doc.id}
                  className="group flex items-center gap-3 md:gap-4 p-3 md:p-4 rounded-2xl border border-transparent hover:border-gray-100 hover:bg-gray-50 transition-all cursor-pointer dark:hover:bg-gray-800 dark:hover:border-gray-700"
                  onClick={() => router.push(`/products`)}
                >
                  <div className="relative w-12 h-12 bg-gray-100 rounded-xl overflow-hidden flex-shrink-0">
                    {image ? (
                      <Image
                        src={image}
                        fill
                        alt={title}
                        className="object-cover group-hover:scale-110 transition-transform duration-500"
                        sizes="48px"
                        unoptimized
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[10px] font-bold text-gray-300">IMG</div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-sm text-gray-900 truncate dark:text-white">{title}</p>
                    <p className="text-[10px] font-black text-gray-400 uppercase tracking-wider">{category}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-sm text-gray-900 dark:text-white">{price} EGP</p>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${stock > 0 ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"
                      }`}>
                      {stock > 0 ? `${stock} in stock` : "Out of stock"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* RECENT ORDERS */}
        <div className="bg-white rounded-3xl shadow-sm p-5 md:p-8 border border-gray-100 flex flex-col h-full dark:bg-[#0a0a0a] dark:border-gray-800">
          <div className="flex justify-between items-center mb-8">
            <h2 className="text-xl font-bold text-gray-900">Recent Orders<InfoTip label="Recent Orders" /></h2>
            <Link href="/orders" className="text-xs font-bold text-rose-600 hover:text-rose-700 bg-rose-50 px-3 py-1.5 rounded-full transition-colors">
              View All
            </Link>
          </div>

          <div className="flex-1 space-y-2">
            {recentOrdersSnap?.docs.length === 0 && (
              <p className="text-gray-400 text-sm text-center py-10">No orders yet.</p>
            )}

            {!recentOrdersSnap && (
              <div className="space-y-4">
                {[...Array(5)].map((_, i) => (
                  <div key={i} className="h-16 bg-gray-50 rounded-2xl animate-pulse" />
                ))}
              </div>
            )}

            {recentOrdersSnap?.docs.map((doc) => {
              const data = doc.data();
              const time = data.createdAt?.toMillis() ? formatDistanceToNow(data.createdAt.toMillis(), { addSuffix: true }) : "N/A";
              const itemCount = data.items?.reduce((sum, item) => sum + item.qty, 0) || 0;

              return (
                <div
                  key={doc.id}
                  className={`group flex flex-wrap sm:flex-nowrap items-center gap-3 md:gap-4 p-3 md:p-4 rounded-2xl border border-transparent hover:border-gray-100 hover:bg-gray-50 transition-all cursor-pointer dark:hover:bg-gray-800 dark:hover:border-gray-700 ${(data.status === 'cancelled' || data.status === 'payment_rejected') ? 'opacity-50 grayscale-[0.5]' : ''
                    }`}
                  onClick={() => router.push(`/orders`)}
                >
                  <div className="w-12 h-12 bg-gray-50 rounded-xl flex items-center justify-center flex-shrink-0 text-lg group-hover:bg-white transition-colors">
                    👤
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-sm text-gray-900 truncate dark:text-white">
                      {data.delivery?.firstName} {data.delivery?.lastName}
                    </p>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-[10px] font-bold text-gray-400 uppercase">{time}</span>
                      <span className="w-1 h-1 bg-gray-300 rounded-full" />
                      <span className="text-[10px] font-bold text-gray-400 uppercase">{itemCount} items</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-sm text-gray-900 dark:text-white">{data.totals?.total} EGP</p>
                    <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded ${data.status === 'pending' ? 'bg-amber-100 text-amber-700' :
                      data.status === 'delivered' ? 'bg-emerald-100 text-emerald-700' :
                        data.status === 'cancelled' ? 'bg-rose-100 text-rose-700' : 'bg-blue-100 text-blue-700'
                      }`}>
                      {data.status}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* REAL-TIME DETAILS */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 mt-12 mb-12">

          {/* LIVE NOW DETAILS */}
          <div className="bg-white w-full rounded-3xl shadow-sm p-5 md:p-8 border border-gray-100 flex flex-col h-full dark:bg-[#0a0a0a] dark:border-gray-800">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
              <h2 className="text-xl font-bold text-gray-900">Live Now Details<InfoTip label="Live Now Details" /></h2>
              <span className="flex items-center gap-2 text-[10px] font-bold text-indigo-600 bg-indigo-50 px-3 py-1.5 rounded-full uppercase tracking-widest">
                <span className="w-1.5 h-1.5 bg-indigo-600 rounded-full animate-pulse" />
                {liveCount} Active
              </span>
            </div>
            <div className="space-y-3 overflow-y-auto max-h-[400px] pr-2 custom-scrollbar">
              {liveError ? <p role="alert">Could not load active visitors.</p> : liveDocs.length === 0 ? (
                <p className="text-gray-400 text-sm text-center py-10">No users online.</p>
              ) : (
                liveDocs.map(doc => (
                  <div key={doc.id} className="flex items-center justify-between p-4 bg-gray-50/50 rounded-2xl dark:bg-gray-800/40">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-indigo-100 flex items-center justify-center text-xs">👤</div>
                      <div>
                        <p className="text-sm font-bold text-gray-900 dark:text-white truncate max-w-[150px]">
                          {doc.data().email || "Anonymous User"}
                        </p>
                        <p className="text-[10px] text-gray-400 font-bold uppercase tracking-wider">{doc.data().path}</p>
                      </div>
                    </div>
                    <span className="text-[10px] font-bold text-gray-400 uppercase">
                      ID: {doc.data().sessionId?.slice(0, 6)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* ACTIVE CARTS DETAILS */}
          <div className="bg-white w-full rounded-3xl shadow-sm p-4 md:p-8 border border-gray-100 flex flex-col h-full dark:bg-[#0a0a0a] dark:border-gray-800">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-bold text-gray-900">Carts in the last 24 hours<InfoTip label="Recent carts">People who added items to a cart in the last 24 hours and have not finished buying. Old carts drop out automatically.</InfoTip></h2>
              <Link href="/leads" className="text-xs font-bold text-emerald-600 hover:text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-full transition-colors">
                View All Leads
              </Link>
            </div>
            <div className="mb-4"><ArchiveTrackingButton scope="carts" /><p className="mt-2 text-xs text-gray-500">Only the last 24 hours are shown. This list updates every minute.</p></div>
            <div className="space-y-3 overflow-y-auto max-h-[400px] pr-2 custom-scrollbar">
              {(() => {
                if (cartsError || trackingError) return <p role="alert">Could not load recent carts.</p>;
                if (!leadsSnap || !trackingData) return null;
                const filtered = leadsSnap.docs.filter(d => isActiveCart(d.data(), now, cartsResetAt, purchaseIndex));
                if (filtered.length === 0) return <p className="text-gray-400 text-sm text-center py-10">No carts recorded in the last 24 hours.</p>;

                // Sort by most recent
                const sorted = [...filtered].sort((a, b) => (b.data().updatedAt?.toMillis() || 0) - (a.data().updatedAt?.toMillis() || 0));

                // Unique by email
                const uniqueList = [];
                const seenEmails = new Set();
                for (const doc of sorted) {
                  const email = doc.data().email?.trim().toLowerCase() || doc.data().sessionId;
                  if (email) {
                    if (!seenEmails.has(email)) {
                      seenEmails.add(email);
                      uniqueList.push(doc);
                    }
                  } else {
                    uniqueList.push(doc);
                  }
                }

                return uniqueList.map(doc => {
                  const data = doc.data();
                  return (
                    <div key={doc.id} className="flex items-center justify-between p-4 bg-gray-50/50 rounded-2xl dark:bg-gray-800/40">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center text-xs">🛒</div>
                        <div>
                          <p className="text-sm font-bold text-gray-900 dark:text-white">{data.name || "Anonymous"}</p>
                          <p className="text-[10px] text-gray-400 font-bold uppercase tracking-wider">{data.email}</p>
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] font-black bg-rose-100 text-rose-600 px-2 py-0.5 rounded-full uppercase tracking-widest">
                          Cart
                        </span>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </div>

        </div>
      </div>
    </main>
  );
}

/* ---------------- REUSABLE CARD (memoized) ---------------- */
const DashboardCard = memo(function DashboardCard({ title, value, highlighted, onClick, className = "" }) {
  return (
    <div
      onClick={onClick}
      className={`bg-white rounded-2xl p-6 shadow-sm border transition ${highlighted ? "border-indigo-500 ring-4 ring-indigo-50 shadow-md" : "border-gray-100 dark:border-gray-800"
        } hover:shadow-md dark:bg-[#0a0a0a] ${className}`}
    >
      <div className="flex justify-between items-start mb-2">
        <p className="text-sm text-gray-500 dark:text-gray-400">{title}<InfoTip label={title}>{({ "Live Now": "People who were active in the last two minutes.", "Active Carts": "People with a cart from the last 24 hours who have not finished buying.", "Products": "Products currently marked active.", "Orders": "All recorded orders.", "Revenue": "Product price x ordered pieces, before returns, discounts and costs. Cancelled orders and delivery fees are excluded. This is not collected cash.", "Low Stock": "Products with only one to four items left." })[title] || "A quick view of your store."}</InfoTip></p>
        {highlighted && (
          <span className="flex h-2 w-2 relative">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-500"></span>
          </span>
        )}
      </div>
      <h2 className="text-2xl font-semibold dark:text-white transition-all">{value}</h2>
    </div>
  );
});

function LowStockModal({ products, onClose }) {
  const lowStockProducts = products.filter(doc => {
    const data = doc.data();
    const variants = data.variants || [];
    const totalStock = variants.reduce((sum, v) => sum + (v.stock || 0), 0);
    return totalStock > 0 && totalStock < 5;
  }).map(doc => ({ id: doc.id, ...doc.data() }));

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 flex flex-col dark:bg-[#0a0a0a] dark:border dark:border-gray-800">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/50 dark:bg-gray-800 dark:border-gray-700">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">Low Stock Items<InfoTip label="Low Stock Items" /></h2>
          <button onClick={onClose} className="p-2 hover:bg-white rounded-full transition-colors dark:hover:bg-gray-700">
            <svg className="w-5 h-5 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
        <div className="p-6 overflow-y-auto max-h-[60vh] space-y-3 custom-scrollbar">
          {lowStockProducts.length === 0 ? (
            <p className="text-center text-gray-500 py-10">No low stock items found.</p>
          ) : (
            lowStockProducts.map(product => {
              const variants = product.variants || [];
              const totalStock = variants.reduce((sum, v) => sum + (v.stock || 0), 0);
              return (
                <div key={product.id} className="flex items-center gap-4 p-3 bg-gray-50 rounded-xl dark:bg-gray-800/50">
                  <div className="relative w-12 h-12 bg-gray-100 rounded-lg overflow-hidden flex-shrink-0">
                    <Image
                      src={product.images?.[0] || product.imageUrl || "/placeholder.png"}
                      fill
                      alt={product.title}
                      className="object-cover"
                      sizes="48px"
                      unoptimized
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-gray-900 truncate dark:text-white">{product.title || product.Name}</p>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {variants.map((v, i) => (
                        <span key={i} className={`text-[10px] px-1.5 py-0.5 rounded-full ${v.stock < 5 ? 'bg-rose-100 text-rose-600' : 'bg-gray-100 text-gray-600'}`}>
                          {v.color || v.size}: {v.stock}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-black text-rose-600 uppercase">{totalStock} LEFT</p>
                  </div>
                </div>
              );
            })
          )}
        </div>
        <div className="p-6 bg-gray-50/50 border-t border-gray-100 flex justify-end dark:bg-gray-800/50 dark:border-gray-700">
          <button onClick={onClose} className="px-6 py-2 bg-black text-white rounded-xl text-sm font-bold hover:bg-gray-800 transition-colors">Close</button>
        </div>
      </div>
    </div>
  );
}
