"use client";
import useDashboardData from "../../hooks/useDashboardData";

import { useState, useMemo } from "react";
import { useCollection } from "react-firebase-hooks/firestore";
import { collection } from "firebase/firestore";
import { db } from "../../firebaseConfig";
import { useAuth } from "../../context/AuthContext";
import Link from "next/link";
import useCompleteCollection from "../../hooks/useCompleteCollection";
import { orderFinancials, expenseAmount } from "../../utils/orderFinancials";
import { overviewDay, overviewTimestamp, matchesOverviewDate, formatOverviewDate } from "../../utils/overviewDates";
import InfoTip from "../../components/InfoTip";
import RoleGuard from "../../components/RoleGuard";
import { REVENUE_MODES, REVENUE_MODE_CONFIG, getOrderRevenue } from "../../utils/revenueUtils";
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
  Title,
} from "chart.js";
import { Pie, Bar, Line } from "react-chartjs-2";

ChartJS.register(
  ArcElement,
  Tooltip,
  Legend,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  Filler,
  Title
);

export default function FinancePage() {
  return (
    <RoleGuard allowedRoles={["admin"]}>
      <FinanceContent />
    </RoleGuard>
  );
}

/* ─── CONSTANTS ─────────────────────────────────────────── */
const EXPENSE_CATEGORIES = [
  "Marketing",
  "Packaging",
  "Shipping Costs",
  "Suppliers / Inventory",
  "Website / Tools",
  "Operations",
  "Personal",
];

const CATEGORY_COLORS = [
  "#6366f1", "#f59e0b", "#10b981", "#ef4444",
  "#3b82f6", "#8b5cf6", "#ec4899",
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/* ─── HELPERS ───────────────────────────────────────────── */
function getMonthKey(date) {
  return overviewDay(date).slice(0, 7);
}

function getMonthLabel(key) {
  const [year, month] = key.split("-");
  return `${MONTHS[parseInt(month) - 1]} ${year}`;
}

function getLast6MonthKeys() {
  const keys = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    keys.push(getMonthKey(d));
  }
  return keys;
}

function getCurrentMonthKey() {
  const now = new Date();
  return getMonthKey(now);
}

/* ─── MAIN CONTENT ──────────────────────────────────────── */
function FinanceContent() {
  const { user } = useAuth();
  const [showAddModal, setShowAddModal] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [activeTab, setActiveTab] = useState("overview"); // overview | expenses
  const [revenueMode, setRevenueMode] = useState(REVENUE_MODES.GROSS);

  const [revision, setRevision] = useState(0);
  const [ordersSnap, ordersLoading, ordersError, orderScope] = useCompleteCollection(revision);
  const [expensesSnap, expensesLoading, expensesError, expenseScope] = useDashboardData("/api/dashboard-data/expenses", { revision });
  const [productsSnap, productsLoading, productsError] = useCollection(collection(db, "products"));
  const loading = ordersLoading || expensesLoading || productsLoading;
  const reportError = ordersError || expensesError || productsError;

  // --- FILTER STATE ---
  const [dateRange, setDateRange] = useState({
    start: "", // YYYY-MM-DD
    end: "",   // YYYY-MM-DD
  });

  const setPreset = (type) => {
    const now = new Date();
    if (type === "all") {
      setDateRange({ start: "", end: "" });
    } else if (type === "month") {
      const start = new Date(overviewDay(now).slice(0, 7) + "-01T12:00:00Z");
      setDateRange({
        start: overviewDay(start),
        end: overviewDay(now),
      });
    } else if (type === "30days") {
      const start = new Date();
      start.setDate(now.getDate() - 30);
      setDateRange({
        start: start.toISOString().split("T")[0],
        end: overviewDay(now),
      });
    } else if (type === "year") {
      const start = new Date(now.getFullYear(), 0, 1);
      setDateRange({
        start: start.toISOString().split("T")[0],
        end: overviewDay(now),
      });
    }
  };

  /* ─── CALCULATIONS ────────────────────────────────────── */
  const { metrics, last6Keys } = useMemo(() => {
    const last6Keys = getLast6MonthKeys();
    const thisMonth = getCurrentMonthKey();

    if (!ordersSnap || !expensesSnap || !productsSnap) {
      return { metrics: null, last6Keys };
    }

    // Create product cost map
    const productCostMap = {};
    productsSnap.docs.forEach((docItem) => {
      const data = docItem.data();
      if (data.cost != null) {
        productCostMap[docItem.id] = Number(data.cost) || 0;
      }
    });

    // Parse orders
    const orders = ordersSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
    const validOrders = orders.filter(
      (o) => o.status !== "cancelled" && o.status !== "payment_rejected"
    );

    const getOrderDate = o => new Date(overviewTimestamp(o.createdAt) ?? 0);
    const filterByRange = (items, dateGetter) => items.filter(item => matchesOverviewDate(dateGetter(item), "custom", dateRange));
    const filteredOrders = filterByRange(validOrders, getOrderDate);

    // --- REAL REVENUE CALCULATION (FOR PERIOD) ---
    const allFilteredOrders = filterByRange(orders, o => o.createdAt);
    const financials = allFilteredOrders.map(order => ({ order, values: orderFinancials(order, productCostMap) }));
    const collectionsOnline = financials.filter(row => row.order.payment?.method === "online").reduce((sum, row) => sum + row.values.collectedCash, 0);
    const collectionsCash = financials.filter(row => row.order.payment?.method !== "online").reduce((sum, row) => sum + row.values.collectedCash, 0);
    const depositsReceived = financials.filter(row => row.order.payment?.paid && !row.order.payment?.fullyPaid).reduce((sum, row) => sum + row.values.receivedCash, 0);
    const realRevenueCollected = collectionsOnline + collectionsCash;
    const cashPending = financials.filter(row => row.order.status === "delivered").reduce((sum, row) => sum + row.values.outstandingCash, 0);
    const reconciliationRows = financials.filter(row => row.values.issues.length).map(row => ({ id: row.order.id, issues: row.values.issues, recordedSubtotal: row.order.totals?.subtotal ?? null, rebuiltProductSales: row.values.netSales, rebuiltTotal: row.values.expectedTotal, collectionEstimated: row.values.estimatedCollections }));
    const reconciliationCount = reconciliationRows.length;
    // Revenue per month (last 6)
    const revenueByMonth = {};
    last6Keys.forEach((k) => (revenueByMonth[k] = 0));
    validOrders.forEach((o) => {
      const k = getMonthKey(getOrderDate(o));
      if (revenueByMonth[k] !== undefined) {
        revenueByMonth[k] += getOrderRevenue(o, REVENUE_MODES.GROSS, productCostMap);
      }
    });

    // Parse expenses
    const expensesRaw = expensesSnap.docs.map((d) => ({ ...d.data(), id: d.id }));
    const filteredExpenses = filterByRange(expensesRaw, e => e.date);

    const totalExpensesPeriod = filteredExpenses.reduce((s, e) => s + expenseAmount(e), 0);
    const profitPeriod = realRevenueCollected - totalExpensesPeriod;

    // Expenses per month (last 6)
    const expensesByMonth = {};
    last6Keys.forEach((k) => (expensesByMonth[k] = 0));
    expensesRaw.forEach((e) => {
      if (!e.date) return;
      const k = e.date.slice(0, 7); // YYYY-MM
      if (expensesByMonth[k] !== undefined) {
        expensesByMonth[k] += expenseAmount(e);
      }
    });

    // Profit per month
    const profitByMonth = {};
    last6Keys.forEach((k) => {
      profitByMonth[k] = (revenueByMonth[k] || 0) - (expensesByMonth[k] || 0);
    });

    // ── MODE-BASED REVENUE ────────────────────────────────────────
    // modeRevenuePeriod uses filteredOrders (respects date picker)
    const modeRevenuePeriod = filteredOrders.reduce(
      (s, o) => s + getOrderRevenue(o, revenueMode, productCostMap), 0
    );
    const modeProfitPeriod = filteredOrders.reduce((sum, order) => sum + getOrderRevenue(order, REVENUE_MODES.OPERATIONAL, productCostMap), 0) - totalExpensesPeriod;

    // modeRevenueByMonth uses validOrders for the last-6-month chart
    const modeRevenueByMonth = {};
    last6Keys.forEach((k) => (modeRevenueByMonth[k] = 0));
    validOrders.forEach((o) => {
      const k = getMonthKey(getOrderDate(o));
      if (modeRevenueByMonth[k] !== undefined)
        modeRevenueByMonth[k] += getOrderRevenue(o, revenueMode, productCostMap);
    });

    const modeProfitByMonth = {};
    last6Keys.forEach((k) => {
      modeProfitByMonth[k] = validOrders.filter(order => getMonthKey(getOrderDate(order)) === k).reduce((sum, order) => sum + getOrderRevenue(order, REVENUE_MODES.OPERATIONAL, productCostMap), 0) - (expensesByMonth[k] || 0);
    });

    // Expense distribution by category
    const expenseByCategory = {};
    filteredExpenses.forEach((e) => {
      expenseByCategory[e.category] = (expenseByCategory[e.category] || 0) + expenseAmount(e);
    });

    // Monthly reports last 6
    const monthlyReports = last6Keys.map((k) => ({
      key: k,
      label: getMonthLabel(k),
      revenue: revenueByMonth[k] || 0,
      expenses: expensesByMonth[k] || 0,
      profit: profitByMonth[k] || 0,
    }));

    // Mode-adjusted monthly reports (used in table + charts)
    const modeMonthlyReports = last6Keys.map((k) => ({
      key: k,
      label: getMonthLabel(k),
      revenue: modeRevenueByMonth[k] || 0,
      expenses: expensesByMonth[k] || 0,
      profit: modeProfitByMonth[k] || 0,
    }));

    const localTodayStr = overviewDay(new Date());
    const todaysActivity = [];
    orders.forEach(order => {
      const values = orderFinancials(order, productCostMap), payment = order.payment || {};
      const method = payment.method === "online" ? "online" : "cash";
      const add = (id, amount, timestamp, title, expense = false) => {
        if (!amount || overviewDay(timestamp) !== localTodayStr) return;
        todaysActivity.push({ id, time: overviewTimestamp(timestamp) || 0, type: expense ? "expense" : "final", method, title, amount, icon: expense ? "-" : "+", iconColorClass: expense ? "bg-rose-100 text-rose-600" : "bg-emerald-100 text-emerald-600", textColorClass: expense ? "text-rose-600" : "text-emerald-600" });
      };
      const deposit = Math.min(values.receivedCash, Number(payment.depositAmount) || 0);
      if (payment.fullyPaid || payment.wasFullyPaidBeforeCancellation) {
        if (payment.paidAt && payment.fullyPaidAt && overviewTimestamp(payment.paidAt) !== overviewTimestamp(payment.fullyPaidAt)) {
          add('deposit_' + order.id, deposit, payment.paidAt, 'Deposit: ' + order.id);
          add('final_' + order.id, values.receivedCash - deposit, payment.fullyPaidAt, 'Final payment: ' + order.id);
        } else add('collected_' + order.id, values.receivedCash, payment.fullyPaidAt || payment.paidAt, 'Payment received: ' + order.id);
      } else if (payment.paid || payment.wasPaidBeforeCancellation) add('deposit_' + order.id, values.receivedCash, payment.paidAt, 'Deposit: ' + order.id);
      add('refund_' + order.id, -values.refundsPaid, order.refund?.updatedAt, 'Refund paid: ' + order.id, true);
    });

    expensesRaw.forEach(e => {
      if (e.date === localTodayStr || e.date?.startsWith(localTodayStr)) {
        const time = e.createdAt?.toDate ? e.createdAt.toDate().getTime() : (e.createdAt?.seconds * 1000 || new Date(e.date).getTime());
        todaysActivity.push({
          id: `exp_${e.id}`,
          time: time,
          type: 'expense',
          title: `Expense: ${e.title || e.category}`,
          amount: -expenseAmount(e),
          icon: '💸',
          iconColorClass: "bg-rose-100 dark:bg-rose-900/30 text-rose-600 dark:text-rose-400",
          textColorClass: "text-rose-600 dark:text-rose-400"
        });
      }
    });

    todaysActivity.sort((a, b) => b.time - a.time);

    const todaysTotalIn = todaysActivity.filter(a => a.amount > 0).reduce((sum, a) => sum + a.amount, 0);
    const todaysTotalOnlineIn = todaysActivity.filter(a => a.amount > 0 && a.method === "online").reduce((sum, a) => sum + a.amount, 0);
    const todaysTotalCashIn = todaysActivity.filter(a => a.amount > 0 && a.method === "cash").reduce((sum, a) => sum + a.amount, 0);
    const todaysTotalOut = todaysActivity.filter(a => a.amount < 0).reduce((sum, a) => sum + Math.abs(a.amount), 0);
    const todaysNet = todaysTotalIn - todaysTotalOut;

    return {
      metrics: {
        todaysActivity,
        todaysTotalIn,
        todaysTotalOnlineIn,
        todaysTotalCashIn,
        todaysTotalOut,
        todaysNet,
        reconciliationRows,
        reconciliationCount,
        realRevenueCollected,
        collectionsOnline,
        collectionsCash,
        depositsReceived,
        cashPending,
        totalExpensesPeriod,
        profitPeriod,
        modeRevenuePeriod,
        modeProfitPeriod,
        revenueByMonth,
        modeRevenueByMonth,
        expensesByMonth,
        profitByMonth,
        modeProfitByMonth,
        expenseByCategory,
        expenses: expensesRaw,
        monthlyReports,
        modeMonthlyReports,
      },
      last6Keys,
    };
  }, [ordersSnap, expensesSnap, productsSnap, dateRange, revenueMode]);

  /* ─── CHART DATA ──────────────────────────────────────── */
  const revenueChartData = useMemo(() => {
    if (!metrics) return null;
    return {
      labels: last6Keys.map(getMonthLabel),
      datasets: [{
        label: "Revenue (EGP)",
        data: last6Keys.map((k) => metrics.modeRevenueByMonth[k] || 0),
        fill: true,
        borderColor: "#6366f1",
        backgroundColor: "rgba(99,102,241,0.12)",
        borderWidth: 3,
        pointBackgroundColor: "#6366f1",
        pointBorderColor: "#fff",
        pointBorderWidth: 2,
        pointRadius: 5,
        tension: 0.4,
      }],
    };
  }, [metrics, last6Keys]);

  const expensePieData = useMemo(() => {
    if (!metrics) return null;
    const cats = Object.keys(metrics.expenseByCategory);
    if (cats.length === 0) return null;
    return {
      labels: cats,
      datasets: [{
        data: cats.map((c) => metrics.expenseByCategory[c]),
        backgroundColor: CATEGORY_COLORS.slice(0, cats.length),
        borderWidth: 0,
      }],
    };
  }, [metrics]);

  const profitChartData = useMemo(() => {
    if (!metrics) return null;
    return {
      labels: last6Keys.map(getMonthLabel),
      datasets: [{
        label: "Profit (EGP)",
        data: last6Keys.map((k) => metrics.modeProfitByMonth[k] || 0),
        backgroundColor: last6Keys.map((k) =>
          (metrics.modeProfitByMonth[k] || 0) >= 0
            ? "rgba(16,185,129,0.85)"
            : "rgba(239,68,68,0.85)"
        ),
        borderRadius: 10,
      }],
    };
  }, [metrics, last6Keys]);

  /* ─── INSIGHTS ────────────────────────────────────────── */
  const insights = useMemo(() => {
    if (!metrics) return [];
    const list = [];
    const { modeRevenuePeriod, totalExpensesPeriod, expenseByCategory, modeProfitPeriod } = metrics;

    // Top spending category
    const topCat = Object.entries(expenseByCategory).sort((a, b) => b[1] - a[1])[0];
    if (topCat) {
      list.push({ icon: "💸", text: `Largest expense category in period: ${topCat[0]} (${topCat[1].toLocaleString()} EGP).`, color: "indigo" });
    }

    // Profit health (mode-aware)
    if (modeProfitPeriod < 0) {
      list.push({ icon: "🔴", text: "Selected period is operating at a loss. Review expenses.", color: "rose" });
    } else if (modeProfitPeriod > 0) {
      list.push({ icon: "💚", text: `Profitable period! Net profit is ${modeProfitPeriod.toLocaleString()} EGP.`, color: "emerald" });
    }

    return list.slice(0, 4);
  }, [metrics]);

  /* ─── DELETE EXPENSE ──────────────────────────────────── */
  const deleteExpense = async (id) => {
    if (!confirm("Delete this expense?")) return;
    setDeletingId(id);
    try {
      const token = await user.getIdToken();
      await fetch("/api/finance/expenses", {
        method: "DELETE",
        headers: { 
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ id }),
      });
    } catch (e) {
      alert("Failed to delete expense.");
    } finally {
      setDeletingId(null);
    }
  };

  /* ─── CHART OPTIONS ───────────────────────────────────── */
  const lineOpts = {
    responsive: true, maintainAspectRatio: false,
    plugins: { legend: { display: false }, tooltip: { backgroundColor: "#0a0a0a", padding: 12, cornerRadius: 10 } },
    scales: {
      y: { beginAtZero: true, grid: { color: "rgba(0,0,0,0.05)" }, ticks: { callback: (v) => `${(v / 1000).toFixed(0)}k` } },
      x: { grid: { display: false } },
    },
  };

  const barOpts = {
    responsive: true, maintainAspectRatio: false,
    plugins: { legend: { display: false }, tooltip: { backgroundColor: "#0a0a0a", padding: 12, cornerRadius: 10 } },
    scales: {
      y: { beginAtZero: true, grid: { color: "rgba(0,0,0,0.05)" }, ticks: { callback: (v) => `${(v / 1000).toFixed(0)}k` } },
      x: { grid: { display: false } },
    },
  };

  const pieOpts = { plugins: { legend: { position: "bottom", labels: { padding: 16, font: { size: 11 } } } }, maintainAspectRatio: false };

  /* ─── COLOUR HELPERS ─────────────────────────────────── */
  const insightColors = {
    emerald: "bg-emerald-50 border-emerald-100 text-emerald-800 dark:bg-emerald-900/20 dark:border-emerald-800 dark:text-emerald-300",
    rose: "bg-rose-50 border-rose-100 text-rose-800 dark:bg-rose-900/20 dark:border-rose-800 dark:text-rose-300",
    amber: "bg-amber-50 border-amber-100 text-amber-800 dark:bg-amber-900/20 dark:border-amber-800 dark:text-amber-300",
    indigo: "bg-indigo-50 border-indigo-100 text-indigo-800 dark:bg-indigo-900/20 dark:border-indigo-800 dark:text-indigo-300",
    gray: "bg-gray-50 border-gray-100 text-gray-700 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300",
  };

  /* ─── RENDER ──────────────────────────────────────────── */
  return (
    <main className="p-4 md:p-8 bg-[#f9fafb] min-h-screen dark:bg-[#0a0a0a] dark:text-white">
      <div className="max-w-7xl mx-auto">

        {/* HEADER */}
        <header className="mb-8 flex flex-col xl:flex-row xl:items-start justify-between gap-6">
          <div>
            <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white flex items-center gap-3">
              <span className="p-2 bg-emerald-600 rounded-xl text-white text-xl">💰</span>
              Finance
            <InfoTip label="💰 Finance" /></h1>
            <p className="text-gray-500 mt-1 text-sm dark:text-gray-400">
              Revenue, expenses, and profit — all in one place.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 bg-white dark:bg-gray-800 p-4 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm flex-1 max-w-4xl">
            <div className="grid grid-cols-2 gap-3 w-full sm:w-auto">
              <div>
                <div className="flex items-center gap-1"><label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Start Date</label><InfoTip label="Start Date" /></div>
                <input
                  type="date"
                  value={dateRange.start}
                  onChange={(e) => setDateRange(r => ({ ...r, start: e.target.value }))}
                  className="bg-gray-50 dark:bg-gray-900 border border-gray-100 dark:border-gray-700 rounded-lg px-3 py-1.5 text-xs focus:ring-2 focus:ring-indigo-500/20 outline-none w-full"
                />
              </div>
              <div>
                <div className="flex items-center gap-1"><label className="text-[10px] font-bold uppercase text-gray-400 block mb-1">End Date</label><InfoTip label="End Date" /></div>
                <input
                  type="date"
                  value={dateRange.end}
                  onChange={(e) => setDateRange(r => ({ ...r, end: e.target.value }))}
                  className="bg-gray-50 dark:bg-gray-900 border border-gray-100 dark:border-gray-700 rounded-lg px-3 py-1.5 text-xs focus:ring-2 focus:ring-indigo-500/20 outline-none w-full"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-4 sm:pt-0">
              <button onClick={() => setPreset('all')} className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase border transition-all ${!dateRange.start && !dateRange.end ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-gray-500 border-gray-100 dark:bg-gray-700 dark:border-gray-600"}`}>Overall</button>
              <button onClick={() => setPreset('month')} className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase border transition-all ${dateRange.start === new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split("T")[0] ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-gray-500 border-gray-100 dark:bg-gray-700 dark:border-gray-600"}`}>This Month</button>
              <button onClick={() => setPreset('30days')} className="px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase border bg-white text-gray-500 border-gray-100 dark:bg-gray-700 dark:border-gray-600 hover:bg-gray-50">Last 30D</button>
              <button onClick={() => setPreset('year')} className="px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase border bg-white text-gray-500 border-gray-100 dark:bg-gray-700 dark:border-gray-600 hover:bg-gray-50">This Year</button>
            </div>

            {/* REVENUE MODE SELECTOR */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1"><label className="text-[10px] font-bold uppercase text-gray-400">Revenue Type</label><InfoTip label="Revenue Type" /></div>
              <div className="relative">
                <select
                  value={revenueMode}
                  onChange={(e) => setRevenueMode(e.target.value)}
                  className="appearance-none pl-3 pr-8 py-2 rounded-xl border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 text-xs font-bold text-gray-700 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 cursor-pointer"
                  title={REVENUE_MODE_CONFIG[revenueMode]?.description}
                >
                  {Object.values(REVENUE_MODES).map((m) => (
                    <option key={m} value={m}>{REVENUE_MODE_CONFIG[m].icon} {REVENUE_MODE_CONFIG[m].label}</option>
                  ))}
                </select>
                <svg className="w-3 h-3 absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" /></svg>
              </div>
              <p className="text-[10px] text-gray-400 max-w-[180px] leading-tight">{REVENUE_MODE_CONFIG[revenueMode]?.description}</p>
            </div>

            <div className="h-8 w-px bg-gray-100 dark:bg-gray-700 hidden sm:block mx-2"></div>

            {/* TABS */}
            <div className="flex gap-2 bg-gray-50 dark:bg-gray-900 border border-gray-100 dark:border-gray-700 rounded-xl p-1">
              {["overview", "expenses"].map((tab) => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`px-4 py-2 rounded-lg text-xs font-bold capitalize transition-all ${activeTab === tab
                    ? "bg-white text-indigo-600 shadow-sm dark:bg-gray-800"
                    : "text-gray-400 hover:text-gray-600 dark:hover:text-white"
                    }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>
        </header>

        <div className="mb-4 rounded-xl border border-indigo-100 bg-indigo-50 p-4 text-sm text-indigo-950">
          <strong>Reporting scope</strong><InfoTip label="Complete finance report">Every order and expense is read in pages until the last page. Totals stay hidden while loading or if a page fails. Date filters use Egypt time: order creation date for sales and expense date for costs. Cash is attributed to these orders, not a bank statement. Charts show the last six months. Refresh to include recent changes.</InfoTip>
          <p>{loading ? "Loading complete history... " : "Complete history loaded: "}{orderScope.count} orders, {expenseScope.count} expenses.</p>
          {!loading && !reportError && <p>Selected dates: {dateRange.start || "First record"} to {dateRange.end || "Today"}. Loaded: {formatOverviewDate(orderScope.loadedAt)}.</p>}
          {metrics?.reconciliationCount > 0 && <p className="mt-2 text-amber-800">{metrics.reconciliationCount} orders need historical review (missing costs, estimated collections, or stored totals that differ).<InfoTip label="Historical reconciliation">Reports rebuild sales from the items so returns are deducted once. Old records are preserved. Collection flags without a recorded amount are estimates; verify them against actual payments before treating them as settled cash.</InfoTip></p>}
          {!loading && !reportError && metrics?.reconciliationRows?.length > 0 && <details className="mt-3"><summary className="cursor-pointer font-bold">Review historical differences</summary><div className="max-h-72 overflow-auto mt-2"><table className="w-full text-left text-xs"><thead><tr><th className="p-2">Order<InfoTip label="Order" /></th><th className="p-2">Needs review<InfoTip label="Needs review" /></th><th className="p-2">Rebuilt total (EGP)<InfoTip label="Rebuilt total (EGP)" /></th></tr></thead><tbody>{metrics.reconciliationRows.map(row => <tr key={row.id}><td className="p-2"><Link className="underline" href={'/orders?orderId=' + encodeURIComponent(row.id)}>{row.id}</Link></td><td className="p-2">{row.issues.map(issue => ({ missing_cost: 'Missing item cost: profit excludes affected pieces', current_cost_estimate: 'Current catalogue cost used: verify historical cost', legacy_collection_estimate: 'Old payment flags: confirm cash amount', subtotal_mismatch: 'Stored subtotal differs', total_mismatch: 'Stored total differs' })[issue]).join('; ')}</td><td className="p-2">{row.rebuiltTotal.toLocaleString()}</td></tr>)}</tbody></table></div></details>}
          <button type="button" disabled={loading} onClick={() => setRevision(value => value + 1)} className="mt-2 underline disabled:opacity-50">Refresh complete report</button>
        </div>
        {reportError ? <p role="alert" className="rounded-xl bg-rose-50 p-5 text-rose-700">The complete report could not be loaded. Refresh to try again. Partial totals are hidden.</p> : loading ? (
          <div className="flex flex-col items-center justify-center py-32 gap-3">
            <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-indigo-600" />
            <p className="text-gray-400 text-sm">Loading financial data…</p>
          </div>
        ) : activeTab === "overview" ? (
          <>
            {/* KPI CARDS */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-8">
              <KpiCard
                label={REVENUE_MODE_CONFIG[revenueMode].label}
                value={metrics?.modeRevenuePeriod}
                color={REVENUE_MODE_CONFIG[revenueMode].color}
                icon={REVENUE_MODE_CONFIG[revenueMode].icon}
                note={REVENUE_MODE_CONFIG[revenueMode].description}
              />
              <KpiCard label="Online Collected" value={metrics?.collectionsOnline} color="purple" icon="💳" note="Total from Instapay" />
              <KpiCard label="Cash Collected" value={metrics?.collectionsCash} color="emerald" icon="💵" note="Total from COD/Deposits" />
              <KpiCard label="Net Profit" value={metrics?.modeProfitPeriod} color={(metrics?.modeProfitPeriod || 0) >= 0 ? "emerald" : "rose"} icon="📊" note={`After returns, discounts, product costs and expenses (${(metrics?.totalExpensesPeriod || 0).toLocaleString()} EGP). Missing costs need review.`} />
            </div>

            {/* PERIOD SUMMARY BANNER */}
            <div className="bg-white dark:bg-[#0a0a0a] border border-gray-100 dark:border-gray-800 rounded-2xl p-6 mb-8 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xs font-black uppercase tracking-widest text-gray-400">Selected Period Summary<InfoTip label="Selected Period Summary" /></h2>
                <span className="text-[10px] font-bold uppercase tracking-widest px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400">
                  {REVENUE_MODE_CONFIG[revenueMode].icon} {REVENUE_MODE_CONFIG[revenueMode].shortLabel}
                </span>
              </div>
              <div className="grid grid-cols-3 divide-x divide-gray-100 dark:divide-gray-800">
                <div className="px-4 first:pl-0">
                  <p className="text-[10px] font-bold text-gray-400 uppercase mb-1">{REVENUE_MODE_CONFIG[revenueMode].shortLabel}</p>
                  <p className="text-2xl font-black text-indigo-600">
                    {(metrics?.modeRevenuePeriod || 0).toLocaleString()} <span className="text-sm font-normal text-gray-400">EGP</span>
                  </p>
                  <p className="text-[10px] text-gray-400 mt-1 leading-tight">{REVENUE_MODE_CONFIG[revenueMode].description}</p>
                </div>
                <SummaryFigure label="Total Expenses" value={metrics?.totalExpensesPeriod} color="rose" />
                <SummaryFigure label="Net Profit" value={metrics?.modeProfitPeriod} color={(metrics?.modeProfitPeriod || 0) >= 0 ? "emerald" : "rose"} />
              </div>
            </div>

            {/* CHARTS ROW */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
              {/* Revenue over time */}
              <div className="lg:col-span-2 bg-white dark:bg-[#0a0a0a] border border-gray-100 dark:border-gray-800 rounded-2xl p-6 shadow-sm">
                <h3 className="text-sm font-bold text-gray-800 dark:text-white mb-1">Revenue Over Time<InfoTip label="Revenue Over Time" /></h3>
                <p className="text-xs text-gray-400 mb-4">Last 6 months · <span className="font-bold text-indigo-500">{REVENUE_MODE_CONFIG[revenueMode].shortLabel}</span></p>
                <div className="h-64">
                  {revenueChartData ? (
                    <Line data={revenueChartData} options={lineOpts} />
                  ) : (
                    <EmptyChart label="No revenue data yet" />
                  )}
                </div>
              </div>

              {/* Expense distribution */}
              <div className="bg-white dark:bg-[#0a0a0a] border border-gray-100 dark:border-gray-800 rounded-2xl p-6 shadow-sm">
                <h3 className="text-sm font-bold text-gray-800 dark:text-white mb-1">Expense Distribution<InfoTip label="Expense Distribution" /></h3>
                <p className="text-xs text-gray-400 mb-4">By category</p>
                <div className="h-64">
                  {expensePieData ? (
                    <Pie data={expensePieData} options={pieOpts} />
                  ) : (
                    <EmptyChart label="No expenses recorded yet" />
                  )}
                </div>
              </div>
            </div>

            {/* Profit Trend */}
            <div className="bg-white dark:bg-[#0a0a0a] border border-gray-100 dark:border-gray-800 rounded-2xl p-6 mb-8 shadow-sm">
              <h3 className="text-sm font-bold text-gray-800 dark:text-white mb-1">Profit Trend<InfoTip label="Profit Trend" /></h3>
              <p className="text-xs text-gray-400 mb-4">Last 6 months — green = profit, red = loss · <span className="font-bold text-indigo-500">{REVENUE_MODE_CONFIG[revenueMode].shortLabel}</span></p>
              <div className="h-56">
                {profitChartData ? (
                  <Bar data={profitChartData} options={barOpts} />
                ) : (
                  <EmptyChart label="No data yet" />
                )}
              </div>
            </div>

            {/* MONTHLY REPORTS */}
            <div className="bg-white dark:bg-[#0a0a0a] border border-gray-100 dark:border-gray-800 rounded-2xl overflow-hidden shadow-sm mb-8">
              <div className="px-6 py-4 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
                <h3 className="text-sm font-bold text-gray-800 dark:text-white">Monthly Reports<InfoTip label="Monthly Reports" /></h3>
                <span className="text-[10px] font-bold uppercase tracking-widest px-2 py-1 rounded-full bg-indigo-50 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400">
                  {REVENUE_MODE_CONFIG[revenueMode].icon} {REVENUE_MODE_CONFIG[revenueMode].shortLabel}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[500px] text-left">
                  <thead>
                    <tr className="bg-gray-50/80 dark:bg-gray-800/50">
                      <th className="px-6 py-3 text-xs font-bold uppercase tracking-wider text-gray-500">Month<InfoTip label="Month" /></th>
                      <th className="px-6 py-3 text-xs font-bold uppercase tracking-wider text-gray-500 text-right">Revenue ({REVENUE_MODE_CONFIG[revenueMode].shortLabel})</th>
                      <th className="px-6 py-3 text-xs font-bold uppercase tracking-wider text-gray-500 text-right">Expenses<InfoTip label="Expenses" /></th>
                      <th className="px-6 py-3 text-xs font-bold uppercase tracking-wider text-gray-500 text-right">Net Profit<InfoTip label="Net Profit" /></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
                    {[...(metrics?.modeMonthlyReports || [])].reverse().map((row) => (
                      <tr key={row.key} className="hover:bg-gray-50/50 dark:hover:bg-gray-800/30 transition-colors">
                        <td className="px-6 py-4 text-sm font-semibold text-gray-900 dark:text-white">{row.label}</td>
                        <td className="px-6 py-4 text-sm text-right text-indigo-600 dark:text-indigo-400 font-bold">{Math.round(row.revenue).toLocaleString()} <span className="text-gray-400 font-normal">EGP</span></td>
                        <td className="px-6 py-4 text-sm text-right text-rose-600 dark:text-rose-400 font-bold">{row.expenses.toLocaleString()} <span className="text-gray-400 font-normal">EGP</span></td>
                        <td className="px-6 py-4 text-sm text-right font-black">
                          <span className={row.profit >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>
                            {row.profit >= 0 ? "+" : ""}{Math.round(row.profit).toLocaleString()} EGP
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* SMART INSIGHTS */}
            {insights.length > 0 && (
              <div className="bg-white dark:bg-[#0a0a0a] border border-gray-100 dark:border-gray-800 rounded-2xl p-6 shadow-sm mb-8">
                <h3 className="text-sm font-bold text-gray-800 dark:text-white mb-4">💡 Smart Insights<InfoTip label="💡 Smart Insights" /></h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {insights.map((ins, i) => (
                    <div key={i} className={`flex items-start gap-3 p-4 rounded-xl border text-sm font-medium ${insightColors[ins.color]}`}>
                      <span className="text-base flex-shrink-0">{ins.icon}</span>
                      <span>{ins.text}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* DAILY CASH FLOW ACTIVITY */}
            <div className="bg-white dark:bg-[#0a0a0a] border border-gray-100 dark:border-gray-800 rounded-2xl p-6 shadow-sm mb-8">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-6 gap-4">
                <h3 className="text-sm font-bold text-gray-800 dark:text-white">⏳ Today's Cash Flow Activity <span className="text-xs font-normal text-gray-400 ml-2">(Resets Daily)</span></h3>
                {metrics?.todaysActivity?.length > 0 && (
                  <div className="flex flex-wrap items-center gap-3 text-[10px] sm:text-xs font-bold font-mono bg-gray-50 dark:bg-gray-800/50 p-2 rounded-lg border border-gray-100 dark:border-gray-700">
                    <div className="flex items-center gap-2 border-r border-gray-200 dark:border-gray-700 pr-3">
                      <span className="text-purple-600 dark:text-purple-400">Online: +{metrics.todaysTotalOnlineIn.toLocaleString()}</span>
                      <span className="text-emerald-600 dark:text-emerald-400">Cash: +{metrics.todaysTotalCashIn.toLocaleString()}</span>
                    </div>
                    <span className="text-rose-600 dark:text-rose-400">Total Out: -{metrics.todaysTotalOut.toLocaleString()}</span>
                    <span className={`px-2 py-1 rounded bg-white dark:bg-[#0a0a0a] shadow-sm ${metrics.todaysNet >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                      Net To-date: {metrics.todaysNet >= 0 ? "+" : ""}{metrics.todaysNet.toLocaleString()} EGP
                    </span>
                  </div>
                )}
              </div>

              <div className="relative pl-6 border-l-2 border-gray-100 dark:border-gray-800 space-y-6">
                {!metrics?.todaysActivity || metrics.todaysActivity.length === 0 ? (
                  <p className="text-sm text-gray-400">No transactions recorded today yet. (They reset automatically at midnight.)</p>
                ) : (
                  metrics.todaysActivity.map((act) => {
                    const isOrder = act.type === 'deposit' || act.type === 'final';

                    return (
                      <div key={act.id} className="relative group">
                        <div className={`absolute -left-[31px] ${act.iconColorClass} w-8 h-8 rounded-full flex items-center justify-center border-4 border-white dark:border-[#0a0a0a] z-10`}>
                          <span className="text-sm">{act.icon}</span>
                        </div>

                        {isOrder ? (
                          <Link href="/orders" className="block -mt-2 -ml-3 p-3 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
                            <p className="text-sm font-bold text-gray-800 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                              {act.title}
                              <span className={`ml-2 text-[10px] px-1.5 py-0.5 rounded-full uppercase ${act.method === "online" ? "bg-purple-50 text-purple-600 dark:bg-purple-900/30" : "bg-gray-100 text-gray-600 dark:bg-gray-800"}`}>
                                {act.method === "online" ? "Instapay" : "Cash"}
                              </span>
                            </p>
                            <p className={`text-lg font-black ${act.textColorClass} mt-1`}>
                              {act.amount > 0 ? "+" : ""}{act.amount.toLocaleString()} <span className="text-sm font-normal">EGP</span>
                            </p>
                            <p className="text-xs text-gray-400 mt-1">
                              {new Date(act.time).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })} • Click to view order
                            </p>
                          </Link>
                        ) : (
                          <div className="-mt-2 -ml-3 p-3 rounded-xl">
                            <p className="text-sm font-bold text-gray-800 dark:text-white">{act.title}</p>
                            <p className={`text-lg font-black ${act.textColorClass} mt-1`}>
                              {act.amount > 0 ? "+" : ""}{act.amount.toLocaleString()} <span className="text-sm font-normal">EGP</span>
                            </p>
                            <p className="text-xs text-gray-400 mt-1">
                              {new Date(act.time).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                            </p>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </>
        ) : (
          /* ─── EXPENSE MANAGER TAB ─── */
          <ExpenseManager
            expenses={metrics?.expenses || []}
            user={user}
            deletingId={deletingId}
            onDelete={deleteExpense}
            onAdd={() => setShowAddModal(true)}
          />
        )}
      </div>

      {/* ADD EXPENSE MODAL */}
      {showAddModal && (
        <AddExpenseModal
          user={user}
          onClose={() => setShowAddModal(false)}
        />
      )}
    </main>
  );
}

/* ─── KPI CARD ─────────────────────────────────────────── */
function KpiCard({ label, value, color, icon, note }) {
  const colorMap = {
    indigo: "from-indigo-500 to-indigo-600",
    emerald: "from-emerald-500 to-emerald-600",
    amber: "from-amber-500 to-amber-600",
    rose: "from-rose-500 to-rose-600",
  };
  return (
    <div className="bg-white dark:bg-[#0a0a0a] border border-gray-100 dark:border-gray-800 rounded-2xl p-5 shadow-sm hover:shadow-md transition-shadow">
      <div className="flex items-center gap-3 mb-3">
        <div className={`w-9 h-9 rounded-xl bg-gradient-to-br ${colorMap[color] || colorMap.indigo} flex items-center justify-center text-base`}>
          {icon}
        </div>
        <p className="text-xs font-bold uppercase tracking-wider text-gray-400">{label}<InfoTip label={label} /></p>
      </div>
      <p className="text-2xl font-extrabold text-gray-900 dark:text-white">
        {(value ?? 0).toLocaleString()}
        <span className="text-base font-semibold text-gray-400 ml-1">EGP</span>
      </p>
      {note && <p className="text-[11px] text-gray-400 mt-1">{note}</p>}
    </div>
  );
}

/* ─── SUMMARY FIGURE ────────────────────────────────────── */
function SummaryFigure({ label, value, color }) {
  const colorMap = {
    indigo: "text-indigo-600 dark:text-indigo-400",
    rose: "text-rose-600 dark:text-rose-400",
    emerald: "text-emerald-600 dark:text-emerald-400",
  };
  return (
    <div className="px-6 text-center first:pl-0 last:pr-0">
      <p className="text-xs font-bold uppercase tracking-widest text-gray-400 mb-2">{label}<InfoTip label={label} /></p>
      <p className={`text-2xl font-extrabold ${colorMap[color]}`}>
        {(value ?? 0).toLocaleString()}
        <span className="text-sm ml-1 font-semibold text-gray-400">EGP</span>
      </p>
    </div>
  );
}

/* ─── EMPTY CHART ────────────────────────────────────────── */
function EmptyChart({ label }) {
  return (
    <div className="h-full flex flex-col items-center justify-center gap-2 text-gray-400">
      <span className="text-3xl">📭</span>
      <p className="text-sm">{label}<InfoTip label={label} /></p>
    </div>
  );
}

/* ─── EXPENSE MANAGER ────────────────────────────────────── */
function ExpenseManager({ expenses, user, deletingId, onDelete, onAdd }) {
  const [categoryFilter, setCategoryFilter] = useState("all");

  const filtered = categoryFilter === "all"
    ? expenses
    : expenses.filter((e) => e.category === categoryFilter);

  const total = filtered.reduce((s, e) => s + (e.cost || 0), 0);

  return (
    <div>
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3 flex-wrap">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="bg-white border border-gray-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 shadow-sm dark:bg-gray-800 dark:border-gray-700 dark:text-white"
          >
            <option value="all">All Categories</option>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <span className="text-sm text-gray-500 dark:text-gray-400">
            {filtered.length} record{filtered.length !== 1 ? "s" : ""} · <strong className="text-gray-900 dark:text-white">{total.toLocaleString()} EGP</strong>
          </span>
        </div>
        <button
          onClick={onAdd}
          className="flex items-center gap-2 px-5 py-2.5 bg-indigo-600 text-white rounded-xl text-sm font-bold hover:bg-indigo-700 transition-colors shadow-sm"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 4v16m8-8H4" /></svg>
          Add Expense
        </button>
      </div>

      {/* Expense table */}
      <div className="bg-white dark:bg-[#0a0a0a] border border-gray-100 dark:border-gray-800 rounded-2xl overflow-hidden shadow-sm">
        {filtered.length === 0 ? (
          <div className="py-24 text-center text-gray-400">
            <p className="text-3xl mb-2">📭</p>
            <p className="text-sm">No expenses yet. Add your first one.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left">
              <thead>
                <tr className="bg-gray-50/80 dark:bg-gray-800/50 border-b border-gray-100 dark:border-gray-800">
                  <th className="px-5 py-3 text-xs font-bold uppercase tracking-wider text-gray-500">Title<InfoTip label="Title" /></th>
                  <th className="px-5 py-3 text-xs font-bold uppercase tracking-wider text-gray-500">Category<InfoTip label="Category" /></th>
                  <th className="px-5 py-3 text-xs font-bold uppercase tracking-wider text-gray-500 text-right">Cost<InfoTip label="Cost" /></th>
                  <th className="px-5 py-3 text-xs font-bold uppercase tracking-wider text-gray-500">Date<InfoTip label="Date" /></th>
                  <th className="px-5 py-3 text-xs font-bold uppercase tracking-wider text-gray-500">Note<InfoTip label="Note" /></th>
                  <th className="px-5 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
                {filtered.map((expense) => (
                  <tr key={expense.id} className="hover:bg-gray-50/50 dark:hover:bg-gray-800/30 transition-colors group">
                    <td className="px-5 py-4 text-sm font-semibold text-gray-900 dark:text-white">{expense.title}</td>
                    <td className="px-5 py-4">
                      <CategoryBadge category={expense.category} />
                    </td>
                    <td className="px-5 py-4 text-sm font-bold text-rose-600 dark:text-rose-400 text-right">
                      {(expense.cost || 0).toLocaleString()} EGP
                    </td>
                    <td className="px-5 py-4 text-sm text-gray-500 dark:text-gray-400">
                      {expense.date ? new Date(expense.date).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—"}
                    </td>
                    <td className="px-5 py-4 text-sm text-gray-400 max-w-[200px] truncate">{expense.note || "—"}</td>
                    <td className="px-5 py-4 text-right">
                      <button
                        onClick={() => onDelete(expense.id)}
                        disabled={deletingId === expense.id}
                        className="opacity-0 group-hover:opacity-100 transition-opacity text-rose-400 hover:text-rose-600 disabled:opacity-40 p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-900/20"
                      >
                        {deletingId === expense.id ? (
                          <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" /></svg>
                        ) : (
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                        )}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ─── CATEGORY BADGE ─────────────────────────────────────── */
function CategoryBadge({ category }) {
  const catColors = {
    "Marketing": "bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300",
    "Packaging": "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
    "Shipping Costs": "bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
    "Suppliers / Inventory": "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
    "Website / Tools": "bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300",
    "Operations": "bg-orange-50 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300",
    "Other": "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400",
  };
  return (
    <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${catColors[category] || catColors["Other"]}`}>
      {category}
    </span>
  );
}

/* ─── ADD EXPENSE MODAL ──────────────────────────────────── */
function AddExpenseModal({ user, onClose }) {
  const [form, setForm] = useState({
    title: "",
    category: EXPENSE_CATEGORIES[0],
    cost: "",
    date: new Date().toISOString().slice(0, 10),
    note: "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.title || !form.cost || !form.date) {
      setError("Title, cost, and date are required.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/finance/expenses", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({
          ...form,
          cost: parseFloat(form.cost),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.details || data?.error || `HTTP ${res.status}`);
      }
      onClose();
    } catch (err) {
      setError(`Failed to save: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#0a0a0a] border dark:border-gray-800 w-full max-w-md rounded-2xl shadow-2xl animate-in fade-in zoom-in duration-200">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
          <h2 className="text-lg font-bold dark:text-white">Add Expense<InfoTip label="Add Expense" /></h2>
          <button onClick={onClose} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full transition-colors">
            <svg className="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && <p className="text-sm text-rose-600 bg-rose-50 dark:bg-rose-900/20 px-3 py-2 rounded-lg">{error}</p>}

          <div>
            <div className="flex items-center gap-1"><label className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-1.5 block">Title *</label><InfoTip label="Title *" /></div>
            <input
              type="text"
              placeholder="e.g. Facebook Ads"
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              className="w-full px-4 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-white dark:bg-gray-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="flex items-center gap-1"><label className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-1.5 block">Category *</label><InfoTip label="Category *" /></div>
              <select
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                className="w-full px-4 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-white dark:bg-gray-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              >
                {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <div className="flex items-center gap-1"><label className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-1.5 block">Cost (EGP) *</label><InfoTip label="Cost (EGP) *" /></div>
              <input
                type="number"
                placeholder="0"
                min="0"
                step="0.01"
                value={form.cost}
                onChange={(e) => setForm((f) => ({ ...f, cost: e.target.value }))}
                className="w-full px-4 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-white dark:bg-gray-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center gap-1"><label className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-1.5 block">Date *</label><InfoTip label="Date *" /></div>
            <input
              type="date"
              value={form.date}
              onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
              className="w-full px-4 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-white dark:bg-gray-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>

          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-1.5 block">Note <span className="font-normal text-gray-400">(optional)</span></label>
            <textarea
              rows={2}
              placeholder="Any additional details..."
              value={form.note}
              onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              className="w-full px-4 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-white dark:bg-gray-800 dark:text-white resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 rounded-xl text-sm font-bold hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 py-2.5 bg-indigo-600 text-white rounded-xl text-sm font-bold hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
            >
              {saving ? (
                <>
                  <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" /></svg>
                  Saving…
                </>
              ) : "Save Expense"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
