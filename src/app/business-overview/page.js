"use client";

import { useState, useMemo, useEffect } from "react";
import { collection, query, orderBy, doc } from "firebase/firestore";
import { useCollection, useDocument } from "react-firebase-hooks/firestore";
import { db } from "../../firebaseConfig";
import { useAuth } from "../../context/AuthContext";
import Link from "next/link";
import RoleGuard from "../../components/RoleGuard";
import "./print.css";

import {
  calculateItemMetrics,
  calculateClientMetrics,
  normalizeOrderForOverview,
  calculateRevenueMetrics,
  calculateCashflowMetrics,
  exportBusinessOverviewToExcel,
  validateEgyptianPhone,
} from "../../utils/businessOverviewUtils";


const EXPENSE_CATEGORIES = [
  "Marketing",
  "Packaging",
  "Shipping Costs",
  "Suppliers / Inventory",
  "Website / Tools",
  "Operations",
  "Personal",
  "Other",
];

const ORDER_STATUSES = [
  { value: "pending", label: "Pending", color: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-800" },
  { value: "confirmed", label: "Confirmed", color: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-800" },
  { value: "shipped", label: "Under Shipping", color: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-900/30 dark:text-indigo-300 dark:border-indigo-800" },
  { value: "delivered", label: "Delivered", color: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800" },
  { value: "cancelled", label: "Cancelled", color: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-900/30 dark:text-rose-300 dark:border-rose-800" },
];

export default function BusinessOverviewPage() {
  return (
    <RoleGuard allowedRoles={["admin"]}>
      <BusinessOverviewContent />
    </RoleGuard>
  );
}

function BusinessOverviewContent() {
  const { user } = useAuth();

  // Real-time Firestore Subscriptions
  const [ordersSnap, ordersLoading] = useCollection(
    query(collection(db, "orders"), orderBy("createdAt", "desc"))
  );
  const [productsSnap, productsLoading] = useCollection(collection(db, "products"));
  const [expensesSnap, expensesLoading] = useCollection(
    query(collection(db, "expenses"), orderBy("date", "desc"))
  );
  const [balancesDocSnap, balancesLoading] = useDocument(
    doc(db, "settings", "cashflowBalances")
  );

  const loading = ordersLoading || productsLoading || expensesLoading || balancesLoading;

  // Date Filter State
  const [dateFilter, setDateFilter] = useState("all"); // 'all' | 'today' | '30days' | 'month' | 'year' | 'custom'
  const [customRange, setCustomRange] = useState({ start: "", end: "" });

  // Search & Filter States
  const [itemSearch, setItemSearch] = useState("");
  const [clientSearch, setClientSearch] = useState("");
  const [orderSearch, setOrderSearch] = useState("");
  const [orderStatusFilter, setOrderStatusFilter] = useState("all");
  const [orderSourceFilter, setOrderSourceFilter] = useState("all");
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState("all");
  const [selectedTable, setSelectedTable] = useState("all"); // 'all' | 'items' | 'clients' | 'orders' | 'expenses'

  // Table Sorting States
  const [itemSort, setItemSort] = useState({ key: "total", direction: "desc" });
  const [clientSort, setClientSort] = useState({ key: "totalSpend", direction: "desc" });
  const [orderSort, setOrderSort] = useState({ key: "orderNo", direction: "desc" });
  const [expenseSort, setExpenseSort] = useState({ key: "date", direction: "desc" });

  // Table Pagination States (15 items per page)
  const [itemPage, setItemPage] = useState(1);
  const [clientPage, setClientPage] = useState(1);
  const [orderPage, setOrderPage] = useState(1);
  const [expensePage, setExpensePage] = useState(1);

  // Interactive Modals State
  const [showManualOrderModal, setShowManualOrderModal] = useState(false);
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [showBalancesModal, setShowBalancesModal] = useState(false);
  const [selectedItemDetail, setSelectedItemDetail] = useState(null);
  const [selectedClientDetail, setSelectedClientDetail] = useState(null);
  const [selectedOrderDetail, setSelectedOrderDetail] = useState(null);

  /* ─── 1. EXTRACT & FILTER BASE DATA ────────────────────────────── */
  const rawOrders = useMemo(() => {
    if (!ordersSnap) return [];
    return ordersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }, [ordersSnap]);

  const rawProducts = useMemo(() => {
    if (!productsSnap) return [];
    return productsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }, [productsSnap]);

  const rawExpenses = useMemo(() => {
    if (!expensesSnap) return [];
    return expensesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }, [expensesSnap]);

  const rawBalances = useMemo(() => {
    if (!balancesDocSnap?.exists()) return { cash: 0, vodafoneCash: 0, instaPay: 0 };
    return balancesDocSnap.data();
  }, [balancesDocSnap]);

  // Product Cost Map
  const productCostMap = useMemo(() => {
    const map = {};
    rawProducts.forEach((p) => {
      if (p.cost != null) map[p.id] = Number(p.cost) || 0;
    });
    return map;
  }, [rawProducts]);

  // Date Filtering Logic
  const getOrderDate = (o) => {
    if (o.createdAt?.toDate) return o.createdAt.toDate();
    if (o.createdAt?.seconds) return new Date(o.createdAt.seconds * 1000);
    if (typeof o.createdAt === "string") return new Date(o.createdAt);
    return new Date();
  };

  const filteredOrdersByDate = useMemo(() => {
    if (dateFilter === "all") return rawOrders;

    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);

    return rawOrders.filter((o) => {
      const d = getOrderDate(o);
      const dStr = d.toISOString().slice(0, 10);

      if (dateFilter === "today") {
        return dStr === todayStr;
      }
      if (dateFilter === "30days") {
        const past30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        return d >= past30;
      }
      if (dateFilter === "month") {
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      }
      if (dateFilter === "year") {
        return d.getFullYear() === now.getFullYear();
      }
      if (dateFilter === "custom") {
        if (customRange.start && dStr < customRange.start) return false;
        if (customRange.end && dStr > customRange.end) return false;
        return true;
      }
      return true;
    });
  }, [rawOrders, dateFilter, customRange]);

  const filteredExpensesByDate = useMemo(() => {
    if (dateFilter === "all") return rawExpenses;

    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);

    return rawExpenses.filter((e) => {
      const dStr = e.date || "";
      if (!dStr) return true;

      if (dateFilter === "today") return dStr === todayStr;
      if (dateFilter === "30days") {
        const d = new Date(dStr);
        const past30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        return d >= past30;
      }
      if (dateFilter === "month") {
        const d = new Date(dStr);
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      }
      if (dateFilter === "year") {
        return dStr.startsWith(String(now.getFullYear()));
      }
      if (dateFilter === "custom") {
        if (customRange.start && dStr < customRange.start) return false;
        if (customRange.end && dStr > customRange.end) return false;
        return true;
      }
      return true;
    });
  }, [rawExpenses, dateFilter, customRange]);

  /* ─── 2. CALCULATED BUSINESS METRICS ────────────────────────────── */
  // Items Metrics
  const itemMetrics = useMemo(() => {
    return calculateItemMetrics(rawProducts, filteredOrdersByDate);
  }, [rawProducts, filteredOrdersByDate]);

  // Clients Metrics
  const clientMetrics = useMemo(() => {
    return calculateClientMetrics(filteredOrdersByDate);
  }, [filteredOrdersByDate]);

  // Normalized Orders
  const normalizedOrders = useMemo(() => {
    return filteredOrdersByDate.map((o) => normalizeOrderForOverview(o, productCostMap));
  }, [filteredOrdersByDate, productCostMap]);

  // Revenue Metrics
  const revenueMetrics = useMemo(() => {
    return calculateRevenueMetrics(filteredOrdersByDate, filteredExpensesByDate);
  }, [filteredOrdersByDate, filteredExpensesByDate]);

  // Cashflow Metrics
  const cashflowMetrics = useMemo(() => {
    return calculateCashflowMetrics(filteredOrdersByDate, filteredExpensesByDate, rawBalances);
  }, [filteredOrdersByDate, filteredExpensesByDate, rawBalances]);

  // Total Item Profit
  const totalItemProfit = useMemo(() => {
    return itemMetrics.reduce((sum, it) => sum + (it.profit || 0), 0);
  }, [itemMetrics]);

  // Business Summary Figures
  const summary = useMemo(() => {
    const totalOrders = filteredOrdersByDate.length;
    const deliveredOrders = filteredOrdersByDate.filter((o) => o.status === "delivered").length;
    const cancelledOrders = filteredOrdersByDate.filter(
      (o) => o.status === "cancelled" || o.status === "payment_rejected"
    ).length;

    return {
      totalOrders,
      totalRevenue: revenueMetrics.revenueBeforeRefunds,
      totalExpenses: revenueMetrics.totalExpenses,
      totalProfit: totalItemProfit,
      totalRefunds: revenueMetrics.refunds,
      deliveredOrders,
      cancelledOrders,
      liquidCashFlow: cashflowMetrics.liquidCashFlow,
    };
  }, [filteredOrdersByDate, revenueMetrics, cashflowMetrics, totalItemProfit]);

  /* ─── 3. FILTERED VIEWS FOR UI TABLES ───────────────────────────── */
  const displayedItems = useMemo(() => {
    if (!itemSearch.trim()) return itemMetrics;
    const q = itemSearch.toLowerCase();
    return itemMetrics.filter(
      (it) =>
        it.itemName.toLowerCase().includes(q) ||
        it.itemCode.toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q)
    );
  }, [itemMetrics, itemSearch]);

  const displayedClients = useMemo(() => {
    if (!clientSearch.trim()) return clientMetrics;
    const q = clientSearch.toLowerCase();
    return clientMetrics.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.number.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q) ||
        c.clientCode.toLowerCase().includes(q)
    );
  }, [clientMetrics, clientSearch]);

  const displayedOrders = useMemo(() => {
    let list = normalizedOrders;

    if (orderStatusFilter !== "all") {
      list = list.filter((o) => o.status === orderStatusFilter);
    }
    if (orderSourceFilter !== "all") {
      if (orderSourceFilter === "website") {
        list = list.filter((o) => !o.isManual);
      } else if (orderSourceFilter === "manual") {
        list = list.filter((o) => o.isManual);
      } else {
        list = list.filter((o) => o.source.toLowerCase() === orderSourceFilter.toLowerCase());
      }
    }
    if (orderSearch.trim()) {
      const q = orderSearch.toLowerCase();
      list = list.filter(
        (o) =>
          o.orderNo.toLowerCase().includes(q) ||
          o.clientName.toLowerCase().includes(q) ||
          o.clientPhone.toLowerCase().includes(q) ||
          o.clientCode.toLowerCase().includes(q)
      );
    }
    return list;
  }, [normalizedOrders, orderStatusFilter, orderSourceFilter, orderSearch]);

  const displayedExpenses = useMemo(() => {
    if (expenseCategoryFilter === "all") return filteredExpensesByDate;
    return filteredExpensesByDate.filter((e) => e.category === expenseCategoryFilter);
  }, [filteredExpensesByDate, expenseCategoryFilter]);

  /* ─── 3.1 SORTED & PAGINATED DATA (15 ITEMS PER PAGE) ─────────── */
  const PAGE_SIZE = 15;

  // Sorting handlers (clicking toggles between ascending and descending)
  const handleSortToggle = (setter, pageSetter, currentSort, key, defaultDir = "desc") => {
    pageSetter(1);
    if (currentSort.key === key) {
      setter({
        key,
        direction: currentSort.direction === "asc" ? "desc" : "asc",
      });
    } else {
      setter({
        key,
        direction: defaultDir,
      });
    }
  };

  const handleItemSort = (key, defaultDir = "desc") =>
    handleSortToggle(setItemSort, setItemPage, itemSort, key, defaultDir);

  const handleClientSort = (key, defaultDir = "desc") =>
    handleSortToggle(setClientSort, setClientPage, clientSort, key, defaultDir);

  const handleOrderSort = (key, defaultDir = "desc") =>
    handleSortToggle(setOrderSort, setOrderPage, orderSort, key, defaultDir);

  const handleExpenseSort = (key, defaultDir = "desc") =>
    handleSortToggle(setExpenseSort, setExpensePage, expenseSort, key, defaultDir);

  // Reset pagination to page 1 when search filters change
  useEffect(() => {
    setItemPage(1);
  }, [itemSearch, dateFilter, customRange]);

  useEffect(() => {
    setClientPage(1);
  }, [clientSearch, dateFilter, customRange]);

  useEffect(() => {
    setOrderPage(1);
  }, [orderSearch, orderStatusFilter, orderSourceFilter, dateFilter, customRange]);

  useEffect(() => {
    setExpensePage(1);
  }, [expenseCategoryFilter, dateFilter, customRange]);

  // Sorted arrays
  const sortedItems = useMemo(() => {
    return sortTableData(displayedItems, itemSort);
  }, [displayedItems, itemSort]);

  const paginatedItems = useMemo(() => {
    const start = (itemPage - 1) * PAGE_SIZE;
    return sortedItems.slice(start, start + PAGE_SIZE);
  }, [sortedItems, itemPage]);

  const sortedClients = useMemo(() => {
    return sortTableData(displayedClients, clientSort);
  }, [displayedClients, clientSort]);

  const paginatedClients = useMemo(() => {
    const start = (clientPage - 1) * PAGE_SIZE;
    return sortedClients.slice(start, start + PAGE_SIZE);
  }, [sortedClients, clientPage]);

  const sortedOrders = useMemo(() => {
    return sortTableData(displayedOrders, orderSort, {
      items: (o) => (o.items || []).reduce((sum, it) => sum + (Number(it.qty) || 1), 0),
    });
  }, [displayedOrders, orderSort]);

  const paginatedOrders = useMemo(() => {
    const start = (orderPage - 1) * PAGE_SIZE;
    return sortedOrders.slice(start, start + PAGE_SIZE);
  }, [sortedOrders, orderPage]);

  const sortedExpenses = useMemo(() => {
    return sortTableData(displayedExpenses, expenseSort, {
      cost: (e) => Number(e.cost) || 0,
    });
  }, [displayedExpenses, expenseSort]);

  const paginatedExpenses = useMemo(() => {
    const start = (expensePage - 1) * PAGE_SIZE;
    return sortedExpenses.slice(start, start + PAGE_SIZE);
  }, [sortedExpenses, expensePage]);

  /* ─── 4. QUICK ACTIONS HANDLERS ─────────────────────────────────── */
  const handleDeleteExpense = async (expenseId) => {
    if (!confirm("Are you sure you want to delete this expense?")) return;
    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/finance/expenses", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ id: expenseId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
    } catch (err) {
      alert(`Failed to delete expense: ${err.message}`);
    }
  };

  const handleExportExcel = () => {
    exportBusinessOverviewToExcel({
      summary,
      items: sortedItems,
      clients: sortedClients,
      orders: sortedOrders,
      expenses: sortedExpenses,
      revenues: revenueMetrics,
      cashflow: cashflowMetrics,
    });
  };

  const handleExportPDF = () => {
    window.print();
  };

  return (
    <main className="min-h-screen bg-[#f8fafc] dark:bg-[#0f172a] text-slate-900 dark:text-slate-100 p-4 md:p-8 transition-colors">
      <div className="max-w-[1550px] mx-auto space-y-8 print-container">

        {/* ─── PRINT-ONLY DOCUMENT HEADER ─── */}
        <div className="hidden print-header">
          <div className="flex justify-between items-center">
            <div>
              <h1 className="text-2xl font-black tracking-tight text-indigo-950">
                Hedoomy - Business Overview & Cashflow Report
              </h1>
              <p className="text-xs text-slate-500">
                Period: {dateFilter.toUpperCase()} | Generated: {new Date().toLocaleString("en-GB")}
              </p>
            </div>
            <div className="text-right text-xs text-slate-400">
              Confidential Business Document
            </div>
          </div>
        </div>

        {/* ─── TOP BAR (Title, Date Presets & Export Actions) ─── */}
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white dark:bg-[#1e293b] p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm no-print">
          <div>
            <div className="flex items-center gap-3">
              <span className="w-3 h-3 rounded-full bg-indigo-600 animate-pulse" />
              <h1 className="text-2xl md:text-3xl font-black tracking-tight text-slate-900 dark:text-white">
                Business Overview
              </h1>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                Live Single Source
              </span>
            </div>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Consolidated real-time analytics across Items, Clients, Orders, Expenses, Revenues, and Liquid Balances.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 filter-controls">
            {/* Date Presets */}
            <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800/80 p-1 border border-slate-200 dark:border-slate-700 text-xs font-semibold">
              {[
                { id: "all", label: "All Time" },
                { id: "today", label: "Today" },
                { id: "30days", label: "30 Days" },
                { id: "month", label: "This Month" },
                { id: "year", label: "Year" },
              ].map((p) => (
                <button
                  key={p.id}
                  onClick={() => setDateFilter(p.id)}
                  className={`px-3 py-1.5 rounded-lg transition-all ${
                    dateFilter === p.id
                      ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs font-bold"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {/* Custom Range Inputs */}
            <div className="flex items-center gap-1.5 text-xs">
              <input
                type="date"
                value={customRange.start}
                onChange={(e) => {
                  setCustomRange((prev) => ({ ...prev, start: e.target.value }));
                  setDateFilter("custom");
                }}
                className="px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs outline-none focus:ring-2 focus:ring-indigo-500"
                title="Start Date"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={customRange.end}
                onChange={(e) => {
                  setCustomRange((prev) => ({ ...prev, end: e.target.value }));
                  setDateFilter("custom");
                }}
                className="px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs outline-none focus:ring-2 focus:ring-indigo-500"
                title="End Date"
              />
            </div>

            {/* Export Buttons */}
            <div className="flex items-center gap-2 ml-auto lg:ml-2">
              <button
                onClick={handleExportExcel}
                className="flex items-center gap-2 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-sm transition-all hover:scale-[1.02] cursor-pointer"
                title="Download complete formatted Excel report"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                Excel Export
              </button>

              <button
                onClick={handleExportPDF}
                className="flex items-center gap-2 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm transition-all hover:scale-[1.02] cursor-pointer"
                title="Print or Save PDF document"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                </svg>
                PDF Export
              </button>
            </div>
          </div>
        </header>

        {/* ─── QUICK MANUAL ENTRY BAR (< 1 MINUTE OPERATIONS) ─── */}
        <div className="quick-entry-bar no-print bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-indigo-500/10 dark:from-amber-900/20 dark:via-slate-800/40 dark:to-indigo-950/30 border-2 border-amber-300/60 dark:border-amber-700/40 p-4 rounded-2xl shadow-xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="p-2 bg-amber-500 text-white rounded-xl shadow-xs">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-black text-slate-900 dark:text-white uppercase tracking-wider">
                    Quick Manual Operations
                  </h3>
                  <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
                    MANUAL ENTRY &lt; 1 MIN
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Instantly log off-site orders, business expenses, or sync liquid cash balances.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                onClick={() => setShowManualOrderModal(true)}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white dark:bg-slate-800 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 rounded-xl text-xs font-bold shadow-xs transition-all hover:scale-[1.02] cursor-pointer"
              >
                <svg className="w-4 h-4 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
                </svg>
                + Manual Order
              </button>

              <button
                onClick={() => setShowExpenseModal(true)}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-800 dark:text-rose-300 border border-rose-300 dark:border-rose-700 rounded-xl text-xs font-bold shadow-xs transition-all hover:scale-[1.02] cursor-pointer"
              >
                <svg className="w-4 h-4 text-rose-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
                </svg>
                + Expense
              </button>

              <button
                onClick={() => setShowBalancesModal(true)}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-indigo-800 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-700 rounded-xl text-xs font-bold shadow-xs transition-all hover:scale-[1.02] cursor-pointer"
              >
                <svg className="w-4 h-4 text-indigo-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
                </svg>
                Sync Liquid Balances
              </button>
            </div>
          </div>
        </div>

        {/* ─── SECTION 1: BUSINESS SUMMARY (TOP KPIS) ─── */}
        <section className="report-section">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-black uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Executive Business Summary
            </h2>
            <span className="text-[11px] text-slate-400">
              Calculated dynamically from {summary.totalOrders} total orders
            </span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3 kpi-grid">
            {/* Total Orders */}
            <div className="kpi-card bg-white dark:bg-[#1e293b] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400 mb-1">
                <span>Orders</span>
                <span className="badge-auto text-[10px] bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 font-bold px-1.5 py-0.2 rounded">
                  AUTO
                </span>
              </div>
              <div className="text-2xl font-black text-slate-900 dark:text-white">
                {summary.totalOrders.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">All sales channels</div>
            </div>

            {/* Total Revenue */}
            <div className="kpi-card bg-white dark:bg-[#1e293b] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400 mb-1">
                <span>Revenue</span>
                <span className="badge-auto text-[10px] bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 font-bold px-1.5 py-0.2 rounded">
                  AUTO
                </span>
              </div>
              <div className="text-2xl font-black text-indigo-600 dark:text-indigo-400">
                {summary.totalRevenue.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Gross sales (EGP)</div>
            </div>

            {/* Total Expenses */}
            <div className="kpi-card bg-white dark:bg-[#1e293b] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400 mb-1">
                <span>Expenses</span>
                <span className="badge-manual text-[10px] bg-amber-50 dark:bg-amber-900/40 text-amber-600 dark:text-amber-300 font-bold px-1.5 py-0.2 rounded">
                  MANUAL
                </span>
              </div>
              <div className="text-2xl font-black text-rose-600 dark:text-rose-400">
                {summary.totalExpenses.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Logged costs (EGP)</div>
            </div>

            {/* Total Profit */}
            <div className="kpi-card bg-white dark:bg-[#1e293b] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400 mb-1">
                <span>Item Profit</span>
                <span className="badge-auto text-[10px] bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 font-bold px-1.5 py-0.2 rounded">
                  AUTO
                </span>
              </div>
              <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
                {summary.totalProfit.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Σ(Sold × Margin)</div>
            </div>

            {/* Total Refunds */}
            <div className="kpi-card bg-white dark:bg-[#1e293b] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400 mb-1">
                <span>Refunds</span>
                <span className="badge-auto text-[10px] bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 font-bold px-1.5 py-0.2 rounded">
                  AUTO
                </span>
              </div>
              <div className="text-2xl font-black text-amber-600 dark:text-amber-400">
                {summary.totalRefunds.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Returns deducted</div>
            </div>

            {/* Delivered */}
            <div className="kpi-card bg-white dark:bg-[#1e293b] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400 mb-1">
                <span>Delivered</span>
                <span className="text-[10px] text-emerald-600 font-bold">Fulfilled</span>
              </div>
              <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
                {summary.deliveredOrders.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Completed orders</div>
            </div>

            {/* Cancelled */}
            <div className="kpi-card bg-white dark:bg-[#1e293b] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400 mb-1">
                <span>Cancelled</span>
                <span className="text-[10px] text-rose-500 font-bold">Lost</span>
              </div>
              <div className="text-2xl font-black text-rose-500">
                {summary.cancelledOrders.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Rejected / Cancelled</div>
            </div>

            {/* Liquid Cash Flow */}
            <div className="kpi-card bg-gradient-to-br from-indigo-900 to-indigo-950 text-white p-4 rounded-2xl border border-indigo-800 shadow-xs">
              <div className="flex items-center justify-between text-xs font-bold text-indigo-200 mb-1">
                <span>Liquid Cash</span>
                <span className="badge-manual text-[10px] bg-amber-400 text-indigo-950 font-black px-1.5 py-0.2 rounded">
                  MANUAL
                </span>
              </div>
              <div className="text-2xl font-black text-amber-400">
                {summary.liquidCashFlow.toLocaleString()}
              </div>
              <div className="text-[11px] text-indigo-200 mt-1">Cash + Vodafone + InstaPay</div>
            </div>
          </div>
        </section>

        {/* ─── TABLE VIEW SELECTOR DROPDOWN ─── */}
        <div className="bg-white dark:bg-[#1e293b] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3">
            <span className="p-2 bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400 rounded-xl">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 10h18M3 14h18m-9-4v8m-7 0h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
            </span>
            <div>
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-200">
                Data Tables View
              </h3>
              <p className="text-xs text-slate-400">
                Select which business area table to display
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor="table-selector-dropdown" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Show Table:
              </label>
              <select
                id="table-selector-dropdown"
                value={selectedTable}
                onChange={(e) => setSelectedTable(e.target.value)}
                className="px-3.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer shadow-xs min-w-[220px]"
              >
                <option value="all">All Tables (View All)</option>
                <option value="items">Items Performance ({displayedItems.length})</option>
                <option value="clients">Clients Performance ({displayedClients.length})</option>
                <option value="orders">Orders Register ({displayedOrders.length})</option>
                <option value="expenses">Expenses Breakdown ({displayedExpenses.length})</option>
              </select>
            </div>

            {/* Quick-switch Tab Buttons */}
            <div className="hidden lg:flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold">
              {[
                { id: "all", label: "All Tables" },
                { id: "items", label: "Items", count: displayedItems.length },
                { id: "clients", label: "Clients", count: displayedClients.length },
                { id: "orders", label: "Orders", count: displayedOrders.length },
                { id: "expenses", label: "Expenses", count: displayedExpenses.length },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setSelectedTable(tab.id)}
                  className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                    selectedTable === tab.id
                      ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs font-black"
                      : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {tab.label}
                  {tab.count !== undefined && (
                    <span className={`ml-1.5 px-1.5 py-0.2 rounded-full text-[10px] ${
                      selectedTable === tab.id
                        ? "bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300"
                        : "bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                    }`}>
                      {tab.count}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ─── SECTION 2: ITEMS PERFORMANCE ─── */}
        <section className={`report-section bg-white dark:bg-[#1e293b] rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs ${
          selectedTable === "all" || selectedTable === "items" ? "block" : "hidden print:block"
        }`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-black text-slate-900 dark:text-white">
                  Items Performance
                </h2>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                  AUTO (Products &amp; Stock)
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Track received inventory, dispatched units, sales, costs, profit margins, and refunds per product.
              </p>
            </div>

            <div className="flex items-center gap-3 no-print">
              <input
                type="text"
                placeholder="Search items by name, code or category..."
                value={itemSearch}
                onChange={(e) => setItemSearch(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs w-64 outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <span className="text-xs text-slate-400 font-medium">
                {displayedItems.length} Products
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-700 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <SortableHeader label="Item Code" sortKey="itemCode" currentSort={itemSort} onSort={handleItemSort} defaultDir="asc" className="px-4" />
                  <SortableHeader label="Item Name" sortKey="itemName" currentSort={itemSort} onSort={handleItemSort} defaultDir="asc" className="px-4" />
                  <SortableHeader label="Received" sortKey="received" currentSort={itemSort} onSort={handleItemSort} align="right" title="Current In-Stock + Dispatched" />
                  <SortableHeader label="Dispatched" sortKey="dispatched" currentSort={itemSort} onSort={handleItemSort} align="right" title="Shipped / Delivered units" />
                  <SortableHeader label="Total Sold" sortKey="totalSold" currentSort={itemSort} onSort={handleItemSort} align="right" title="Total valid ordered units minus returned" />
                  <SortableHeader label="Refunds" sortKey="refunds" currentSort={itemSort} onSort={handleItemSort} align="right" title="Returned / refunded units" />
                  <SortableHeader label="Cost" sortKey="cost" currentSort={itemSort} onSort={handleItemSort} align="right" />
                  <SortableHeader label="Price" sortKey="price" currentSort={itemSort} onSort={handleItemSort} align="right" />
                  <SortableHeader label="Profit" sortKey="profit" currentSort={itemSort} onSort={handleItemSort} align="right" />
                  <SortableHeader label="Total Revenue" sortKey="total" currentSort={itemSort} onSort={handleItemSort} align="right" className="px-4" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {sortedItems.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-400">
                      No item records found matching criteria.
                    </td>
                  </tr>
                ) : (
                  paginatedItems.map((item) => (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors group"
                    >
                      <td className="py-3 px-4 font-mono font-bold text-slate-600 dark:text-slate-400">
                        {item.itemCode}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                        <button
                          onClick={() => setSelectedItemDetail(item)}
                          className="hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline text-left cursor-pointer flex items-center gap-1.5"
                        >
                          <span>{item.itemName}</span>
                          <svg className="w-3 h-3 opacity-0 group-hover:opacity-100 text-indigo-500 transition-opacity" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                          </svg>
                        </button>
                      </td>
                      <td className="py-3 px-3 text-right font-medium text-slate-700 dark:text-slate-300">
                        {item.received.toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-right font-medium text-slate-700 dark:text-slate-300">
                        {item.dispatched.toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-slate-900 dark:text-white">
                        {item.totalSold.toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-amber-600 dark:text-amber-400">
                        {item.refunds > 0 ? item.refunds.toLocaleString() : "—"}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-500">
                        {item.cost.toLocaleString()} EGP
                      </td>
                      <td className="py-3 px-3 text-right font-medium text-slate-900 dark:text-white">
                        {item.price.toLocaleString()} EGP
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                        {item.profit.toLocaleString()} EGP
                      </td>
                      <td className="py-3 px-4 text-right font-black text-indigo-600 dark:text-indigo-400">
                        {item.total.toLocaleString()} EGP
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <TablePagination
            currentPage={itemPage}
            totalItems={sortedItems.length}
            pageSize={PAGE_SIZE}
            onPageChange={setItemPage}
          />
        </section>

        {/* ─── SECTION 3: CLIENTS PERFORMANCE ─── */}
        <section className={`report-section bg-white dark:bg-[#1e293b] rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs ${
          selectedTable === "all" || selectedTable === "clients" ? "block" : "hidden print:block"
        }`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-black text-slate-900 dark:text-white">
                  Clients Performance
                </h2>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                  AUTO (Aggregated from Orders)
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Customer purchase totals, lifetime spend, net profitability, returns, and delivery success rates.
              </p>
            </div>

            <div className="flex items-center gap-3 no-print">
              <input
                type="text"
                placeholder="Search client name, phone or city..."
                value={clientSearch}
                onChange={(e) => setClientSearch(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs w-64 outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <span className="text-xs text-slate-400 font-medium">
                {displayedClients.length} Clients
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-700 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <SortableHeader label="Client Code" sortKey="clientCode" currentSort={clientSort} onSort={handleClientSort} defaultDir="asc" className="px-4" />
                  <SortableHeader label="Name" sortKey="name" currentSort={clientSort} onSort={handleClientSort} defaultDir="asc" className="px-4" />
                  <SortableHeader label="Phone" sortKey="number" currentSort={clientSort} onSort={handleClientSort} defaultDir="asc" />
                  <SortableHeader label="City" sortKey="city" currentSort={clientSort} onSort={handleClientSort} defaultDir="asc" />
                  <SortableHeader label="Total Orders" sortKey="totalOrders" currentSort={clientSort} onSort={handleClientSort} align="right" />
                  <SortableHeader label="Total Spend" sortKey="totalSpend" currentSort={clientSort} onSort={handleClientSort} align="right" />
                  <SortableHeader label="Total Profit" sortKey="totalProfit" currentSort={clientSort} onSort={handleClientSort} align="right" />
                  <SortableHeader label="Refunds" sortKey="totalRefunds" currentSort={clientSort} onSort={handleClientSort} align="right" />
                  <SortableHeader label="Delivered" sortKey="totalDelivered" currentSort={clientSort} onSort={handleClientSort} align="center" />
                  <SortableHeader label="Cancelled" sortKey="totalCancelled" currentSort={clientSort} onSort={handleClientSort} align="center" className="px-4" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {sortedClients.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-400">
                      No client records found.
                    </td>
                  </tr>
                ) : (
                  paginatedClients.map((client) => (
                    <tr
                      key={client.clientKey}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors group"
                    >
                      <td className="py-3 px-4 font-mono font-bold text-slate-500">
                        {client.clientCode}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                        <button
                          onClick={() => setSelectedClientDetail(client)}
                          className="hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline text-left cursor-pointer flex items-center gap-1"
                        >
                          <span>{client.name}</span>
                          <svg className="w-3 h-3 opacity-0 group-hover:opacity-100 text-indigo-500 transition-opacity" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7" />
                          </svg>
                        </button>
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300 font-mono">
                        {client.number}
                      </td>
                      <td className="py-3 px-3 text-slate-500">{client.city}</td>
                      <td className="py-3 px-3 text-right font-bold text-slate-900 dark:text-white">
                        {client.totalOrders}
                      </td>
                      <td className="py-3 px-3 text-right font-black text-indigo-600 dark:text-indigo-400">
                        {client.totalSpend.toLocaleString()} EGP
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                        {client.totalProfit.toLocaleString()} EGP
                      </td>
                      <td className="py-3 px-3 text-right font-medium text-amber-600 dark:text-amber-400">
                        {client.totalRefunds > 0 ? `${client.totalRefunds.toLocaleString()} EGP` : "—"}
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                          {client.totalDelivered}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                          {client.totalCancelled}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <TablePagination
            currentPage={clientPage}
            totalItems={sortedClients.length}
            pageSize={PAGE_SIZE}
            onPageChange={setClientPage}
          />
        </section>

        {/* ─── SECTION 4: ORDERS REGISTER ─── */}
        <section className={`report-section bg-white dark:bg-[#1e293b] rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs ${
          selectedTable === "all" || selectedTable === "orders" ? "block" : "hidden print:block"
        }`}>
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-5">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-black text-slate-900 dark:text-white">
                  Orders Register
                </h2>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                  Website (AUTO) + Instagram/Manual (MANUAL)
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Complete order registry with live status management, client attributions, and profit calculations.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 no-print">
              <input
                type="text"
                placeholder="Search order no, client, phone..."
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs w-48 outline-none focus:ring-2 focus:ring-indigo-500"
              />

              <select
                value={orderStatusFilter}
                onChange={(e) => setOrderStatusFilter(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold outline-none"
              >
                <option value="all">All Statuses</option>
                {ORDER_STATUSES.map((st) => (
                  <option key={st.value} value={st.value}>
                    {st.label}
                  </option>
                ))}
              </select>

              <select
                value={orderSourceFilter}
                onChange={(e) => setOrderSourceFilter(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold outline-none"
              >
                <option value="all">All Sources</option>
                <option value="website">Website (Auto)</option>
                <option value="manual">All Manual</option>
                <option value="instagram">Instagram</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="offline">Offline</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-700 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <SortableHeader label="Order No" sortKey="orderNo" currentSort={orderSort} onSort={handleOrderSort} className="px-4" />
                  <SortableHeader label="Source" sortKey="source" currentSort={orderSort} onSort={handleOrderSort} defaultDir="asc" />
                  <SortableHeader label="Client" sortKey="clientName" currentSort={orderSort} onSort={handleOrderSort} defaultDir="asc" className="px-4" />
                  <SortableHeader label="Items / SKU" sortKey="items" currentSort={orderSort} onSort={handleOrderSort} className="px-4" />
                  <SortableHeader label="Qty" sortKey="quantity" currentSort={orderSort} onSort={handleOrderSort} align="right" />
                  <SortableHeader label="Total Price" sortKey="totalPrice" currentSort={orderSort} onSort={handleOrderSort} align="right" />
                  <SortableHeader label="Profit" sortKey="profit" currentSort={orderSort} onSort={handleOrderSort} align="right" />
                  <SortableHeader label="Status" sortKey="status" currentSort={orderSort} onSort={handleOrderSort} align="center" defaultDir="asc" className="px-4" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {sortedOrders.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400">
                      No orders found matching filters.
                    </td>
                  </tr>
                ) : (
                  paginatedOrders.map((order) => (
                    <tr
                      key={order.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors group"
                    >
                      <td className="py-3 px-4 font-mono font-bold text-indigo-600 dark:text-indigo-400">
                        <button
                          onClick={() => setSelectedOrderDetail(order.raw)}
                          className="hover:underline text-left cursor-pointer"
                        >
                          {order.orderNo}
                        </button>
                      </td>
                      <td className="py-3 px-3">
                        {order.isManual ? (
                          <span className="badge-manual px-2 py-0.5 rounded-md text-[10px] font-black bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border border-amber-300 dark:border-amber-700 uppercase">
                            {order.source}
                          </span>
                        ) : (
                          <span className="badge-auto px-2 py-0.5 rounded-md text-[10px] font-black bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-700 uppercase">
                            Website
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {order.clientName}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          {order.clientCode} {order.clientPhone && `• ${order.clientPhone}`}
                        </div>
                      </td>
                      <td className="py-3 px-4 max-w-[220px]">
                        <div className="truncate text-slate-700 dark:text-slate-300 font-medium">
                          {order.items.map((it) => `${it.qty}x ${it.title}`).join(", ") || "Order Items"}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-slate-900 dark:text-white">
                        {order.quantity}
                      </td>
                      <td className="py-3 px-3 text-right font-black text-slate-900 dark:text-white">
                        {order.totalPrice.toLocaleString()} EGP
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                        {order.profit.toLocaleString()} EGP
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`inline-block text-[11px] font-bold px-2.5 py-1 rounded-full border ${
                            ORDER_STATUSES.find((s) => s.value === order.status)?.color ||
                            "bg-slate-100 text-slate-700 border-slate-200"
                          }`}
                        >
                          {ORDER_STATUSES.find((s) => s.value === order.status)?.label || order.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <TablePagination
            currentPage={orderPage}
            totalItems={sortedOrders.length}
            pageSize={PAGE_SIZE}
            onPageChange={setOrderPage}
          />
        </section>

        {/* ─── SECTION 5: EXPENSES BREAKDOWN ─── */}
        <section className={`report-section bg-white dark:bg-[#1e293b] rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs ${
          selectedTable === "all" || selectedTable === "expenses" ? "block" : "hidden print:block"
        }`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-black text-slate-900 dark:text-white">
                  Expenses Breakdown
                </h2>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 dark:bg-amber-900/40 text-amber-600 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                  MANUAL (Categorized Business Costs)
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Track operational costs, marketing spend, and inventory investments automatically feeding into net cashflow.
              </p>
            </div>

            <div className="flex items-center gap-3 no-print">
              <select
                value={expenseCategoryFilter}
                onChange={(e) => setExpenseCategoryFilter(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold outline-none"
              >
                <option value="all">All Categories</option>
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <button
                onClick={() => setShowExpenseModal(true)}
                className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all cursor-pointer"
              >
                + Add Expense
              </button>
            </div>
          </div>

          {/* Category Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 mb-5">
            {EXPENSE_CATEGORIES.map((cat) => {
              const catTotal = filteredExpensesByDate
                .filter((e) => e.category === cat)
                .reduce((sum, e) => sum + (Number(e.cost) || 0), 0);
              return (
                <div
                  key={cat}
                  onClick={() => setExpenseCategoryFilter(expenseCategoryFilter === cat ? "all" : cat)}
                  className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                    expenseCategoryFilter === cat
                      ? "border-rose-500 bg-rose-50/50 dark:bg-rose-950/20"
                      : "border-slate-200 dark:border-slate-800 hover:border-slate-300"
                  }`}
                >
                  <div className="text-[10px] font-bold text-slate-400 truncate uppercase">{cat}</div>
                  <div className="text-sm font-black text-rose-600 dark:text-rose-400 mt-1">
                    {catTotal.toLocaleString()} <span className="text-[9px] font-normal text-slate-400">EGP</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Expenses Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-700 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <SortableHeader label="Date" sortKey="date" currentSort={expenseSort} onSort={handleExpenseSort} className="px-4" />
                  <SortableHeader label="Category" sortKey="category" currentSort={expenseSort} onSort={handleExpenseSort} defaultDir="asc" className="px-4" />
                  <SortableHeader label="Title / Note" sortKey="title" currentSort={expenseSort} onSort={handleExpenseSort} defaultDir="asc" className="px-4" />
                  <SortableHeader label="Amount" sortKey="cost" currentSort={expenseSort} onSort={handleExpenseSort} align="right" className="px-4" />
                  <th className="py-3 px-4 text-right no-print">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {sortedExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400">
                      No expenses recorded for this selection.
                    </td>
                  </tr>
                ) : (
                  paginatedExpenses.map((exp) => (
                    <tr key={exp.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-mono text-slate-500">{exp.date || "—"}</td>
                      <td className="py-3 px-4 font-semibold">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                          {exp.category}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-700 dark:text-slate-300 font-medium">
                        {exp.title} {exp.note && <span className="text-slate-400 text-xs">({exp.note})</span>}
                      </td>
                      <td className="py-3 px-4 text-right font-black text-rose-600 dark:text-rose-400">
                        {(Number(exp.cost) || 0).toLocaleString()} EGP
                      </td>
                      <td className="py-3 px-4 text-right no-print">
                        <button
                          onClick={() => handleDeleteExpense(exp.id)}
                          className="text-slate-400 hover:text-rose-600 p-1 transition-colors cursor-pointer"
                          title="Delete expense"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <TablePagination
            currentPage={expensePage}
            totalItems={sortedExpenses.length}
            pageSize={PAGE_SIZE}
            onPageChange={setExpensePage}
          />
        </section>

        {/* ─── SECTION 6: REVENUES COMPARISON & DEDUCTIONS ─── */}
        <section className="report-section bg-white dark:bg-[#1e293b] rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs">
          <div className="mb-5">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-black text-slate-900 dark:text-white">
                Revenues Reconciliation
              </h2>
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                DYNAMIC CALCULATED ONLY (No Manual Revenue Entry)
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Live audit comparing automatic Website sales vs. Manual/Instagram sales through full refund and expense deductions.
            </p>
          </div>

          {/* Sales Channel Ratio Progress */}
          <div className="mb-6 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div className="flex justify-between text-xs font-bold mb-2">
              <span className="text-indigo-600 dark:text-indigo-400">
                Website: {revenueMetrics.websiteRevenue.toLocaleString()} EGP ({
                  revenueMetrics.revenueBeforeRefunds > 0
                    ? Math.round((revenueMetrics.websiteRevenue / revenueMetrics.revenueBeforeRefunds) * 100)
                    : 0
                }%)
              </span>
              <span className="text-amber-600 dark:text-amber-400">
                Manual / Instagram: {revenueMetrics.manualRevenue.toLocaleString()} EGP ({
                  revenueMetrics.revenueBeforeRefunds > 0
                    ? Math.round((revenueMetrics.manualRevenue / revenueMetrics.revenueBeforeRefunds) * 100)
                    : 0
                }%)
              </span>
            </div>
            <div className="w-full h-3 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden flex">
              <div
                style={{
                  width: `${
                    revenueMetrics.revenueBeforeRefunds > 0
                      ? (revenueMetrics.websiteRevenue / revenueMetrics.revenueBeforeRefunds) * 100
                      : 50
                  }%`,
                }}
                className="bg-indigo-600 h-full transition-all duration-500"
              />
              <div
                style={{
                  width: `${
                    revenueMetrics.revenueBeforeRefunds > 0
                      ? (revenueMetrics.manualRevenue / revenueMetrics.revenueBeforeRefunds) * 100
                      : 50
                  }%`,
                }}
                className="bg-amber-500 h-full transition-all duration-500"
              />
            </div>
          </div>

          {/* Financial Calculation Steps */}
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/30">
              <span className="text-[10px] font-bold uppercase text-slate-400">1. Gross Revenue</span>
              <div className="text-xl font-black text-slate-900 dark:text-white mt-1">
                {revenueMetrics.revenueBeforeRefunds.toLocaleString()} EGP
              </div>
              <p className="text-[11px] text-slate-500 mt-1">Website + Manual Orders</p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/30">
              <span className="text-[10px] font-bold uppercase text-amber-500">2. Less: Refunds</span>
              <div className="text-xl font-black text-amber-600 dark:text-amber-400 mt-1">
                -{revenueMetrics.refunds.toLocaleString()} EGP
              </div>
              <p className="text-[11px] text-slate-500 mt-1">Returns from orders</p>
            </div>

            <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/40 dark:bg-indigo-950/30">
              <span className="text-[10px] font-bold uppercase text-indigo-500">3. Net Revenue</span>
              <div className="text-xl font-black text-indigo-700 dark:text-indigo-300 mt-1">
                {revenueMetrics.revenueAfterRefunds.toLocaleString()} EGP
              </div>
              <p className="text-[11px] text-slate-500 mt-1">After deducting returns</p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/30">
              <span className="text-[10px] font-bold uppercase text-rose-500">4. Less: Expenses</span>
              <div className="text-xl font-black text-rose-600 dark:text-rose-400 mt-1">
                -{revenueMetrics.totalExpenses.toLocaleString()} EGP
              </div>
              <p className="text-[11px] text-slate-500 mt-1">All logged expenses</p>
            </div>

            <div className="p-4 rounded-xl border-2 border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/30">
              <span className="text-[10px] font-black uppercase text-emerald-600 dark:text-emerald-400">
                5. Revenue After Expenses
              </span>
              <div className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
                {revenueMetrics.revenueAfterExpenses.toLocaleString()} EGP
              </div>
              <p className="text-[11px] text-slate-500 mt-1">Net operational yield</p>
            </div>
          </div>
        </section>

        {/* ─── SECTION 7: OVERALL CASHFLOW ─── */}
        <section className="report-section bg-gradient-to-b from-white to-slate-50 dark:from-[#1e293b] dark:to-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-black text-slate-900 dark:text-white">
                  Overall Cashflow &amp; Liquid Balances
                </h2>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
                  REAL-WORLD BALANCES (MANUAL)
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Every pound accounted for: Real-world liquid balances, pending cash in transit, and dynamic operational cashflow.
              </p>
            </div>

            <button
              onClick={() => setShowBalancesModal(true)}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all cursor-pointer no-print self-start"
            >
              Update Liquid Balances
            </button>
          </div>

          {/* Liquid Balances Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xs">
              <div className="flex items-center justify-between text-xs text-slate-400 font-bold mb-1">
                <span>Cash on Hand</span>
                <span className="text-[10px] px-1.5 py-0.2 bg-amber-50 dark:bg-amber-900/30 text-amber-600 font-black rounded">MANUAL</span>
              </div>
              <div className="text-2xl font-black text-slate-900 dark:text-white">
                {cashflowMetrics.cash.toLocaleString()} <span className="text-sm font-normal text-slate-400">EGP</span>
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xs">
              <div className="flex items-center justify-between text-xs text-slate-400 font-bold mb-1">
                <span>Vodafone Cash</span>
                <span className="text-[10px] px-1.5 py-0.2 bg-rose-50 dark:bg-rose-900/30 text-rose-600 font-black rounded">MANUAL</span>
              </div>
              <div className="text-2xl font-black text-rose-600 dark:text-rose-400">
                {cashflowMetrics.vodafoneCash.toLocaleString()} <span className="text-sm font-normal text-slate-400">EGP</span>
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xs">
              <div className="flex items-center justify-between text-xs text-slate-400 font-bold mb-1">
                <span>InstaPay Balance</span>
                <span className="text-[10px] px-1.5 py-0.2 bg-purple-50 dark:bg-purple-900/30 text-purple-600 font-black rounded">MANUAL</span>
              </div>
              <div className="text-2xl font-black text-purple-600 dark:text-purple-400">
                {cashflowMetrics.instaPay.toLocaleString()} <span className="text-sm font-normal text-slate-400">EGP</span>
              </div>
            </div>

            <div className="p-4 rounded-xl border-2 border-indigo-600 bg-indigo-50/30 dark:bg-indigo-950/40 shadow-xs">
              <div className="flex items-center justify-between text-xs font-black text-indigo-700 dark:text-indigo-300 mb-1">
                <span>Total Liquid Cash</span>
                <span className="text-[10px] px-1.5 py-0.2 bg-indigo-600 text-white font-black rounded">SUM</span>
              </div>
              <div className="text-2xl font-black text-indigo-700 dark:text-indigo-300">
                {cashflowMetrics.liquidCashFlow.toLocaleString()} <span className="text-sm font-normal">EGP</span>
              </div>
            </div>
          </div>

          {/* Under Shipping & Flow Reconciliation */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Orders Under Shipping */}
            <div className="p-4 rounded-xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/50 dark:bg-amber-950/20">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase text-amber-800 dark:text-amber-300">
                  Orders Under Shipping
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-200 dark:bg-amber-800 text-amber-900 dark:text-amber-100">
                  {cashflowMetrics.underShippingCount} orders
                </span>
              </div>
              <div className="text-2xl font-black text-amber-700 dark:text-amber-300 mt-2">
                {cashflowMetrics.underShippingTotal.toLocaleString()} EGP
              </div>
              <p className="text-xs text-amber-700/80 dark:text-amber-400 mt-1">
                In-transit capital currently with couriers. Not assumed liquid until confirmed delivered.
              </p>
            </div>

            {/* Current Cash Flow */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase text-slate-700 dark:text-slate-300">
                  Current Cash Flow
                </span>
                <span className="badge-auto text-[10px] px-1.5 py-0.2 bg-indigo-100 text-indigo-700 font-bold rounded">
                  Revenue - Expenses
                </span>
              </div>
              <div className="text-2xl font-black text-slate-900 dark:text-white mt-2">
                {cashflowMetrics.currentCashFlow.toLocaleString()} EGP
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Dynamic net cash generated from closed sales after expenses.
              </p>
            </div>

            {/* Total Item Profit */}
            <div className="p-4 rounded-xl border border-emerald-300/80 dark:border-emerald-700/60 bg-emerald-50/50 dark:bg-emerald-950/20">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase text-emerald-800 dark:text-emerald-300">
                  Cumulative Item Profit
                </span>
                <span className="badge-auto text-[10px] px-1.5 py-0.2 bg-emerald-200 text-emerald-900 font-bold rounded">
                  Sum of Items
                </span>
              </div>
              <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-2">
                {totalItemProfit.toLocaleString()} EGP
              </div>
              <p className="text-xs text-emerald-700/80 dark:text-emerald-400 mt-1">
                Direct product margins across all verified delivered &amp; confirmed items.
              </p>
            </div>
          </div>
        </section>

      </div>

      {/* ─── MODAL: QUICK MANUAL ORDER ─── */}
      {showManualOrderModal && (
        <QuickManualOrderModal
          products={rawProducts}
          onClose={() => setShowManualOrderModal(false)}
        />
      )}

      {/* ─── MODAL: QUICK EXPENSE ─── */}
      {showExpenseModal && (
        <QuickExpenseModal
          onClose={() => setShowExpenseModal(false)}
        />
      )}

      {/* ─── MODAL: UPDATE CASH BALANCES ─── */}
      {showBalancesModal && (
        <UpdateCashBalancesModal
          currentBalances={rawBalances}
          onClose={() => setShowBalancesModal(false)}
        />
      )}

      {/* ─── MODAL: ITEM DETAIL ─── */}
      {selectedItemDetail && (
        <ItemDetailModal
          item={selectedItemDetail}
          onClose={() => setSelectedItemDetail(null)}
        />
      )}

      {/* ─── MODAL: CLIENT HISTORY ─── */}
      {selectedClientDetail && (
        <ClientDetailModal
          client={selectedClientDetail}
          onClose={() => setSelectedClientDetail(null)}
          onSelectOrder={(order) => {
            setSelectedClientDetail(null);
            setSelectedOrderDetail(order);
          }}
        />
      )}

      {/* ─── MODAL: ORDER DETAILS ─── */}
      {selectedOrderDetail && (
        <OrderDetailModal
          order={selectedOrderDetail}
          onClose={() => setSelectedOrderDetail(null)}
        />
      )}
    </main>
  );
}

/* ────────────────────────────────────────────────────────────────── */
/* ─── MODAL COMPONENTS ───────────────────────────────────────────── */
/* ────────────────────────────────────────────────────────────────── */

/* 1. QUICK MANUAL ORDER MODAL */
function QuickManualOrderModal({ products = [], onClose }) {
  const { user } = useAuth();
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [clientCity, setClientCity] = useState("Cairo");
  const [clientAddress, setClientAddress] = useState("");
  const [source, setSource] = useState("instagram");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [paymentPaid, setPaymentPaid] = useState(false);
  const [status, setStatus] = useState("pending");
  const [orderNumber, setOrderNumber] = useState("");
  const [shippingFee, setShippingFee] = useState(0);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const createNewItem = (p = null) => {
    if (p) {
      const v = p.variants?.[0];
      return {
        id: Math.random().toString(36).substring(2, 9),
        productId: p.id,
        variantId: v?.id || "default",
        title: p.title || "",
        price: Number(p.price) || 0,
        qty: 1,
        maxStock: v ? Number(v.stock) || 0 : Number(p.totalStock) || 0,
        cost: Number(p.cost) || 0,
        color: v?.color || "",
        size: v?.size || "",
        image: p.images?.[0] || "",
        isCustom: false,
      };
    }
    return {
      id: Math.random().toString(36).substring(2, 9),
      productId: "",
      variantId: "default",
      title: "",
      price: 0,
      qty: 1,
      maxStock: null,
      cost: 0,
      color: "",
      size: "",
      image: "",
      isCustom: true,
    };
  };

  const [items, setItems] = useState(() => [createNewItem(products[0] || null)]);

  // Real-time phone validation
  const phoneValidation = useMemo(() => {
    if (!clientPhone.trim()) return { isValid: false, message: "" };
    return validateEgyptianPhone(clientPhone);
  }, [clientPhone]);

  // Handle item modifications
  const handleAddItem = () => {
    setItems((prev) => [...prev, createNewItem(products[0] || null)]);
  };

  const handleRemoveItem = (index) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleProductChange = (index, productId) => {
    setItems((prev) => {
      const updated = [...prev];
      if (!productId || productId === "custom") {
        updated[index] = {
          ...updated[index],
          productId: "",
          variantId: "default",
          title: "",
          price: 0,
          maxStock: null,
          cost: 0,
          color: "",
          size: "",
          image: "",
          isCustom: true,
        };
      } else {
        const prod = products.find((p) => p.id === productId);
        if (prod) {
          const v = prod.variants?.[0];
          updated[index] = {
            ...updated[index],
            productId: prod.id,
            variantId: v?.id || "default",
            title: prod.title || "",
            price: Number(prod.price) || 0,
            maxStock: v ? Number(v.stock) || 0 : Number(prod.totalStock) || 0,
            cost: Number(prod.cost) || 0,
            color: v?.color || "",
            size: v?.size || "",
            image: prod.images?.[0] || "",
            isCustom: false,
          };
        }
      }
      return updated;
    });
  };

  const handleVariantChange = (index, variantId) => {
    setItems((prev) => {
      const updated = [...prev];
      const it = updated[index];
      const prod = products.find((p) => p.id === it.productId);
      if (prod && prod.variants) {
        const v = prod.variants.find((vr) => vr.id === variantId);
        if (v) {
          updated[index] = {
            ...it,
            variantId: v.id,
            color: v.color || "",
            size: v.size || "",
            maxStock: Number(v.stock) || 0,
          };
        }
      }
      return updated;
    });
  };

  const handleItemFieldChange = (index, field, val) => {
    setItems((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: val };
      return updated;
    });
  };

  // Financial calculations
  const subtotal = useMemo(() => {
    return items.reduce((sum, it) => sum + (Number(it.price) || 0) * (Number(it.qty) || 1), 0);
  }, [items]);

  const grandTotal = useMemo(() => {
    return Math.max(0, subtotal + (Number(shippingFee) || 0));
  }, [subtotal, shippingFee]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (!clientName.trim() || clientName.trim().length < 2) {
      setError("Customer name must be at least 2 characters.");
      return;
    }

    const phoneCheck = validateEgyptianPhone(clientPhone);
    if (!phoneCheck.isValid) {
      setError(phoneCheck.message || "Please enter a valid Egyptian phone number.");
      return;
    }

    if (!clientCity.trim()) {
      setError("Delivery city is required.");
      return;
    }

    if (!clientAddress.trim() || clientAddress.trim().length < 3) {
      setError("Detailed delivery address is required.");
      return;
    }

    if (!items || items.length === 0) {
      setError("Please add at least one item.");
      return;
    }

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it.title.trim()) {
        setError(`Item #${i + 1} must have a title.`);
        return;
      }
      if (Number(it.qty) < 1) {
        setError(`Item #${i + 1} quantity must be at least 1.`);
        return;
      }
      if (Number(it.price) < 0) {
        setError(`Item #${i + 1} price cannot be negative.`);
        return;
      }
    }

    setSaving(true);
    try {
      const token = await user.getIdToken();
      const payload = {
        orderNumber: orderNumber.trim() || undefined,
        client: {
          name: clientName.trim(),
          phone: phoneCheck.normalized,
          city: clientCity.trim(),
          address: clientAddress.trim(),
        },
        items: items.map((it) => ({
          productId: it.productId || "manual_item",
          variantId: it.variantId || "default",
          title: it.title.trim(),
          qty: Number(it.qty) || 1,
          price: Number(it.price) || 0,
          cost: Number(it.cost) || 0,
          color: it.color || "",
          size: it.size || "",
          image: it.image || "",
        })),
        totals: {
          subtotal,
          shipping: Number(shippingFee) || 0,
          discount: 0,
          total: grandTotal,
        },
        payment: {
          method: paymentMethod,
          paid: Boolean(paymentPaid || status === "delivered"),
          fullyPaid: Boolean(paymentPaid && status === "delivered"),
          depositAmount: 0,
        },
        status,
        source,
        note: note.trim(),
      };

      const res = await fetch("/api/orders/manual", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const quickCities = ["Cairo", "Giza", "Alexandria", "Mansoura", "Tanta", "Zagazig"];

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-3 md:p-6 overflow-y-auto">
      <div className="bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-800 w-full max-w-3xl rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 my-auto flex flex-col max-h-[95vh]">
        {/* HEADER */}
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-amber-50/40 dark:bg-amber-950/20 flex-shrink-0">
          <div className="flex items-center gap-3">
            <span className="p-2 bg-amber-500 text-white rounded-xl shadow-xs">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
              </svg>
            </span>
            <div>
              <h3 className="font-black text-slate-900 dark:text-white text-base">Create Manual Order</h3>
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Multi-item order with real-time stock deduction & full website sync
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer">
            ✕
          </button>
        </div>

        {/* FORM CONTENT */}
        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-6 text-xs custom-scrollbar flex-1">
          {error && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl font-medium flex items-center gap-2">
              <svg className="w-4 h-4 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
              </svg>
              <span>{error}</span>
            </div>
          )}

          {/* 1. CUSTOMER DETAILS */}
          <div className="bg-slate-50/80 dark:bg-slate-800/40 p-4 rounded-xl border border-slate-200/80 dark:border-slate-700/60 space-y-3">
            <div className="flex items-center gap-2 mb-1">
              <span className="w-2 h-2 rounded-full bg-indigo-500"></span>
              <h4 className="font-black text-slate-900 dark:text-white uppercase tracking-wider text-[11px]">
                1. Customer & Delivery Information
              </h4>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Customer Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Mahmoud Hassan"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-slate-700 dark:text-slate-300">
                    Phone Number (Egypt) <span className="text-rose-500">*</span>
                  </label>
                  {clientPhone && (
                    <span className={`text-[10px] font-bold ${phoneValidation.isValid ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"}`}>
                      {phoneValidation.isValid ? `✓ Valid (${phoneValidation.normalized})` : "✕ Invalid"}
                    </span>
                  )}
                </div>
                <input
                  type="tel"
                  required
                  placeholder="010xxxxxxxx or 011 / 012 / 015"
                  value={clientPhone}
                  onChange={(e) => setClientPhone(e.target.value)}
                  className={`w-full px-3 py-2 bg-white dark:bg-slate-800 border rounded-xl outline-none transition-all ${
                    !clientPhone
                      ? "border-slate-200 dark:border-slate-700"
                      : phoneValidation.isValid
                      ? "border-emerald-400 focus:ring-2 focus:ring-emerald-500"
                      : "border-rose-300 focus:ring-2 focus:ring-rose-500"
                  }`}
                />
                {!phoneValidation.isValid && clientPhone.trim().length > 0 && (
                  <p className="text-[10px] text-rose-500 mt-1">
                    Must be 11 digits starting with 010, 011, 012, or 015.
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  City / Governorate <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Cairo"
                  value={clientCity}
                  onChange={(e) => setClientCity(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {quickCities.map((c) => (
                    <button
                      type="button"
                      key={c}
                      onClick={() => setClientCity(c)}
                      className={`text-[9px] px-1.5 py-0.5 rounded border ${
                        clientCity === c
                          ? "bg-indigo-100 text-indigo-700 border-indigo-300 dark:bg-indigo-900/50 dark:text-indigo-300 dark:border-indigo-700"
                          : "bg-white text-slate-500 border-slate-200 hover:bg-slate-100 dark:bg-slate-800 dark:border-slate-700"
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Street Address, Building & Apt <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 15 El-Tahrir St, 3rd floor, Apt 6"
                  value={clientAddress}
                  onChange={(e) => setClientAddress(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
          </div>

          {/* 2. MULTI-ITEM ORDER BUILDER */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                <h4 className="font-black text-slate-900 dark:text-white uppercase tracking-wider text-[11px]">
                  2. Order Items ({items.length})
                </h4>
              </div>
              <button
                type="button"
                onClick={handleAddItem}
                className="px-3 py-1 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 hover:bg-amber-100 rounded-lg font-bold text-xs flex items-center gap-1 transition-colors border border-amber-200 dark:border-amber-800/60 cursor-pointer"
              >
                <span>+ Add Another Item</span>
              </button>
            </div>

            <div className="space-y-3">
              {items.map((item, index) => {
                const selectedProd = products.find((p) => p.id === item.productId);
                const hasVariants = Boolean(selectedProd?.variants && selectedProd.variants.length > 0);
                const isOutOfStock = item.maxStock !== null && item.maxStock <= 0;
                const exceedsStock = item.maxStock !== null && item.qty > item.maxStock;

                return (
                  <div
                    key={item.id}
                    className="p-4 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xs relative space-y-3"
                  >
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-700 pb-2">
                      <div className="flex items-center gap-2">
                        <span className="font-black text-slate-700 dark:text-slate-300">
                          Item #{index + 1}
                        </span>
                        {item.maxStock !== null && (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              isOutOfStock
                                ? "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300"
                                : exceedsStock
                                ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
                                : "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
                            }`}
                          >
                            {isOutOfStock
                              ? "⚠️ Out of Stock (0)"
                              : exceedsStock
                              ? `⚠️ Requested (${item.qty}) > Stock (${item.maxStock})`
                              : `✓ In Stock (${item.maxStock})`}
                          </span>
                        )}
                      </div>
                      {items.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(index)}
                          className="text-rose-500 hover:text-rose-700 p-1 rounded-md hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                          title="Remove item"
                        >
                          ✕ Remove
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      {/* Product Selector */}
                      <div className="sm:col-span-6">
                        <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                          Product
                        </label>
                        <select
                          value={item.productId || (item.isCustom ? "custom" : "")}
                          onChange={(e) => handleProductChange(index, e.target.value)}
                          className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                        >
                          <option value="">-- Choose from Catalog --</option>
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.title} ({p.price} EGP) — Stock: {p.totalStock ?? 0}
                            </option>
                          ))}
                          <option value="custom">✏️ Custom / Unlisted Item</option>
                        </select>
                      </div>

                      {/* Variant Selector or Custom Title */}
                      {item.isCustom ? (
                        <div className="sm:col-span-6">
                          <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                            Custom Item Title <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            placeholder="e.g. Handmade Leather Belt"
                            value={item.title}
                            onChange={(e) => handleItemFieldChange(index, "title", e.target.value)}
                            className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                      ) : hasVariants ? (
                        <div className="sm:col-span-6">
                          <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                            Variant (Size / Color)
                          </label>
                          <select
                            value={item.variantId}
                            onChange={(e) => handleVariantChange(index, e.target.value)}
                            className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                          >
                            {selectedProd.variants.map((v, vIdx) => (
                              <option key={v.id || vIdx} value={v.id}>
                                {v.title || `${v.color || ""} ${v.size || ""}`.trim() || `Variant ${vIdx + 1}`} ({v.stock} in stock)
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <div className="sm:col-span-6">
                          <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                            Item Title
                          </label>
                          <input
                            type="text"
                            value={item.title}
                            onChange={(e) => handleItemFieldChange(index, "title", e.target.value)}
                            className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                      )}
                    </div>

                    {/* Pricing & Quantity Row */}
                    <div className="grid grid-cols-3 gap-3 pt-1">
                      <div>
                        <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                          Unit Price (EGP) <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          required
                          value={item.price}
                          onChange={(e) => handleItemFieldChange(index, "price", Number(e.target.value))}
                          className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-bold"
                        />
                      </div>

                      <div>
                        <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                          Quantity <span className="text-rose-500">*</span>
                        </label>
                        <div className="flex items-center">
                          <button
                            type="button"
                            onClick={() => handleItemFieldChange(index, "qty", Math.max(1, (Number(item.qty) || 1) - 1))}
                            className="px-2.5 py-2 bg-slate-200 dark:bg-slate-700 rounded-l-xl font-bold hover:bg-slate-300 transition-colors"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            min="1"
                            required
                            value={item.qty}
                            onChange={(e) => handleItemFieldChange(index, "qty", Math.max(1, Number(e.target.value) || 1))}
                            className="w-full text-center py-2 bg-slate-50 dark:bg-slate-900 border-y border-slate-200 dark:border-slate-700 font-bold outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleItemFieldChange(index, "qty", (Number(item.qty) || 1) + 1)}
                            className="px-2.5 py-2 bg-slate-200 dark:bg-slate-700 rounded-r-xl font-bold hover:bg-slate-300 transition-colors"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                          Line Subtotal
                        </label>
                        <div className="px-3 py-2 bg-slate-100 dark:bg-slate-900/60 rounded-xl font-black text-indigo-600 dark:text-indigo-400 text-sm">
                          {((Number(item.price) || 0) * (Number(item.qty) || 1)).toLocaleString()} EGP
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. ORDER SETTINGS & CHANNELS */}
          <div className="bg-slate-50/80 dark:bg-slate-800/40 p-4 rounded-xl border border-slate-200/80 dark:border-slate-700/60 space-y-3">
            <div className="flex items-center gap-2 mb-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
              <h4 className="font-black text-slate-900 dark:text-white uppercase tracking-wider text-[11px]">
                3. Channel, Payment & Status
              </h4>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Channel Source</label>
                <select
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="instagram">Instagram</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="facebook">Facebook</option>
                  <option value="offline">Offline / Store</option>
                  <option value="phone">Phone Call</option>
                  <option value="manual">Other Manual</option>
                </select>
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Payment Method</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                >
                  <option value="cash">Cash on Delivery (COD)</option>
                  <option value="online">InstaPay / Bank Transfer</option>
                </select>
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Payment Status</label>
                <select
                  value={paymentPaid ? "paid" : "unpaid"}
                  onChange={(e) => setPaymentPaid(e.target.value === "paid")}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold"
                >
                  <option value="unpaid">⏳ Unpaid / Pending</option>
                  <option value="paid">✅ Paid / Collected</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Initial Order Status</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-semibold"
                >
                  <option value="pending">Pending</option>
                  <option value="confirmed">Confirmed</option>
                  <option value="shipped">Under Shipping</option>
                  <option value="delivered">Delivered</option>
                </select>
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Shipping Fee (EGP)</label>
                <input
                  type="number"
                  min="0"
                  value={shippingFee}
                  onChange={(e) => setShippingFee(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Custom Order # (Optional)</label>
                <input
                  type="text"
                  placeholder="Auto-generated if empty"
                  value={orderNumber}
                  onChange={(e) => setOrderNumber(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>

            <div>
              <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Order Note (Optional)</label>
              <input
                type="text"
                placeholder="e.g. Special packaging requested, deliver before 5 PM"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
              />
            </div>
          </div>

          {/* 4. FINANCIAL SUMMARY */}
          <div className="p-4 bg-slate-100 dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-6">
              <div>
                <span className="text-slate-500 dark:text-slate-400 text-[10px] font-bold uppercase block">Items Subtotal</span>
                <span className="font-bold text-slate-900 dark:text-white text-sm">
                  {subtotal.toLocaleString()} EGP
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 text-[10px] font-bold uppercase block">Shipping</span>
                <span className="font-bold text-slate-900 dark:text-white text-sm">
                  {Number(shippingFee || 0).toLocaleString()} EGP
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase">Grand Total:</span>
              <span className="text-xl font-black text-indigo-600 dark:text-indigo-400">
                {grandTotal.toLocaleString()} EGP
              </span>
            </div>
          </div>

          {/* FOOTER ACTIONS */}
          <div className="flex justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 font-bold rounded-xl transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2.5 bg-amber-500 hover:bg-amber-600 active:scale-95 text-white font-black rounded-xl shadow-md hover:shadow-lg transition-all disabled:opacity-50 flex items-center gap-2 cursor-pointer"
            >
              {saving ? (
                <>
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                  <span>Saving Order & Deducting Stock...</span>
                </>
              ) : (
                <>
                  <span>Create Manual Order ({grandTotal.toLocaleString()} EGP)</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* 2. QUICK EXPENSE MODAL */
function QuickExpenseModal({ onClose }) {
  const { user } = useAuth();
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [amount, setAmount] = useState("");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!amount || Number(amount) <= 0) {
      setError("Please enter a valid expense amount.");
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
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: title.trim() || `${category} Expense`,
          category,
          cost: Number(amount),
          date,
          note: "",
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-800 w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-rose-50/40 dark:bg-rose-950/20">
          <div className="flex items-center gap-2">
            <span className="p-1.5 bg-rose-500 text-white rounded-lg">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
              </svg>
            </span>
            <div>
              <h3 className="font-bold text-slate-900 dark:text-white">Quick Add Expense</h3>
              <p className="text-xs text-rose-700 dark:text-rose-400">Category → Amount → Save in &lt; 30s</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer">
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs">
          {error && <div className="p-3 bg-rose-50 text-rose-700 rounded-xl font-medium">{error}</div>}

          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Category *</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-semibold"
            >
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Amount (EGP) *</label>
            <input
              type="number"
              required
              min="1"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-base font-bold text-rose-600"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Title / Description (Optional)</label>
            <input
              type="text"
              placeholder="e.g. Meta Ads Week 2"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Date</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-bold rounded-xl"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl shadow-xs transition-all disabled:opacity-50 cursor-pointer"
            >
              {saving ? "Saving..." : "Save Expense"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* 3. UPDATE CASH BALANCES MODAL */
function UpdateCashBalancesModal({ currentBalances = {}, onClose }) {
  const { user } = useAuth();
  const [cash, setCash] = useState(currentBalances.cash || "");
  const [vodafoneCash, setVodafoneCash] = useState(currentBalances.vodafoneCash || "");
  const [instaPay, setInstaPay] = useState(currentBalances.instaPay || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const total = (Number(cash) || 0) + (Number(vodafoneCash) || 0) + (Number(instaPay) || 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError("");

    try {
      const token = await user.getIdToken();
      const res = await fetch("/api/finance/balances", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          cash: Number(cash) || 0,
          vodafoneCash: Number(vodafoneCash) || 0,
          instaPay: Number(instaPay) || 0,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-800 w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-indigo-50/40 dark:bg-indigo-950/20">
          <div className="flex items-center gap-2">
            <span className="p-1.5 bg-indigo-600 text-white rounded-lg">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
              </svg>
            </span>
            <div>
              <h3 className="font-bold text-slate-900 dark:text-white">Update Liquid Cash Balances</h3>
              <p className="text-xs text-indigo-700 dark:text-indigo-400">Cash → Vodafone Cash → InstaPay → Save</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer">
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs">
          {error && <div className="p-3 bg-rose-50 text-rose-700 rounded-xl font-medium">{error}</div>}

          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Cash on Hand (EGP)</label>
            <input
              type="number"
              min="0"
              placeholder="0.00"
              value={cash}
              onChange={(e) => setCash(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Vodafone Cash (EGP)</label>
            <input
              type="number"
              min="0"
              placeholder="0.00"
              value={vodafoneCash}
              onChange={(e) => setVodafoneCash(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold text-rose-600"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">InstaPay Balance (EGP)</label>
            <input
              type="number"
              min="0"
              placeholder="0.00"
              value={instaPay}
              onChange={(e) => setInstaPay(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold text-purple-600"
            />
          </div>

          <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex justify-between items-center">
            <span className="font-black text-slate-700 dark:text-slate-300">Total Liquid Cash:</span>
            <span className="text-base font-black text-indigo-600 dark:text-indigo-400">{total.toLocaleString()} EGP</span>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-bold rounded-xl"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-xs transition-all disabled:opacity-50 cursor-pointer"
            >
              {saving ? "Saving..." : "Save Balances"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* 4. ITEM DETAIL MODAL */
function ItemDetailModal({ item, onClose }) {
  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-800 w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 max-h-[90vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/50">
          <div>
            <span className="font-mono text-xs text-slate-400">{item.itemCode}</span>
            <h3 className="text-base font-black text-slate-900 dark:text-white">{item.itemName}</h3>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href={`/products/edit/${item.id}`}
              className="px-3 py-1 bg-indigo-50 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 rounded-lg text-xs font-bold hover:bg-indigo-100"
            >
              Edit Product
            </Link>
            <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer">
              ✕
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto space-y-6 text-xs custom-scrollbar">
          {/* Performance Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
              <span className="text-slate-400 text-[10px] font-bold uppercase">Current Stock</span>
              <div className="text-lg font-black text-slate-900 dark:text-white mt-0.5">{item.currentStock} units</div>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
              <span className="text-slate-400 text-[10px] font-bold uppercase">Total Dispatched</span>
              <div className="text-lg font-black text-indigo-600 dark:text-indigo-400 mt-0.5">{item.dispatched} units</div>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
              <span className="text-slate-400 text-[10px] font-bold uppercase">Net Sold</span>
              <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5">{item.totalSold} units</div>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
              <span className="text-slate-400 text-[10px] font-bold uppercase">Total Profit</span>
              <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5">{item.profit.toLocaleString()} EGP</div>
            </div>
          </div>

          {/* Pricing & Margins */}
          <div className="p-4 bg-slate-50/50 dark:bg-slate-800/30 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
            <h4 className="font-bold text-slate-800 dark:text-slate-200 uppercase text-[10px]">Pricing &amp; Margins</h4>
            <div className="grid grid-cols-3 gap-2">
              <div>Cost: <span className="font-bold text-slate-900 dark:text-white">{item.cost} EGP</span></div>
              <div>Price: <span className="font-bold text-slate-900 dark:text-white">{item.price} EGP</span></div>
              <div>Unit Margin: <span className="font-bold text-emerald-600">+{item.unitProfit} EGP</span></div>
            </div>
          </div>

          {/* Variants Stock Breakdown */}
          {item.variants && item.variants.length > 0 && (
            <div>
              <h4 className="font-bold text-slate-800 dark:text-slate-200 uppercase text-[10px] mb-2">Variants Stock</h4>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {item.variants.map((v, i) => (
                  <div key={i} className="p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl">
                    <div className="font-bold text-slate-900 dark:text-white">{v.color} - {v.size}</div>
                    <div className="text-slate-400 text-[11px] mt-0.5">Stock: <span className="font-bold text-slate-700 dark:text-slate-300">{v.stock}</span></div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recent Orders for this Item */}
          <div>
            <h4 className="font-bold text-slate-800 dark:text-slate-200 uppercase text-[10px] mb-2">
              Recent Orders ({item.orderList.length})
            </h4>
            <div className="max-h-48 overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
              {item.orderList.length === 0 ? (
                <div className="p-4 text-center text-slate-400">No order history for this item.</div>
              ) : (
                item.orderList.map((ord, i) => (
                  <div key={i} className="p-2.5 flex justify-between items-center text-xs">
                    <div>
                      <span className="font-mono font-bold text-indigo-600 mr-2">{ord.orderNumber}</span>
                      <span className="text-slate-600 dark:text-slate-300">{ord.clientName}</span>
                    </div>
                    <div className="text-right">
                      <span className="font-bold text-slate-900 dark:text-white mr-3">{ord.qty} units ({ord.total} EGP)</span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {ord.status}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* 5. CLIENT DETAIL MODAL */
function ClientDetailModal({ client, onClose, onSelectOrder }) {
  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-800 w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 max-h-[90vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/50">
          <div>
            <span className="font-mono text-xs text-slate-400">{client.clientCode}</span>
            <h3 className="text-base font-black text-slate-900 dark:text-white">{client.name}</h3>
            <p className="text-xs text-slate-500">{client.number} • {client.city}</p>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer">
            ✕
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 text-xs custom-scrollbar">
          {/* Client Financial Cards */}
          <div className="grid grid-cols-4 gap-3">
            <div className="p-3 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
              <span className="text-slate-400 text-[10px] font-bold uppercase">Total Orders</span>
              <div className="text-lg font-black text-slate-900 dark:text-white mt-0.5">{client.totalOrders}</div>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
              <span className="text-slate-400 text-[10px] font-bold uppercase">Total Spend</span>
              <div className="text-lg font-black text-indigo-600 dark:text-indigo-400 mt-0.5">{client.totalSpend.toLocaleString()} EGP</div>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
              <span className="text-slate-400 text-[10px] font-bold uppercase">Total Profit</span>
              <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5">{client.totalProfit.toLocaleString()} EGP</div>
            </div>
            <div className="p-3 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
              <span className="text-slate-400 text-[10px] font-bold uppercase">Delivered</span>
              <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5">{client.totalDelivered}</div>
            </div>
          </div>

          {/* Full Order History */}
          <div>
            <h4 className="font-bold text-slate-800 dark:text-slate-200 uppercase text-[10px] mb-2">
              Full Order History ({client.orderList.length})
            </h4>
            <div className="max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
              {client.orderList.map((ord) => (
                <div
                  key={ord.id}
                  onClick={() => onSelectOrder(ord)}
                  className="p-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer flex justify-between items-center transition-colors"
                >
                  <div>
                    <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400 mr-2">
                      #{ord.id.slice(0, 6).toUpperCase()}
                    </span>
                    <span className="text-slate-500 text-[11px]">
                      {(ord.items || []).map((it) => `${it.qty}x ${it.title}`).join(", ")}
                    </span>
                  </div>
                  <div className="text-right flex items-center gap-3">
                    <span className="font-bold text-slate-900 dark:text-white">
                      {(ord.totals?.total || 0).toLocaleString()} EGP
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {ord.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* 6. ORDER DETAIL MODAL */
function OrderDetailModal({ order, onClose }) {
  const isManual = Boolean(order.isManual || order.source);
  const items = order.items || [];
  const clientName = `${order.delivery?.firstName || ""} ${order.delivery?.lastName || ""}`.trim() || order.customer?.name || "Guest";

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-[#1e293b] border border-slate-200 dark:border-slate-800 w-full max-w-xl rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/50">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-black text-slate-900 dark:text-white">
                Order #{order.id.slice(0, 6).toUpperCase()}
              </h3>
              {isManual ? (
                <span className="px-2 py-0.5 rounded text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300 uppercase">
                  Manual ({order.source || "Manual"})
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded text-[10px] font-black bg-indigo-100 text-indigo-800 border border-indigo-300 uppercase">
                  Website
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 font-mono">ID: {order.id}</p>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer">
            ✕
          </button>
        </div>

        <div className="p-6 space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 dark:bg-slate-800 rounded-xl">
            <div>
              <span className="text-slate-400 font-bold uppercase text-[10px]">Client</span>
              <div className="font-bold text-slate-900 dark:text-white">{clientName}</div>
              <div className="text-slate-400">{order.delivery?.phone || order.contact?.phone}</div>
            </div>
            <div>
              <span className="text-slate-400 font-bold uppercase text-[10px]">Delivery City</span>
              <div className="font-bold text-slate-900 dark:text-white">{order.delivery?.city || "Cairo"}</div>
              <div className="text-slate-400">{order.delivery?.address}</div>
            </div>
          </div>

          <div>
            <span className="font-bold text-slate-800 dark:text-slate-200 uppercase text-[10px] block mb-2">
              Purchased Items
            </span>
            <div className="border border-slate-200 dark:border-slate-700 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
              {items.map((it, i) => (
                <div key={i} className="p-2.5 flex justify-between items-center">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">{it.title}</div>
                    <div className="text-slate-400 text-[11px]">Qty: {it.qty} {it.returnedQty ? `(${it.returnedQty} returned)` : ""}</div>
                  </div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    {(it.price * it.qty).toLocaleString()} EGP
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-between items-center p-3 bg-slate-100 dark:bg-slate-800 rounded-xl font-black">
            <span className="text-slate-700 dark:text-slate-300">Total Order Amount:</span>
            <span className="text-base text-indigo-600 dark:text-indigo-400">
              {(order.totals?.total || 0).toLocaleString()} EGP
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-700 dark:text-slate-300">Status:</span>
              <span
                className={`text-xs font-bold px-3 py-1 rounded-full border ${
                  ORDER_STATUSES.find((s) => s.value === order.status)?.color ||
                  "bg-slate-100 text-slate-700 border-slate-200"
                }`}
              >
                {ORDER_STATUSES.find((s) => s.value === order.status)?.label || order.status}
              </span>
              <span className="text-[10px] text-slate-400 italic">
                (Managed on Orders page)
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href={`/orders?search=${order.id}`}
                className="px-3.5 py-1.5 bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 rounded-xl font-bold text-xs flex items-center gap-1.5 transition-colors"
              >
                <span>Manage in Orders</span>
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                </svg>
              </Link>
              <button
                onClick={onClose}
                className="px-4 py-1.5 bg-slate-100 dark:bg-slate-800 font-bold rounded-xl text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── 7. TABLE SORTING & PAGINATION HELPERS & COMPONENTS ────────── */
function sortTableData(list, sortConfig, customAccessors = {}) {
  if (!sortConfig || !sortConfig.key) return list;
  const { key, direction } = sortConfig;
  const multiplier = direction === "asc" ? 1 : -1;

  return [...list].sort((a, b) => {
    const valA = customAccessors[key] ? customAccessors[key](a) : a[key];
    const valB = customAccessors[key] ? customAccessors[key](b) : b[key];

    if (valA == null && valB == null) return 0;
    if (valA == null) return 1 * multiplier;
    if (valB == null) return -1 * multiplier;

    if (typeof valA === "number" && typeof valB === "number") {
      return (valA - valB) * multiplier;
    }

    if (valA instanceof Date && valB instanceof Date) {
      return (valA.getTime() - valB.getTime()) * multiplier;
    }

    const numA = Number(valA);
    const numB = Number(valB);
    if (
      !isNaN(numA) &&
      !isNaN(numB) &&
      typeof valA !== "boolean" &&
      typeof valB !== "boolean" &&
      String(valA).trim() !== "" &&
      String(valB).trim() !== ""
    ) {
      return (numA - numB) * multiplier;
    }

    return (
      String(valA).localeCompare(String(valB), undefined, {
        numeric: true,
        sensitivity: "base",
      }) * multiplier
    );
  });
}

function SortableHeader({
  label,
  sortKey,
  currentSort,
  onSort,
  align = "left",
  title,
  className = "",
  defaultDir = "desc",
}) {
  const isActive = currentSort?.key === sortKey;
  const direction = currentSort?.direction;

  const alignClass =
    align === "right"
      ? "justify-end text-right"
      : align === "center"
      ? "justify-center text-center"
      : "justify-start text-left";

  return (
    <th
      onClick={() => onSort(sortKey, defaultDir)}
      title={title || `Click to sort by ${label}`}
      className={`py-3 px-3 text-[11px] font-bold uppercase tracking-wider text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer select-none transition-colors group/th ${
        align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left"
      } ${className}`}
    >
      <div className={`inline-flex items-center gap-1.5 ${alignClass} w-full`}>
        <span>{label}</span>
        <span className="inline-flex items-center shrink-0">
          {isActive ? (
            direction === "asc" ? (
              <svg className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M14.707 12.707a1 1 0 01-1.414 0L10 9.414l-3.293 3.293a1 1 0 01-1.414-1.414l4-4a1 1 0 011.414 0l4 4a1 1 0 010 1.414z" clipRule="evenodd" />
              </svg>
            ) : (
              <svg className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
              </svg>
            )
          ) : (
            <svg className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 opacity-60 group-hover/th:opacity-100 group-hover/th:text-slate-500 dark:group-hover/th:text-slate-400 transition-all" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M10 3a1 1 0 01.707.293l3 3a1 1 0 01-1.414 1.414L10 5.414 7.707 7.707a1 1 0 01-1.414-1.414l3-3A1 1 0 0110 3zm-3.707 9.293a1 1 0 011.414 0L10 14.586l2.293-2.293a1 1 0 011.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          )}
        </span>
      </div>
    </th>
  );
}

function TablePagination({ currentPage, totalItems, pageSize = 15, onPageChange }) {
  if (totalItems <= 0) return null;

  const totalPages = Math.ceil(totalItems / pageSize) || 1;
  const startEntry = (currentPage - 1) * pageSize + 1;
  const endEntry = Math.min(currentPage * pageSize, totalItems);

  const getPageNumbers = () => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    if (currentPage <= 4) {
      return [1, 2, 3, 4, 5, "...", totalPages];
    }
    if (currentPage >= totalPages - 3) {
      return [1, "...", totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
    }
    return [1, "...", currentPage - 1, currentPage, currentPage + 1, "...", totalPages];
  };

  const pages = getPageNumbers();

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4 mt-2 border-t border-slate-100 dark:border-slate-800 text-xs no-print">
      <div className="text-slate-500 dark:text-slate-400">
        Showing <span className="font-bold text-slate-900 dark:text-white">{startEntry}</span> to{" "}
        <span className="font-bold text-slate-900 dark:text-white">{endEntry}</span> of{" "}
        <span className="font-bold text-slate-900 dark:text-white">{totalItems}</span> entries
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
            disabled={currentPage === 1}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition-all font-semibold flex items-center gap-1 cursor-pointer"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" />
            </svg>
            <span>Prev</span>
          </button>

          <div className="flex items-center gap-1">
            {pages.map((p, idx) =>
              p === "..." ? (
                <span key={`dots-${idx}`} className="px-2 text-slate-400 font-bold select-none">
                  …
                </span>
              ) : (
                <button
                  key={p}
                  type="button"
                  onClick={() => onPageChange(p)}
                  className={`min-w-[32px] h-8 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    currentPage === p
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                  }`}
                >
                  {p}
                </button>
              )
            )}
          </div>

          <button
            type="button"
            onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
            disabled={currentPage === totalPages}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition-all font-semibold flex items-center gap-1 cursor-pointer"
          >
            <span>Next</span>
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}

