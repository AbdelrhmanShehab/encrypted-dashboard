"use client";
import useDashboardData from "../../hooks/useDashboardData";
import InfoTip from "../../components/InfoTip";


import { useState, useEffect, useMemo } from "react";
import { useCollection } from "react-firebase-hooks/firestore";
import { collection, query, orderBy } from "firebase/firestore";
import { db } from "../../firebaseConfig";
import {
  Chart as ChartJS,
  ArcElement,
  Tooltip,
  Legend,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  Filler,
} from "chart.js";
import { Pie, Bar, Line } from "react-chartjs-2";
import TitlePage from "../../components/TitlePage";
import { useAuth } from "../../context/AuthContext";
import { useRouter } from "next/navigation";
import RoleGuard from "../../components/RoleGuard";
import { calculateRevenue, calculateCategoryRevenue, REVENUE_MODES } from "../../utils/revenueUtils";

ChartJS.register(
  ArcElement,
  Tooltip,
  Legend,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  Filler
);

export default function AnalyticsPage() {
  return (
    <RoleGuard allowedRoles={["admin"]}>
      <AnalyticsContent />
    </RoleGuard>
  );
}

function AnalyticsContent() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();

  // Date Range State
  const [rangeType, setRangeType] = useState("30d"); // today, 7d, 30d, all

  const ordersQuery = query(collection(db, "orders"), orderBy("createdAt", "desc"));
  const productsQuery = query(collection(db, "products"));

  const [ordersSnap, ordersLoading] = useCollection(ordersQuery);
  const [productsSnap, productsLoading] = useCollection(productsQuery);
  const [usersSnap, usersLoading, usersError] = useDashboardData("/api/dashboard-data/analytics-users");

  const loading = authLoading || ordersLoading || productsLoading || usersLoading;

  /* AUTH CHECK */
  useEffect(() => {
    if (!authLoading && !user) {
      router.replace("/login");
    }
  }, [user, authLoading, router]);

  /* ---------------- CALCULATIONS ---------------- */
  const metrics = useMemo(() => {
    if (!ordersSnap || !productsSnap || !usersSnap) return null;

    const allOrders = ordersSnap.docs.map(d => ({
      id: d.id,
      ...d.data(),
      createdAt: d.data().createdAt?.toDate() || new Date()
    }));
    const allProducts = productsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    const allUsers = usersSnap.docs.map(d => ({ id: d.id, ...d.data() }));

    // Product ID -> Category Map
    const productCategoryMap = allProducts.reduce((acc, p) => {
      acc[p.id] = p.category;
      return acc;
    }, {});

    // Define Time Windows
    const now = new Date();
    let startDate = new Date();
    let prevStartDate = new Date();

    if (rangeType === "today") {
      startDate.setHours(0, 0, 0, 0);
      prevStartDate.setDate(now.getDate() - 1);
      prevStartDate.setHours(0, 0, 0, 0);
    } else if (rangeType === "7d") {
      startDate.setDate(now.getDate() - 7);
      prevStartDate.setDate(now.getDate() - 14);
    } else if (rangeType === "30d") {
      startDate.setDate(now.getDate() - 30);
      prevStartDate.setDate(now.getDate() - 60);
    } else if (rangeType === "all") {
      startDate = new Date(0);
      prevStartDate = new Date(0);
    }

    const currentOrders = allOrders.filter(o => o.createdAt >= startDate);
    const previousOrders = allOrders.filter(o => o.createdAt >= prevStartDate && o.createdAt < startDate);

    // Financial Metrics
    const revenue = calculateRevenue(currentOrders, REVENUE_MODES.GROSS);
    const prevRevenue = calculateRevenue(previousOrders, REVENUE_MODES.GROSS);

    // We only want to divide by valid orders for AOV
    const validCurrentOrdersCount = currentOrders.filter(o => o.status !== "cancelled" && o.status !== "payment_rejected").length;
    const validPreviousOrdersCount = previousOrders.filter(o => o.status !== "cancelled" && o.status !== "payment_rejected").length;

    const aov = validCurrentOrdersCount ? revenue / validCurrentOrdersCount : 0;
    const prevAov = validPreviousOrdersCount ? prevRevenue / validPreviousOrdersCount : 0;

    const growth = prevRevenue ? ((revenue - prevRevenue) / prevRevenue) * 100 : 0;
    const orderGrowth = previousOrders.length ? ((currentOrders.length - previousOrders.length) / previousOrders.length) * 100 : 0;

    // Customer Metrics
    const newCustomers = allUsers.filter(u => new Date(u.createdAt?.toMillis?.() ?? u.createdAt) >= startDate).length;
    const returningCustomers = currentOrders.reduce((acc, o) => {
       const cid = o.customer?.email || o.delivery?.phone;
       if (cid) acc.add(cid);
       return acc;
    }, new Set()).size;

    // Product Metrics
    const categorySales = calculateCategoryRevenue(currentOrders, REVENUE_MODES.GROSS, productCategoryMap);

    const topProducts = currentOrders.filter(order => !["cancelled", "payment_rejected"].includes(order.status)).reduce((acc, o) => {
       o.items?.forEach(item => {
          acc[item.title] = (acc[item.title] || 0) + Math.max(0, Number(item.qty || 0) - Number(item.returnedQty || 0));
       });
       return acc;
    }, {});

    // Chart Data Generation (Revenue Over Time)
    const timeLabels = [];
    const revenueTrend = [];
    const orderTrend = [];

    // Group by day for the last X days
    const dayCount = rangeType === "7d" ? 7 : rangeType === "today" ? 24 : 30;
    for (let i = dayCount - 1; i >= 0; i--) {
      const d = new Date();
      if (rangeType === "today") d.setHours(now.getHours() - i, 0, 0, 0);
      else d.setDate(now.getDate() - i);

      const label = rangeType === "today" ? `${d.getHours()}:00` : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      timeLabels.push(label);

      const dayOrders = currentOrders.filter(o => {
        const od = o.createdAt;
        if (rangeType === "today") return od.getHours() === d.getHours() && od.getDate() === d.getDate();
        return od.getDate() === d.getDate() && od.getMonth() === d.getMonth();
      });

      // Only product sales revenue — shipping fees go to the carrier, not profit
      revenueTrend.push(calculateRevenue(dayOrders, REVENUE_MODES.GROSS));
      orderTrend.push(dayOrders.length);
    }

    // Smart Insights
    const insights = [];
    if (growth > 0) insights.push({ type: 'success', text: `Revenue increased by ${Math.round(growth)}% compared to the previous period.` });
    else if (growth < 0) insights.push({ type: 'warning', text: `Revenue decreased by ${Math.abs(Math.round(growth))}% compared to the previous period.` });

    const topCat = Object.entries(categorySales).sort((a,b) => b[1] - a[1])[0];
    if (topCat) {
       const pct = Math.round((topCat[1] / (revenue || 1)) * 100);
       insights.push({ type: 'info', text: `${topCat[0]} is your top category, driving ${pct}% of revenue.` });
    }

    const cancellationRate = currentOrders.length ? (currentOrders.filter(o => o.status === 'cancelled').length / currentOrders.length) * 100 : 0;
    if (cancellationRate > 15) insights.push({ type: 'danger', text: `High cancellation rate (${Math.round(cancellationRate)}%). Investigate pending order drop-offs.` });

    return {
      revenue,
      prevRevenue,
      growth,
      aov,
      prevAov,
      orderCount: currentOrders.length,
      orderGrowth,
      newCustomers,
      returningCustomers,
      categorySales,
      topProducts: Object.entries(topProducts).sort((a,b) => b[1] - a[1]).slice(0, 5),
      timeLabels,
      revenueTrend,
      orderTrend,
      insights,
      statusCounts: currentOrders.reduce((acc, o) => { acc[o.status] = (acc[o.status] || 0) + 1; return acc; }, {})
    };
  }, [ordersSnap, productsSnap, usersSnap, rangeType]);

  if (usersError) return <p role="alert">Could not load user analytics.</p>;
  if (loading) return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-[#0a0a0a]">
      <div className="space-y-4 text-center">
        <div className="w-12 h-12 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto"></div>
        <p className="text-gray-500 font-medium animate-pulse">Syncing real-time intelligence...</p>
      </div>
    </div>
  );

  return (
    <main className="p-4 md:p-8 bg-[#f9fafb] min-h-screen dark:bg-[#111218] dark:text-white transition-all duration-500">
      <div className="max-w-7xl mx-auto">

        {/* HEADER & DATE SELECTOR */}
        <header className="mb-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div>
            <h1 className="text-3xl font-black text-gray-900 dark:text-white tracking-tight flex items-center gap-3">
              <div className="w-10 h-10 bg-indigo-600 rounded-2xl flex items-center justify-center shadow-lg shadow-indigo-500/20">
                <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg>
              </div>
              Business Intelligence
            <InfoTip label="Business Intelligence" /></h1>
            <p className="text-gray-500 mt-1 dark:text-gray-400 font-medium">Performance insights for {rangeType.toUpperCase()} period.</p>
          </div>

          <div className="flex bg-white dark:bg-gray-800 p-1 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700">
            {["today", "7d", "30d", "all"].map((t) => (
              <button
                key={t}
                onClick={() => setRangeType(t)}
                className={`px-5 py-2 rounded-xl text-[11px] font-black uppercase tracking-widest transition-all ${
                  rangeType === t
                    ? "bg-black text-white dark:bg-white dark:text-black shadow-lg shadow-black/10"
                    : "text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </header>

        {/* SMART INSIGHTS PANEL */}
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 mb-10">
           <div className="lg:col-span-3 grid grid-cols-1 md:grid-cols-3 gap-6">
              <MetricCard
                title="Gross product sales"
                value={`${metrics?.revenue.toLocaleString()} EGP`}
                growth={metrics?.growth}
                icon="💰"
              />
              <MetricCard
                title="Total Orders"
                value={metrics?.orderCount}
                growth={metrics?.orderGrowth}
                icon="📦"
              />
              <MetricCard
                title="Avg. Order Value"
                value={`${Math.round(metrics?.aov || 0).toLocaleString()} EGP`}
                growth={metrics?.prevAov ? ((metrics.aov - metrics.prevAov) / metrics.prevAov) * 100 : 0}
                icon="💎"
              />
           </div>

           <div className="bg-white dark:bg-gray-800/50 rounded-3xl p-6 border border-gray-100 dark:border-gray-700 shadow-sm">
              <h3 className="text-xs font-black uppercase tracking-widest text-gray-400 mb-4 flex items-center gap-2">
                <span className="animate-pulse w-2 h-2 bg-indigo-500 rounded-full"></span>
                Smart Insights
              <InfoTip label="Smart Insights" /></h3>
              <div className="space-y-4">
                 {metrics?.insights.map((insight, idx) => (
                    <div key={idx} className="flex gap-3">
                       <div className={`mt-1 w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                         insight.type === 'success' ? 'bg-emerald-500' :
                         insight.type === 'warning' ? 'bg-amber-500' :
                         insight.type === 'danger' ? 'bg-rose-500' : 'bg-blue-500'
                       }`}></div>
                       <p className="text-[13px] leading-relaxed text-gray-600 dark:text-gray-300 font-medium">{insight.text}</p>
                    </div>
                 ))}
              </div>
           </div>
        </div>

        {/* REVENUE & ORDERS CHART */}
        <section className="mb-10">
           <div className="bg-white dark:bg-gray-800/40 rounded-[2.5rem] p-8 border border-gray-100 dark:border-gray-700 shadow-sm backdrop-blur-md">
              <div className="flex items-center justify-between mb-8">
                 <div>
                    <h2 className="text-xl font-bold text-gray-900 dark:text-white">Revenue Momentum<InfoTip label="Revenue Momentum" /></h2>
                    <p className="text-xs text-gray-500 dark:text-gray-400 font-medium mt-1">Growth trend across the current selection</p>
                 </div>
              </div>
              <div className="h-[400px]">
                 <Line
                   data={{
                     labels: metrics?.timeLabels,
                     datasets: [
                       {
                         label: "Revenue",
                         data: metrics?.revenueTrend,
                         borderColor: "#6366f1",
                         backgroundColor: "rgba(99, 102, 241, 0.1)",
                         fill: true,
                         tension: 0.4,
                         pointRadius: 4,
                         pointHoverRadius: 6,
                         borderWidth: 4,
                       },
                       {
                         label: "Orders",
                         data: metrics?.orderTrend,
                         borderColor: "#10b981",
                         backgroundColor: "transparent",
                         fill: false,
                         tension: 0.4,
                         pointRadius: 0,
                         borderWidth: 2,
                         borderDash: [5, 5],
                         yAxisID: 'y1',
                       }
                     ]
                   }}
                   options={{
                     maintainAspectRatio: false,
                     plugins: { legend: { display: false }, tooltip: { mode: 'index', intersect: false } },
                     scales: {
                       y: { grid: { display: false }, ticks: { color: '#9ca3af' } },
                       y1: { position: 'right', grid: { display: false }, ticks: { display: false } },
                       x: { grid: { display: false }, ticks: { color: '#9ca3af' } }
                     }
                   }}
                 />
              </div>
           </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 mb-10">
           {/* CATEGORY PERFORMANCE */}
           <div className="bg-white dark:bg-gray-800/40 rounded-[2.5rem] p-8 border border-gray-100 dark:border-gray-700 shadow-sm">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-6">Market Share by Category<InfoTip label="Market Share by Category" /></h2>
              <div className="h-80">
                 <Bar
                   data={{
                     labels: Object.keys(metrics?.categorySales || {}),
                     datasets: [{
                       label: "EGP",
                       data: Object.values(metrics?.categorySales || {}),
                       backgroundColor: "#818cf8",
                       borderRadius: 12,
                       barThickness: 24,
                     }]
                   }}
                   options={{
                     maintainAspectRatio: false,
                     indexAxis: 'y',
                     plugins: { legend: { display: false } },
                     scales: {
                       x: { grid: { display: false }, ticks: { display: false } },
                       y: { grid: { display: false }, border: { display: false } }
                     }
                   }}
                 />
              </div>
           </div>

           {/* PRODUCT LEADERBOARD */}
           <div className="bg-white dark:bg-gray-800/40 rounded-[2.5rem] p-8 border border-gray-100 dark:border-gray-700 shadow-sm">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-6">Top Selling Products<InfoTip label="Top Selling Products" /></h2>
              <div className="space-y-4">
                 {metrics?.topProducts.map(([name, qty], idx) => (
                    <div key={idx} className="flex items-center justify-between p-4 bg-gray-50 dark:bg-gray-800/50 rounded-2xl border border-gray-100 dark:border-gray-700 hover:scale-[1.01] transition-transform">
                       <div className="flex items-center gap-4">
                          <span className="text-xs font-black text-gray-300 dark:text-gray-600">0{idx + 1}</span>
                          <span className="text-sm font-bold text-gray-800 dark:text-white truncate max-w-[200px]">{name}</span>
                       </div>
                       <div className="flex items-center gap-3">
                          <span className="text-xs font-black text-gray-400 uppercase tracking-widest">{qty} Units</span>
                          <div className="w-24 bg-gray-200 dark:bg-gray-700 h-1.5 rounded-full overflow-hidden">
                             <div
                               className="bg-indigo-500 h-full"
                               style={{ width: `${(qty / metrics.topProducts[0][1]) * 100}%` }}
                             />
                          </div>
                       </div>
                    </div>
                 ))}
              </div>
           </div>
        </div>

        {/* CUSTOMER ANALYTICS & FUNNEL */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
           <div className="bg-black text-white dark:bg-indigo-600 rounded-[2.5rem] p-8 shadow-2xl">
              <h2 className="text-lg font-bold mb-8">Customer Composition<InfoTip label="Customer Composition" /></h2>
              <div className="space-y-8">
                 <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-white/50 mb-2">New Acquisitions</p>
                    <div className="flex items-end gap-3">
                       <span className="text-4xl font-black">{metrics?.newCustomers}</span>
                       <span className="text-xs font-bold text-emerald-400 mb-2">+{Math.round((metrics?.newCustomers / (metrics?.returningCustomers || 1)) * 100)}% ratio</span>
                    </div>
                 </div>
                 <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-white/50 mb-2">Active Customers</p>
                    <div className="flex items-end gap-3">
                       <span className="text-4xl font-black">{metrics?.returningCustomers}</span>
                    </div>
                 </div>
              </div>
           </div>

           <div className="lg:col-span-2 bg-white dark:bg-gray-800/40 rounded-[2.5rem] p-8 border border-gray-100 dark:border-gray-700 shadow-sm">
          <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-6">Operations Funnel<InfoTip label="Operations Funnel" /></h2>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
            {["pending", "confirmed", "shipped", "delivered", "cancelled"].map((status, i) => (
              <div key={status} className="p-6 bg-gray-50 dark:bg-gray-800/50 rounded-[2rem] text-center border border-gray-100 dark:border-gray-700">
                <p className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-2">{status}</p>
                <p className="text-2xl font-black text-gray-900 dark:text-white">{metrics?.statusCounts[status] || 0}</p>
                <p className="text-[10px] font-bold text-indigo-500 mt-2">
                  {Math.round(((metrics?.statusCounts[status] || 0) / (metrics?.orderCount || 1)) * 100)}%
                </p>
              </div>
            ))}
          </div>
           </div>
        </div>

      </div>
    </main>
  );
}

function MetricCard({ title, value, growth, icon }) {
  const isPos = growth >= 0;
  return (
    <div className="bg-white dark:bg-gray-800/50 rounded-3xl p-6 border border-gray-100 dark:border-gray-700 shadow-sm hover:shadow-xl hover:shadow-indigo-500/5 transition-all">
      <div className="flex items-center justify-between mb-4">
        <div className="w-10 h-10 bg-gray-50 dark:bg-gray-700 rounded-xl flex items-center justify-center text-xl">
          {icon}
        </div>
        <div className={`px-2 py-1 rounded-lg text-[10px] font-black flex items-center gap-1 ${
          isPos ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30" : "bg-rose-50 text-rose-600 dark:bg-rose-900/30"
        }`}>
          {isPos ? "▲" : "▼"} {Math.abs(Math.round(growth))}%
        </div>
      </div>
      <p className="text-xs font-black uppercase tracking-widest text-gray-400 mb-1">{title}<InfoTip label={title} /></p>
      <h3 className="text-2xl font-black text-gray-900 dark:text-white">{value}</h3>
    </div>
  );
}
