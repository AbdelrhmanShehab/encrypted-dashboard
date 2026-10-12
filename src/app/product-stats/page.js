"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import Image from "next/image";
import RoleGuard from "../../components/RoleGuard";
import { useAuth } from "../../context/AuthContext";
import {
    fetchReconstructedProductCatalog,
    deduplicateCatalogByName,
    archiveRecoveredProductsBulk,
} from "../../utils/productRecoveryUtils";
import { exportProductStatsToExcel } from "../../utils/productStatsExcelExport";

export default function ProductStatsPage() {
    return (
        <RoleGuard allowedRoles={["admin"]}>
            <ProductStatsContent />
        </RoleGuard>
    );
}

/* ─────────────────────────────── helpers ─────────────────────────────── */

const fmtNum = (n) =>
    typeof n === "number" && !isNaN(n) ? n.toLocaleString() : "0";

const fmtEGP = (n) =>
    typeof n === "number" && !isNaN(n) ? `${Math.round(n).toLocaleString()} EGP` : "0 EGP";

const convRate = (num, den) =>
    den > 0 ? Math.round((num / den) * 100) : 0;

const convRatePrecise = (num, den) =>
    den > 0 ? ((num / den) * 100).toFixed(1) : "0.0";

const rateColor = (rate) =>
    rate >= 10
        ? "text-emerald-600 dark:text-emerald-400"
        : rate >= 5
            ? "text-amber-500 dark:text-amber-400"
            : "text-rose-500 dark:text-rose-400";

const rateBadge = (rate) =>
    rate >= 10
        ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400"
        : rate >= 5
            ? "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400"
            : "bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400";

/* ─────────────────────────────── MAIN COMPONENT ─────────────────────── */

function ProductStatsContent() {
    const { user } = useAuth();

    // Data State
    const [rawCatalog, setRawCatalog] = useState([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    // Deduplication & Metric reconciliation settings
    const [deduplicate, setDeduplicate] = useState(true);
    const [metricSource, setMetricSource] = useState("delivered"); // "delivered" | "all" | "raw"

    // UI state
    const [search, setSearch] = useState("");
    const [category, setCategory] = useState("All");
    const [statusFilter, setStatusFilter] = useState("All");
    const [sortKey, setSortKey] = useState("revenue");
    const [sortDir, setSortDir] = useState("desc");

    // Action modals & notification states
    const [archiveModalOpen, setArchiveModalOpen] = useState(false);
    const [isArchiving, setIsArchiving] = useState(false);
    const [archiveNotification, setArchiveNotification] = useState(null);
    const [isExporting, setIsExporting] = useState(false);
    const [copiedId, setCopiedId] = useState(null);

    /* ── Fetch & Reconstruct Catalog from Orders, Logs, Leads, and Stats ── */
    const loadCatalog = useCallback(async () => {
        try {
            setRefreshing(true);
            const data = await fetchReconstructedProductCatalog();
            setRawCatalog(data);
        } catch (err) {
            console.error("Failed to load reconstructed catalog:", err);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    useEffect(() => {
        loadCatalog();
    }, [loadCatalog]);

    /* ── Apply Deduplication (merging products with identical names) ── */
    const processedCatalog = useMemo(() => {
        if (!deduplicate) return rawCatalog;
        return deduplicateCatalogByName(rawCatalog);
    }, [rawCatalog, deduplicate]);

    /* ── Map Active Metrics based on Metric Source ── */
    const catalogWithActiveMetrics = useMemo(() => {
        return processedCatalog.map((p) => {
            let purchases = p.deliveredPurchases;
            let revenue = p.deliveredRevenue;

            if (metricSource === "all") {
                purchases = p.allPurchases;
                revenue = p.allRevenue;
            } else if (metricSource === "raw") {
                purchases = p.rawPurchases;
                revenue = p.rawRevenue;
            }

            const clicks = p.rawClicks || 0;
            const cartAdds = p.rawCartAdds || 0;
            const clickToCart = convRate(cartAdds, clicks);
            const cartToBuy = convRate(purchases, cartAdds);
            const overallConv = clicks > 0 ? (purchases / clicks) * 100 : 0;

            return {
                ...p,
                activePurchases: purchases,
                activeRevenue: revenue,
                clicks,
                cartAdds,
                clickToCart,
                cartToBuy,
                overallConv,
            };
        });
    }, [processedCatalog, metricSource]);

    /* ── Categories List ── */
    const categories = useMemo(() => {
        const set = new Set(processedCatalog.map((r) => r.category).filter(Boolean));
        return ["All", ...Array.from(set).sort()];
    }, [processedCatalog]);

    /* ── Totals for KPI Cards ── */
    const totals = useMemo(() => {
        return {
            totalProducts: catalogWithActiveMetrics.length,
            clicks: catalogWithActiveMetrics.reduce((a, r) => a + r.clicks, 0),
            cartAdds: catalogWithActiveMetrics.reduce((a, r) => a + r.cartAdds, 0),
            purchases: catalogWithActiveMetrics.reduce((a, r) => a + r.activePurchases, 0),
            revenue: catalogWithActiveMetrics.reduce((a, r) => a + r.activeRevenue, 0),
            allPurchases: processedCatalog.reduce((a, r) => a + r.allPurchases, 0),
            allRevenue: processedCatalog.reduce((a, r) => a + r.allRevenue, 0),
            deliveredPurchases: processedCatalog.reduce((a, r) => a + r.deliveredPurchases, 0),
            deliveredRevenue: processedCatalog.reduce((a, r) => a + r.deliveredRevenue, 0),
            rawPurchases: processedCatalog.reduce((a, r) => a + r.rawPurchases, 0),
            rawRevenue: processedCatalog.reduce((a, r) => a + r.rawRevenue, 0),
        };
    }, [catalogWithActiveMetrics, processedCatalog]);

    /* ── Filtered & Sorted Rows ── */
    const filtered = useMemo(() => {
        let rows = catalogWithActiveMetrics;

        if (category !== "All") {
            rows = rows.filter((r) => r.category === category);
        }

        if (statusFilter !== "All") {
            rows = rows.filter((r) => r.statusLabel === statusFilter);
        }

        if (search.trim()) {
            const q = search.toLowerCase();
            rows = rows.filter(
                (r) =>
                    r.title.toLowerCase().includes(q) ||
                    r.category.toLowerCase().includes(q) ||
                    (r.associatedIds && r.associatedIds.some((id) => id.toLowerCase().includes(q))) ||
                    r.id.toLowerCase().includes(q)
            );
        }

        rows = [...rows].sort((a, b) => {
            let av = a[sortKey];
            let bv = b[sortKey];

            if (sortKey === "revenue") {
                av = a.activeRevenue;
                bv = b.activeRevenue;
            } else if (sortKey === "purchases") {
                av = a.activePurchases;
                bv = b.activePurchases;
            } else if (sortKey === "conversion") {
                av = a.overallConv;
                bv = b.overallConv;
            } else if (sortKey === "name") {
                av = a.title;
                bv = b.title;
                return sortDir === "desc" ? bv.localeCompare(av) : av.localeCompare(bv);
            }

            av = av ?? 0;
            bv = bv ?? 0;
            return sortDir === "desc" ? bv - av : av - bv;
        });

        return rows;
    }, [catalogWithActiveMetrics, search, category, statusFilter, sortKey, sortDir]);

    /* ── Handle Sort ── */
    const handleSort = (key) => {
        if (sortKey === key) {
            setSortDir((d) => (d === "desc" ? "asc" : "desc"));
        } else {
            setSortKey(key);
            setSortDir("desc");
        }
    };

    const SortIcon = ({ k }) =>
        sortKey !== k ? (
            <span className="text-gray-300 dark:text-gray-600 ml-1">⇅</span>
        ) : (
            <span className="ml-1 text-indigo-500">{sortDir === "desc" ? "↓" : "↑"}</span>
        );

    /* ── Handle Copy ID ── */
    const handleCopyId = (id) => {
        navigator.clipboard.writeText(id);
        setCopiedId(id);
        setTimeout(() => setCopiedId(null), 2000);
    };

    /* ── Option 1: Handle Excel Export ── */
    const handleExportExcel = () => {
        try {
            setIsExporting(true);

            // Group by category for Category sheet
            const catMap = {};
            processedCatalog.forEach((p) => {
                const c = p.category || "Uncategorized";
                if (!catMap[c]) {
                    catMap[c] = {
                        name: c,
                        productCount: 0,
                        deliveredPurchases: 0,
                        deliveredRevenue: 0,
                        clicks: 0,
                        cartAdds: 0,
                    };
                }
                catMap[c].productCount++;
                catMap[c].deliveredPurchases += p.deliveredPurchases;
                catMap[c].deliveredRevenue += p.deliveredRevenue;
                catMap[c].clicks += p.rawClicks;
                catMap[c].cartAdds += p.rawCartAdds;
            });

            const categoryList = Object.values(catMap).sort(
                (a, b) => b.deliveredRevenue - a.deliveredRevenue
            );

            exportProductStatsToExcel({
                products: processedCatalog,
                summary: {
                    totalProducts: processedCatalog.length,
                    deliveredRevenue: totals.deliveredRevenue,
                    allRevenue: totals.allRevenue,
                    deliveredPurchases: totals.deliveredPurchases,
                    allPurchases: totals.allPurchases,
                    totalClicks: totals.clicks,
                    totalCartAdds: totals.cartAdds,
                },
                categories: categoryList,
            });
        } catch (err) {
            console.error("Excel export error:", err);
            alert("Error exporting Excel sheet: " + err.message);
        } finally {
            setIsExporting(false);
        }
    };

    /* ── Option 2: Handle Archive Products for Later Use ── */
    const handleConfirmArchive = async () => {
        try {
            setIsArchiving(true);
            const res = await archiveRecoveredProductsBulk(processedCatalog, user);
            if (res.success) {
                setArchiveNotification({
                    type: "success",
                    message: `${res.count} products have been permanently archived to database for later analytics and restoration.`,
                });
                setArchiveModalOpen(false);
                // Reload catalog to reflect changes
                await loadCatalog();
            } else {
                setArchiveNotification({
                    type: "error",
                    message: res.message || "Failed to archive products",
                });
            }
        } catch (err) {
            console.error("Archive error:", err);
            setArchiveNotification({
                type: "error",
                message: "Error archiving products: " + err.message,
            });
        } finally {
            setIsArchiving(false);
        }
    };

    /* ── Loading Screen ── */
    if (loading) {
        return (
            <div className="min-h-screen flex items-center justify-center dark:bg-[#1a1b23]">
                <div className="flex flex-col items-center gap-4">
                    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600" />
                    <p className="text-gray-500 dark:text-gray-400 font-medium">
                        Reconstructing product data from orders &amp; activity logs…
                    </p>
                </div>
            </div>
        );
    }

    /* ─────────────────────────── RENDER ─────────────────────────── */
    return (
        <main className="p-6 md:p-8 bg-[#f9fafb] min-h-screen dark:bg-[#1a1b23] dark:text-white transition-colors duration-300">
            <div className="max-w-7xl mx-auto space-y-6">

                {/* ── TOP HEADER WITH ACTION BUTTONS ── */}
                <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-2 border-b border-gray-200/80 dark:border-gray-800">
                    <div>
                        <div className="flex items-center gap-3">
                            <span className="p-2.5 bg-indigo-600 rounded-xl text-white text-xl shadow-sm shadow-indigo-600/30">
                                📈
                            </span>
                            <div>
                                <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white tracking-tight">
                                    Product Stats &amp; Analytics
                                </h1>
                                <p className="text-gray-500 dark:text-gray-400 text-sm mt-0.5">
                                    Recovered catalog metadata with authoritative order reconciliation &amp; engagement funnels.
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* TWO PRIMARY ACTION BUTTONS */}
                    <div className="flex flex-wrap items-center gap-3">
                        {/* Option 1: Export to Excel */}
                        <button
                            id="export-excel-btn"
                            onClick={handleExportExcel}
                            disabled={isExporting}
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm shadow-sm shadow-emerald-600/20 hover:shadow-md transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                            title="Download formatted multi-sheet Excel report with full analytics"
                        >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                                    d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                            </svg>
                            {isExporting ? "Generating Excel…" : "Export to Excel"}
                        </button>

                        {/* Option 2: Archive for Later Use */}
                        <button
                            id="archive-products-btn"
                            onClick={() => setArchiveModalOpen(true)}
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm shadow-sm shadow-indigo-600/20 hover:shadow-md transition-all active:scale-[0.98] cursor-pointer"
                            title="Safely archive all recovered products to database for later use"
                        >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                                    d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
                            </svg>
                            Archive for Later Use
                        </button>
                    </div>
                </header>

                {/* ── NOTIFICATION TOAST (if any) ── */}
                {archiveNotification && (
                    <div
                        className={`p-4 rounded-xl flex items-center justify-between border ${archiveNotification.type === "success"
                            ? "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300"
                            : "bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-300"
                            }`}
                    >
                        <div className="flex items-center gap-2">
                            <span>{archiveNotification.type === "success" ? "✅" : "⚠️"}</span>
                            <span className="text-sm font-medium">{archiveNotification.message}</span>
                        </div>
                        <button
                            onClick={() => setArchiveNotification(null)}
                            className="text-xs font-bold underline opacity-80 hover:opacity-100"
                        >
                            Dismiss
                        </button>
                    </div>
                )}

                {/* ── METRIC RECONCILIATION & DATA INTEGRITY BANNER ── */}
                <div className="bg-indigo-50/70 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/50 rounded-2xl p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <span className="text-2xl">🔍</span>
                        <div>
                            <p className="text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
                                Data Reconciliation Active
                            </p>
                            <p className="text-xs text-gray-600 dark:text-gray-300 mt-0.5">
                                Showing reconstructed titles &amp; images from historical orders &amp; logs. Select sales metric source below:
                            </p>
                        </div>
                    </div>

                    {/* Metric Source Selector */}
                    <div className="flex items-center bg-white dark:bg-gray-800 rounded-xl p-1 border border-gray-200 dark:border-gray-700 shadow-sm text-xs">
                        <button
                            onClick={() => setMetricSource("delivered")}
                            className={`px-3 py-1.5 rounded-lg font-semibold transition-all ${metricSource === "delivered"
                                ? "bg-indigo-600 text-white shadow-sm"
                                : "text-gray-600 dark:text-gray-300 hover:text-indigo-600 dark:hover:text-white"
                                }`}
                            title="100% accurate delivered orders fulfillment"
                        >
                            Verified Delivered ({fmtEGP(totals.deliveredRevenue)})
                        </button>
                        <button
                            onClick={() => setMetricSource("all")}
                            className={`px-3 py-1.5 rounded-lg font-semibold transition-all ${metricSource === "all"
                                ? "bg-indigo-600 text-white shadow-sm"
                                : "text-gray-600 dark:text-gray-300 hover:text-indigo-600 dark:hover:text-white"
                                }`}
                            title="All historical orders including pending and cancelled"
                        >
                            All Orders ({fmtEGP(totals.allRevenue)})
                        </button>
                        <button
                            onClick={() => setMetricSource("raw")}
                            className={`px-3 py-1.5 rounded-lg font-semibold transition-all ${metricSource === "raw"
                                ? "bg-indigo-600 text-white shadow-sm"
                                : "text-gray-600 dark:text-gray-300 hover:text-indigo-600 dark:hover:text-white"
                                }`}
                            title="Raw storefront trackEvent increments"
                        >
                            Storefront Raw ({fmtEGP(totals.rawRevenue)})
                        </button>
                    </div>
                </div>

                {/* ── KPI SUMMARY CARDS ── */}
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
                    {/* Clicks */}
                    <div className="bg-blue-50/70 dark:bg-blue-900/20 rounded-2xl p-4 border border-blue-100 dark:border-blue-800/40 shadow-sm">
                        <p className="text-xs font-semibold text-blue-700 dark:text-blue-300 uppercase tracking-wider mb-1">
                            Total Clicks
                        </p>
                        <p className="text-2xl font-black text-blue-600 dark:text-blue-400">
                            {fmtNum(totals.clicks)}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                            Storefront catalog clicks
                        </p>
                    </div>

                    {/* Cart Adds */}
                    <div className="bg-amber-50/70 dark:bg-amber-900/20 rounded-2xl p-4 border border-amber-100 dark:border-amber-800/40 shadow-sm">
                        <div className="flex items-center justify-between mb-1">
                            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 uppercase tracking-wider">
                                Cart Adds
                            </p>
                            <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-amber-200/80 dark:bg-amber-800/50 text-amber-800 dark:text-amber-200">
                                {convRatePrecise(totals.cartAdds, totals.clicks)}% Click→Cart
                            </span>
                        </div>
                        <p className="text-2xl font-black text-amber-600 dark:text-amber-400">
                            {fmtNum(totals.cartAdds)}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                            Items added to cart
                        </p>
                    </div>

                    {/* Purchases */}
                    <div className="bg-emerald-50/70 dark:bg-emerald-900/20 rounded-2xl p-4 border border-emerald-100 dark:border-emerald-800/40 shadow-sm">
                        <div className="flex items-center justify-between mb-1">
                            <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 uppercase tracking-wider">
                                Units Sold
                            </p>
                            <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-emerald-200/80 dark:bg-emerald-800/50 text-emerald-800 dark:text-emerald-200">
                                {convRatePrecise(totals.purchases, totals.cartAdds)}% Cart→Buy
                            </span>
                        </div>
                        <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
                            {fmtNum(totals.purchases)}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                            {metricSource === "delivered" ? "Delivered & confirmed" : metricSource === "all" ? "All orders placed" : "Raw storefront"}
                        </p>
                    </div>

                    {/* Revenue */}
                    <div className="bg-rose-50/70 dark:bg-rose-900/20 rounded-2xl p-4 border border-rose-100 dark:border-rose-800/40 shadow-sm">
                        <p className="text-xs font-semibold text-rose-700 dark:text-rose-300 uppercase tracking-wider mb-1">
                            Total Revenue
                        </p>
                        <p className="text-2xl font-black text-rose-600 dark:text-rose-400">
                            {fmtEGP(totals.revenue)}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                            {metricSource === "delivered" ? "Authoritative fulfilled" : metricSource === "all" ? "Gross placed revenue" : "Raw storefront track"}
                        </p>
                    </div>

                    {/* Overall Conversion Rate */}
                    <div className="bg-indigo-50/70 dark:bg-indigo-900/20 rounded-2xl p-4 border border-indigo-100 dark:border-indigo-800/40 shadow-sm">
                        <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider mb-1">
                            End-to-End Conv.
                        </p>
                        <p className="text-2xl font-black text-indigo-600 dark:text-indigo-400">
                            {convRatePrecise(totals.purchases, totals.clicks)}%
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                            Clicks to final purchases
                        </p>
                    </div>
                </div>

                {/* ── CONTROLS & FILTERS ── */}
                <div className="bg-white dark:bg-[#1a1b23] rounded-2xl border border-gray-200 dark:border-gray-800 shadow-sm p-4 space-y-3">
                    <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
                        {/* Search Bar */}
                        <div className="relative flex-1 min-w-0">
                            <svg
                                className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                                fill="none" stroke="currentColor" viewBox="0 0 24 24"
                            >
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                                    d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
                            </svg>
                            <input
                                type="text"
                                placeholder="Search by product name, category, or ID…"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/80 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 dark:text-white"
                            />
                        </div>

                        {/* Category Dropdown */}
                        <div className="flex items-center gap-2">
                            <label className="text-xs font-medium text-gray-400 shrink-0">Category:</label>
                            <select
                                value={category}
                                onChange={(e) => setCategory(e.target.value)}
                                className="py-2.5 px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/80 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 dark:text-white"
                            >
                                {categories.map((c) => (
                                    <option key={c} value={c}>{c}</option>
                                ))}
                            </select>
                        </div>

                        {/* Status Filter */}
                        <div className="flex items-center gap-2">
                            <label className="text-xs font-medium text-gray-400 shrink-0">Status:</label>
                            <select
                                value={statusFilter}
                                onChange={(e) => setStatusFilter(e.target.value)}
                                className="py-2.5 px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/80 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 dark:text-white"
                            >
                                <option value="All">All Statuses</option>
                                <option value="Active">Active in Catalog</option>
                                <option value="Archived">Archived</option>
                                <option value="Recovered">Recovered</option>
                            </select>
                        </div>

                        {/* Deduplication Switch */}
                        <div className="flex items-center gap-2 bg-gray-50 dark:bg-gray-800/60 p-2 rounded-xl border border-gray-200/80 dark:border-gray-700">
                            <input
                                id="dedup-toggle"
                                type="checkbox"
                                checked={deduplicate}
                                onChange={(e) => setDeduplicate(e.target.checked)}
                                className="w-4 h-4 text-indigo-600 rounded focus:ring-indigo-500 cursor-pointer"
                            />
                            <label htmlFor="dedup-toggle" className="text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer select-none">
                                Deduplicate by Name
                            </label>
                            {deduplicate && (
                                <span className="text-[10px] bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300 px-1.5 py-0.5 rounded font-mono font-bold">
                                    Merged
                                </span>
                            )}
                        </div>
                    </div>

                    <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 pt-1 border-t border-gray-100 dark:border-gray-800/80">
                        <span>
                            Showing <strong className="text-gray-900 dark:text-white">{filtered.length}</strong> product{filtered.length !== 1 ? "s" : ""}
                            {deduplicate && " (Duplicates combined into single rows)"}
                        </span>
                        {refreshing && (
                            <span className="flex items-center gap-1.5 text-indigo-500">
                                <span className="animate-spin text-sm">↻</span> Syncing with live database…
                            </span>
                        )}
                    </div>
                </div>

                {/* ── STATS TABLE ── */}
                {filtered.length === 0 ? (
                    <div className="bg-white dark:bg-[#1a1b23] rounded-2xl border border-gray-200 dark:border-gray-800 shadow-sm p-16 text-center">
                        <p className="text-4xl mb-3">🔍</p>
                        <p className="text-gray-700 dark:text-gray-300 font-semibold">No products match your search or filters.</p>
                        <button
                            onClick={() => { setSearch(""); setCategory("All"); setStatusFilter("All"); }}
                            className="mt-3 text-xs font-bold text-indigo-600 dark:text-indigo-400 underline"
                        >
                            Reset filters
                        </button>
                    </div>
                ) : (
                    <div className="bg-white dark:bg-[#1a1b23] rounded-2xl border border-gray-200 dark:border-gray-800 shadow-sm overflow-hidden">
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[950px] text-sm">
                                <thead className="bg-gray-50 dark:bg-gray-800/60 border-b border-gray-200 dark:border-gray-700">
                                    <tr>
                                        <th className="p-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider w-16">
                                            Product
                                        </th>
                                        <th
                                            onClick={() => handleSort("name")}
                                            className="p-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider cursor-pointer hover:text-indigo-600 select-none"
                                        >
                                            Name &amp; ID<SortIcon k="name" />
                                        </th>
                                        <th className="p-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                                            Category
                                        </th>
                                        <th
                                            onClick={() => handleSort("price")}
                                            className="p-4 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider cursor-pointer hover:text-indigo-600 select-none whitespace-nowrap"
                                        >
                                            Price<SortIcon k="price" />
                                        </th>
                                        <th
                                            onClick={() => handleSort("clicks")}
                                            className="p-4 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider cursor-pointer hover:text-indigo-600 select-none whitespace-nowrap"
                                        >
                                            Clicks<SortIcon k="clicks" />
                                        </th>
                                        <th
                                            onClick={() => handleSort("cartAdds")}
                                            className="p-4 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider cursor-pointer hover:text-indigo-600 select-none whitespace-nowrap"
                                        >
                                            Cart Adds<SortIcon k="cartAdds" />
                                        </th>
                                        <th
                                            onClick={() => handleSort("purchases")}
                                            className="p-4 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider cursor-pointer hover:text-indigo-600 select-none whitespace-nowrap"
                                        >
                                            Units Sold<SortIcon k="purchases" />
                                        </th>
                                        <th
                                            onClick={() => handleSort("revenue")}
                                            className="p-4 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider cursor-pointer hover:text-indigo-600 select-none whitespace-nowrap"
                                        >
                                            Revenue<SortIcon k="revenue" />
                                        </th>
                                        <th
                                            onClick={() => handleSort("conversion")}
                                            className="p-4 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider cursor-pointer hover:text-indigo-600 select-none whitespace-nowrap"
                                        >
                                            Conversion Funnel<SortIcon k="conversion" />
                                        </th>
                                    </tr>
                                </thead>

                                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                                    {filtered.map((row) => {
                                        const isMulti = row.associatedIds && row.associatedIds.length > 1;

                                        return (
                                            <tr
                                                key={row.id}
                                                className="hover:bg-gray-50/70 dark:hover:bg-gray-800/40 transition-colors"
                                            >
                                                {/* Image thumbnail */}
                                                <td className="p-4">
                                                    <div className="relative w-12 h-12 rounded-xl overflow-hidden border border-gray-200 dark:border-gray-700 flex-shrink-0 bg-gray-100 dark:bg-gray-800 shadow-sm">
                                                        {row.image ? (
                                                            <Image
                                                                src={row.image}
                                                                alt={row.title}
                                                                fill
                                                                className="object-cover"
                                                                sizes="48px"
                                                                unoptimized
                                                            />
                                                        ) : (
                                                            <span className="flex items-center justify-center h-full text-gray-400 text-xl">
                                                                🛍️
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>

                                                {/* Title & Document IDs */}
                                                <td className="p-4 max-w-[240px]">
                                                    <div className="flex items-center gap-1.5">
                                                        <p className="font-bold text-gray-900 dark:text-white line-clamp-1">
                                                            {row.title}
                                                        </p>
                                                        {isMulti && (
                                                            <span
                                                                className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300 shrink-0"
                                                                title={`Grouped duplicate IDs: ${row.associatedIds.join(", ")}`}
                                                            >
                                                                {row.associatedIds.length} IDs
                                                            </span>
                                                        )}
                                                    </div>

                                                    <div className="flex items-center gap-1.5 mt-1">
                                                        <button
                                                            onClick={() => handleCopyId(row.id)}
                                                            className="text-[11px] text-gray-400 font-mono hover:text-indigo-600 dark:hover:text-indigo-400 truncate max-w-[120px] transition-colors"
                                                            title={`Click to copy: ${row.id}`}
                                                        >
                                                            {copiedId === row.id ? "✓ Copied" : row.id}
                                                        </button>

                                                        {/* Status Tag */}
                                                        <span
                                                            className={`px-1.5 py-0.2 rounded text-[10px] font-medium ${row.statusLabel === "Active"
                                                                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400"
                                                                : row.statusLabel === "Archived"
                                                                    ? "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400"
                                                                    : "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300"
                                                                }`}
                                                        >
                                                            {row.statusLabel}
                                                        </span>
                                                    </div>
                                                </td>

                                                {/* Category */}
                                                <td className="p-4">
                                                    <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 whitespace-nowrap">
                                                        {row.category}
                                                    </span>
                                                </td>

                                                {/* Price */}
                                                <td className="p-4 text-right font-medium text-gray-700 dark:text-gray-300 whitespace-nowrap">
                                                    {row.price ? fmtEGP(row.price) : "—"}
                                                </td>

                                                {/* Clicks */}
                                                <td className="p-4 text-right font-semibold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                                                    {fmtNum(row.clicks)}
                                                </td>

                                                {/* Cart Adds */}
                                                <td className="p-4 text-right font-semibold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                                                    {fmtNum(row.cartAdds)}
                                                </td>

                                                {/* Purchases / Units Sold */}
                                                <td className="p-4 text-right font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                                                    <div>
                                                        <span>{fmtNum(row.activePurchases)}</span>
                                                        {metricSource !== "delivered" && row.deliveredPurchases !== row.activePurchases && (
                                                            <div className="text-[10px] text-gray-400" title="Delivered fulfilled units">
                                                                Delivered: {row.deliveredPurchases}
                                                            </div>
                                                        )}
                                                    </div>
                                                </td>

                                                {/* Revenue */}
                                                <td className="p-4 text-right font-bold text-gray-900 dark:text-white whitespace-nowrap">
                                                    <div>
                                                        <span>{fmtEGP(row.activeRevenue)}</span>
                                                        {metricSource !== "delivered" && row.deliveredRevenue !== row.activeRevenue && (
                                                            <div className="text-[10px] text-gray-400 font-normal" title="Delivered fulfilled revenue">
                                                                Delivered: {fmtEGP(row.deliveredRevenue)}
                                                            </div>
                                                        )}
                                                    </div>
                                                </td>

                                                {/* Conversion Funnel */}
                                                <td className="p-4">
                                                    <div className="flex flex-col gap-1 min-w-[190px]">
                                                        <FunnelStep
                                                            label="Click→Cart"
                                                            rate={row.clickToCart}
                                                        />
                                                        <FunnelStep
                                                            label="Cart→Buy"
                                                            rate={row.cartToBuy}
                                                        />
                                                        <FunnelStep
                                                            label="Overall"
                                                            rate={Math.round(row.overallConv)}
                                                        />
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {/* ── ARCHIVE MODAL (Option 2) ── */}
                {archiveModalOpen && (
                    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
                        <div className="bg-white dark:bg-[#1e2029] rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-gray-100 dark:border-gray-800 space-y-4">
                            <div className="flex items-center gap-3">
                                <span className="p-3 bg-indigo-100 dark:bg-indigo-900/50 rounded-xl text-indigo-600 dark:text-indigo-400 text-2xl">
                                    📦
                                </span>
                                <div>
                                    <h3 className="text-xl font-bold text-gray-900 dark:text-white">
                                        Archive Products for Later Use
                                    </h3>
                                    <p className="text-xs text-gray-500 dark:text-gray-400">
                                        Preserve recovered catalog into Firestore database.
                                    </p>
                                </div>
                            </div>

                            <div className="bg-gray-50 dark:bg-gray-800/60 rounded-xl p-4 text-sm text-gray-600 dark:text-gray-300 space-y-2 border border-gray-100 dark:border-gray-700">
                                <p>
                                    You deleted these products from the active storefront, but their full details have been recovered.
                                </p>
                                <ul className="list-disc pl-5 text-xs space-y-1 text-gray-500 dark:text-gray-400">
                                    <li><strong>{processedCatalog.length} products</strong> will be permanently saved to the <code className="bg-gray-200 dark:bg-gray-700 px-1 py-0.5 rounded">archived_products</code> collection.</li>
                                    <li>Titles, categories, images, prices, variants, and revenue metrics will be safely preserved.</li>
                                    <li>They will remain archived and won&apos;t reappear in active storefront inventory.</li>
                                    <li>An activity log entry will be recorded in audit history.</li>
                                </ul>
                            </div>

                            <div className="flex items-center justify-end gap-3 pt-2">
                                <button
                                    onClick={() => setArchiveModalOpen(false)}
                                    disabled={isArchiving}
                                    className="px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={handleConfirmArchive}
                                    disabled={isArchiving}
                                    className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-md shadow-indigo-600/30 transition-all flex items-center gap-2 disabled:opacity-50"
                                >
                                    {isArchiving ? (
                                        <>
                                            <span className="animate-spin text-sm">↻</span>
                                            Archiving to Database…
                                        </>
                                    ) : (
                                        "Confirm & Archive All"
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

            </div>
        </main>
    );
}

/* ── Funnel Step Bar ── */
function FunnelStep({ label, rate }) {
    return (
        <div className="flex items-center gap-2">
            <span className="text-[11px] text-gray-400 w-[65px] shrink-0 font-medium">
                {label}
            </span>
            <div className="flex-1 bg-gray-100 dark:bg-gray-700/80 rounded-full h-1.5 overflow-hidden">
                <div
                    className={`h-full rounded-full transition-all ${rate >= 10 ? "bg-emerald-500" : rate >= 5 ? "bg-amber-400" : "bg-rose-400"
                        }`}
                    style={{ width: `${Math.min(Math.max(rate, 0), 100)}%` }}
                />
            </div>
            <span className={`text-[11px] font-bold w-9 text-right ${rateColor(rate)}`}>
                {rate}%
            </span>
        </div>
    );
}
