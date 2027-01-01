"use client";
import useOrderPaymentReceipt from "../../hooks/useOrderPaymentReceipt";
import { depositLabel, paymentStatusLabel } from "../../utils/paymentTerms";
import InfoTip from "../../components/InfoTip";


import { useState, useEffect, useMemo } from "react";
import { collection, onSnapshot, query, orderBy } from "firebase/firestore";
import { db } from "../../firebaseConfig";
import { useAuth } from "../../context/AuthContext";
import { useRouter } from "next/navigation";
import Image from "next/image";

import RoleGuard from "../../components/RoleGuard";

import { normalizePhone, normalizeEmail, customerKeyForOrder } from "../../utils/customerIdentity";

function getOrderTimestamp(order) {
    if (!order) return 0;
    const ca = order.createdAt;
    if (!ca) return 0;
    if (typeof ca.toMillis === "function") return ca.toMillis();
    if (typeof ca.toDate === "function") return ca.toDate().getTime();
    if (typeof ca.seconds === "number") {
        return ca.seconds * 1000 + (ca.nanoseconds ? Math.floor(ca.nanoseconds / 1000000) : 0);
    }
    const d = new Date(ca);
    const t = d.getTime();
    return isNaN(t) ? 0 : t;
}

function parseOrderDate(createdAt) {
    if (!createdAt) return null;
    if (typeof createdAt.toDate === "function") return createdAt.toDate();
    if (typeof createdAt.toMillis === "function") return new Date(createdAt.toMillis());
    if (typeof createdAt.seconds === "number") return new Date(createdAt.seconds * 1000);
    const d = new Date(createdAt);
    return isNaN(d.getTime()) ? null : d;
}

export default function CustomersPage() {
    return (
        <RoleGuard allowedRoles={["admin", "worker"]}>
            <CustomersContent />
        </RoleGuard>
    );
}

function CustomersContent() {
    const { user, loading } = useAuth();
    const router = useRouter();

    const [orders, setOrders] = useState([]);
    const [fetchingOrders, setFetchingOrders] = useState(true);
    const [ordersError, setOrdersError] = useState(null);
    const [ordersRevision, setOrdersRevision] = useState(0);
    const [searchTerm, setSearchTerm] = useState("");
    const [sortField, setSortField] = useState("totalSpent");
    const [sortDirection, setSortDirection] = useState("desc"); // desc by default for VIPs
    const [selectedCustomer, setSelectedCustomer] = useState(null);

    useEffect(() => {
        if (!loading && !user) {
            router.replace("/login");
        }
    }, [user, loading, router]);

    useEffect(() => {
        if (!user) return;
        setFetchingOrders(true);
        setOrdersError(null);
        const q = query(collection(db, "orders"), orderBy("createdAt", "desc"));
        const unsubscribe = onSnapshot(
            q,
            (snapshot) => {
                const fetchedOrders = snapshot.docs.map((doc) => ({
                    id: doc.id,
                    ...doc.data(),
                }));
                setOrders(fetchedOrders);
                setOrdersError(null);
                setFetchingOrders(false);
            },
            (err) => {
                setOrdersError(err.code === "permission-denied" ? "You do not have permission to load customer orders." : "Could not load customer orders.");
                setFetchingOrders(false);
            }
        );

        return () => unsubscribe();
    }, [user, ordersRevision]);

    const customersList = useMemo(() => {
        const customerMap = {};

        orders.forEach((order) => {
            const rawCustomerEmail = order.customer?.email || "";
            const rawContactEmail = order.contact?.email || "";
            const rawDeliveryEmail = order.delivery?.email || "";

            const rawPhone = order.delivery?.phone || order.contact?.phone || order.customer?.phone || "";
            const normalizedPhone = normalizePhone(rawPhone);

            const validCustomerEmail = normalizeEmail(rawCustomerEmail);
            const validContactEmail = normalizeEmail(rawContactEmail);
            const validDeliveryEmail = normalizeEmail(rawDeliveryEmail);
            const validEmail = validCustomerEmail || validContactEmail || validDeliveryEmail;

            // Identity Hierarchy:
            // 1. Phone number is the authoritative cross-channel anchor (links storefront & manual orders)
            // 2. Otherwise valid personal email (non-placeholder, non-staff)
            // 3. Otherwise verified customer UID (non-staff)
            // 4. Otherwise keep order isolated (never merge unrelated customers under a placeholder!)
            const groupKey = customerKeyForOrder(order);

            const orderName = `${order.delivery?.firstName || order.customer?.name || ""} ${order.delivery?.lastName || ""}`.trim();
            const orderDate = parseOrderDate(order.createdAt);
            const orderTimestamp = getOrderTimestamp(order);

            if (!customerMap[groupKey]) {
                customerMap[groupKey] = {
                    id: groupKey,
                    key: groupKey,
                    name: orderName,
                    email: validEmail || "", // Never invent or assign placeholders like guest@unknown.com
                    phone: rawPhone || normalizedPhone,
                    totalSpent: 0,
                    purchaseHistory: [],
                    lastOrderDate: orderDate,
                    lastOrderTimestamp: orderTimestamp,
                };
            } else {
                const cust = customerMap[groupKey];
                if (!cust.name && orderName) {
                    cust.name = orderName;
                }
                if (!cust.email && validEmail) {
                    cust.email = validEmail;
                }
                if (!cust.phone && (rawPhone || normalizedPhone)) {
                    cust.phone = rawPhone || normalizedPhone;
                }
                if (orderTimestamp > (cust.lastOrderTimestamp || 0)) {
                    cust.lastOrderDate = orderDate;
                    cust.lastOrderTimestamp = orderTimestamp;
                    if (orderName) {
                        cust.name = orderName;
                    }
                }
            }

            // Add spending (only if order isn't cancelled)
            if (order.status !== "cancelled") {
                customerMap[groupKey].totalSpent += Number(order.totals?.total || 0);
            }

            // Push history
            customerMap[groupKey].purchaseHistory.push(order);
        });

        // Ensure purchase history is strictly sorted newest -> oldest for each customer
        Object.values(customerMap).forEach((customer) => {
            customer.purchaseHistory.sort((a, b) => getOrderTimestamp(b) - getOrderTimestamp(a));
        });

        return Object.values(customerMap);
    }, [orders]);

    const filteredAndSortedCustomers = useMemo(() => {
        let list = customersList;

        if (searchTerm.trim() !== "") {
            const term = searchTerm.toLowerCase();
            list = list.filter((c) =>
                (c.name && c.name.toLowerCase().includes(term)) ||
                (c.email && c.email.toLowerCase().includes(term)) ||
                (c.phone && c.phone.includes(term))
            );
        }

        list.sort((a, b) => {
            let aVal = a[sortField];
            let bVal = b[sortField];

            if (sortField === "lastOrderDate") {
                aVal = aVal ? aVal.getTime() : 0;
                bVal = bVal ? bVal.getTime() : 0;
            }
            if (sortField === "orderCount") {
                aVal = a.purchaseHistory.length;
                bVal = b.purchaseHistory.length;
            }

            if (typeof aVal === "string" || typeof bVal === "string") {
                const sA = String(aVal || "");
                const sB = String(bVal || "");
                return sortDirection === "asc"
                    ? sA.localeCompare(sB)
                    : sB.localeCompare(sA);
            } else {
                return sortDirection === "asc" ? aVal - bVal : bVal - aVal;
            }
        });

        return list;
    }, [customersList, searchTerm, sortField, sortDirection]);

    const handleSort = (field) => {
        if (sortField === field) {
            setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
        } else {
            setSortField(field);
            setSortDirection("desc"); // Default to desc when clicking a new field (best for numbers/dates)
        }
    };

    return (
        <main className="p-4 md:p-8 bg-[#f9fafb] min-h-screen dark:bg-[#0a0a0a] dark:text-white">
            <div className="max-w-7xl mx-auto">
                <header className="mb-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div>
                        <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Customers<InfoTip label="Customers" /></h1>
                        <p className="text-gray-500 mt-1 text-sm dark:text-gray-400">Manage customers, view VIPs, and track purchase histories.</p>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3">
                        <div className="relative">
                            <input
                                type="text"
                                placeholder="Search customers..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="pl-10 pr-4 py-2 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black/5 w-64 shadow-sm transition-all dark:bg-gray-800 dark:border-gray-700 dark:text-white"
                            />
                            <svg className="w-4 h-4 absolute left-3 top-2.5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                            </svg>
                        </div>
                    </div>
                </header>

                <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-x-auto dark:bg-[#0a0a0a] dark:border-gray-800">
                    <table className="w-full min-w-[800px] text-left border-collapse">
                        <thead>
                            <tr className="bg-gray-50/50 border-b border-gray-100 dark:bg-gray-800 dark:border-gray-700">
                                <th
                                    className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-700 transition"
                                    onClick={() => handleSort("name")}
                                >
                                    Customer {sortField === "name" && (sortDirection === "asc" ? "↑" : "↓")}
                                <InfoTip label="Customer" /></th>
                                <th
                                    className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-700 transition"
                                    onClick={() => handleSort("orderCount")}
                                >
                                    Orders {sortField === "orderCount" && (sortDirection === "asc" ? "↑" : "↓")}
                                <InfoTip label="Orders" /></th>
                                <th
                                    className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-700 transition"
                                    onClick={() => handleSort("totalSpent")}
                                >
                                    Total Spent {sortField === "totalSpent" && (sortDirection === "asc" ? "↑" : "↓")}
                                <InfoTip label="Total Spent" /></th>
                                <th
                                    className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-700 transition"
                                    onClick={() => handleSort("lastOrderDate")}
                                >
                                    Last Order {sortField === "lastOrderDate" && (sortDirection === "asc" ? "↑" : "↓")}
                                <InfoTip label="Last Order" /></th>
                            </tr>
                        </thead>

                        <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
                            {fetchingOrders ? (
                                <tr>
                                    <td colSpan={4} className="p-20 text-center text-gray-400">
                                        <div className="flex flex-col items-center gap-2">
                                            <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-gray-300"></div>
                                            <span>Loading customers...</span>
                                        </div>
                                    </td>
                                </tr>
                            ) : ordersError ? (
                                <tr>
                                    <td colSpan={4} className="p-12 text-center">
                                        <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">{ordersError}</p>
                                        <button type="button" onClick={() => setOrdersRevision(value => value + 1)} className="mt-3 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium dark:border-gray-600">
                                            Retry
                                        </button>
                                    </td>
                                </tr>
                            ) : filteredAndSortedCustomers.length === 0 ? (
                                <tr>
                                    <td colSpan={4} className="p-20 text-center text-gray-400">
                                        No customers found matching your criteria.
                                    </td>
                                </tr>
                            ) : (
                                filteredAndSortedCustomers.map((customer) => (
                                    <tr
                                        key={customer.id || customer.key || customer.phone || customer.email}
                                        onClick={() => setSelectedCustomer(customer)}
                                        className="group hover:bg-gray-50/80 cursor-pointer transition-colors dark:hover:bg-gray-800"
                                    >
                                        <td className="p-4">
                                            <div className="flex items-center gap-3">
                                                <div className="w-10 h-10 rounded-full bg-indigo-100 dark:bg-indigo-900/50 flex items-center justify-center text-indigo-700 dark:text-indigo-400 font-bold flex-shrink-0">
                                                    {customer.name ? customer.name.charAt(0).toUpperCase() : "?"}
                                                </div>
                                                <div className="flex flex-col">
                                                    <span className="text-sm font-bold text-gray-900 dark:text-white">
                                                        {customer.name || "Unknown"}
                                                        {customer.totalSpent > 10000 && ( // Threshold for VIP badge
                                                            <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                                                                ★ VIP
                                                            </span>
                                                        )}
                                                    </span>
                                                    <span className="text-xs text-gray-500 dark:text-gray-400">{customer.email || "No email"}</span>
                                                    {customer.phone && <span className="text-xs text-gray-400 dark:text-gray-500">{customer.phone}</span>}
                                                </div>
                                            </div>
                                        </td>
                                        <td className="p-4 text-sm font-medium text-gray-600 dark:text-gray-300">
                                            {customer.purchaseHistory.length} orders
                                        </td>
                                        <td className="p-4 text-sm font-bold text-gray-900 dark:text-white">
                                            {customer.totalSpent.toLocaleString()} EGP
                                        </td>
                                        <td className="p-4 text-sm text-gray-500 dark:text-gray-400">
                                            {customer.lastOrderDate
                                                ? customer.lastOrderDate.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
                                                : "Never"}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* ================== CUSTOMER DETAILS MODAL ================== */}
            {selectedCustomer && (
                <CustomerProfileModal
                    customer={selectedCustomer}
                    onClose={() => setSelectedCustomer(null)}
                />
            )}
        </main>
    );
}

function CustomerProfileModal({ customer, onClose }) {
    const [activeOrder, setActiveOrder] = useState(null);

    // Sort purchase history desc by date
    const sortedHistory = [...customer.purchaseHistory].sort((a, b) => {
        const d1 = parseOrderDate(a.createdAt)?.getTime() || 0;
        const d2 = parseOrderDate(b.createdAt)?.getTime() || 0;
        return d2 - d1;
    });

    return (
        <>
            <div className="fixed inset-0 bg-black/40 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
                <div className="bg-white w-full max-w-4xl rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 flex flex-col max-h-[90vh] dark:bg-[#0a0a0a] dark:border dark:border-gray-800">

                    {/* MODAL HEADER */}
                    <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/50 dark:bg-gray-800 dark:border-gray-700">
                        <div>
                            <h2 className="text-xl font-bold text-gray-900 dark:text-white">Customer Profile<InfoTip label="Customer Profile" /></h2>
                            <a href={`/orders?customerKey=${encodeURIComponent(customer.key)}`} className="mt-2 inline-block text-sm font-semibold text-indigo-600 underline">View all orders for this customer</a>
                        </div>
                        <button onClick={onClose} className="p-2 hover:bg-white rounded-full transition-colors border border-transparent hover:border-gray-200 dark:hover:bg-gray-700 dark:hover:border-gray-600">
                            <svg className="w-5 h-5 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
                        </button>
                    </div>

                    <div className="p-6 md:p-8 overflow-y-auto flex-1 custom-scrollbar grid grid-cols-1 lg:grid-cols-3 gap-8">

                        {/* LEFT COL: PROFILE SUMMARY */}
                        <div className="lg:col-span-1 space-y-6">
                            <div className="flex flex-col items-center p-6 bg-gray-50 rounded-2xl border border-gray-100 dark:bg-gray-900/50 dark:border-gray-800">
                                <div className="w-24 h-24 rounded-full bg-indigo-100 flex items-center justify-center text-indigo-600 font-bold text-4xl mb-4 shadow-inner dark:bg-indigo-900/40 dark:text-indigo-400">
                                    {customer.name ? customer.name.charAt(0).toUpperCase() : "?"}
                                </div>
                                <h3 className="text-xl font-bold text-gray-900 text-center dark:text-white">{customer.name}</h3>
                                <p className="text-sm text-gray-500 mb-1 text-center dark:text-gray-400">{customer.email}</p>
                                <p className="text-sm text-gray-500 text-center dark:text-gray-400">{customer.phone}</p>

                                {customer.totalSpent > 10000 && (
                                    <div className="mt-4 px-4 py-1.5 bg-amber-100 text-amber-800 rounded-full text-xs font-bold uppercase tracking-widest flex items-center gap-1.5 dark:bg-amber-900/40 dark:text-amber-400 border border-amber-200 dark:border-amber-800/60">
                                        <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" /></svg>
                                        VIP Customer
                                    </div>
                                )}
                            </div>

                            <div className="space-y-4">
                                <div className="p-4 bg-emerald-50 rounded-xl border border-emerald-100 dark:bg-emerald-900/10 dark:border-emerald-900/30">
                                    <p className="text-xs font-bold text-emerald-800 uppercase tracking-widest mb-1 dark:text-emerald-500">Total Spent</p>
                                    <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400">{customer.totalSpent.toLocaleString()} EGP</p>
                                </div>
                                <div className="p-4 bg-blue-50 rounded-xl border border-blue-100 dark:bg-blue-900/10 dark:border-blue-900/30">
                                    <p className="text-xs font-bold text-blue-800 uppercase tracking-widest mb-1 dark:text-blue-500">Total Orders</p>
                                    <p className="text-2xl font-black text-blue-600 dark:text-blue-400">{customer.purchaseHistory.length}</p>
                                </div>
                            </div>
                        </div>

                        {/* RIGHT COL: PURCHASE HISTORY */}
                        <div className="lg:col-span-2 flex flex-col">
                            <div className="flex items-center justify-between mb-4">
                                <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest">Purchase History<InfoTip label="Purchase History" /></h3>
                                <span className="text-xs text-gray-400 font-medium">Click any order to view details</span>
                            </div>

                            <div className="border border-gray-100 rounded-xl overflow-hidden flex-1 dark:border-gray-800 shadow-sm">
                                <div className="overflow-x-auto">
                                    <table className="w-full text-left bg-white dark:bg-[#0a0a0a]">
                                        <thead>
                                            <tr className="bg-gray-50/80 border-b border-gray-100 dark:bg-gray-800/80 dark:border-gray-700">
                                                <th className="p-3 text-xs font-semibold text-gray-500 uppercase">Order ID<InfoTip label="Order ID" /></th>
                                                <th className="p-3 text-xs font-semibold text-gray-500 uppercase">Date<InfoTip label="Date" /></th>
                                                <th className="p-3 text-xs font-semibold text-gray-500 uppercase">Total<InfoTip label="Total" /></th>
                                                <th className="p-3 text-xs font-semibold text-gray-500 uppercase text-center">Status<InfoTip label="Status" /></th>
                                                <th className="p-3 text-xs font-semibold text-gray-500 uppercase text-right">Action<InfoTip label="Action" /></th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-50 dark:divide-gray-800/60">
                                            {sortedHistory.map((order) => (
                                                <tr
                                                    key={order.id}
                                                    onClick={() => setActiveOrder(order)}
                                                    className="hover:bg-indigo-50/60 dark:hover:bg-indigo-900/20 cursor-pointer transition-colors group"
                                                    title="Click to view full order details"
                                                >
                                                    <td className="p-3">
                                                        <div className="flex items-center gap-1.5">
                                                            <span className="text-sm font-bold text-indigo-600 dark:text-indigo-400 group-hover:underline">
                                                                #{order.id.slice(0, 8).toUpperCase()}
                                                            </span>
                                                            <svg className="w-3.5 h-3.5 text-indigo-400 opacity-0 group-hover:opacity-100 transition-opacity" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                                            </svg>
                                                        </div>
                                                        <div className="text-[10px] text-gray-400 mt-0.5">
                                                            {order.items?.length || 0} {order.items?.length === 1 ? 'item' : 'items'}
                                                        </div>
                                                    </td>
                                                    <td className="p-3 text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap">
                                                        {parseOrderDate(order.createdAt)?.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) || 'N/A'}
                                                    </td>
                                                    <td className="p-3 text-sm font-bold text-gray-900 dark:text-white whitespace-nowrap">
                                                        {(order.totals?.total || 0).toLocaleString()} EGP
                                                    </td>
                                                    <td className="p-3 text-center whitespace-nowrap">
                                                        <StatusBadge status={order.status} />
                                                    </td>
                                                    <td className="p-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                                        <div className="flex items-center justify-end gap-1.5">
                                                            <button
                                                                type="button"
                                                                onClick={() => setActiveOrder(order)}
                                                                className="px-2.5 py-1 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-900/40 dark:text-indigo-300 dark:hover:bg-indigo-900/70 rounded-lg transition-colors flex items-center gap-1 shadow-sm"
                                                                title="View order details"
                                                            >
                                                                <span>👁️</span>
                                                                <span>Open</span>
                                                            </button>
                                                            <a
                                                                href={`/orders?orderId=${encodeURIComponent(order.id)}`}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                className="p-1.5 text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-gray-800 dark:hover:text-indigo-400 rounded-lg transition-colors border border-gray-100 dark:border-gray-800"
                                                                title="View this order in Orders" aria-label="View this order in Orders"
                                                            >
                                                                <span className="text-xs font-semibold">View order</span><svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                                                                </svg>
                                                            </a>
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* FOCUSED ORDER DETAILS MODAL (Stacked smoothly over Customer Profile) */}
            {activeOrder && (
                <CustomerOrderDetailsModal
                    order={activeOrder}
                    customerName={customer.name}
                    onClose={() => setActiveOrder(null)}
                />
            )}
        </>
    );
}

/**
 * Rich Order Details Modal specifically tailored for Customer Profile view.
 * Allows inspecting the order, customer delivery, item photos, Instapay screenshots,
 * and seamlessly linking directly to /orders?orderId=...
 */
function CustomerOrderDetailsModal({ order, customerName, onClose }) {
    const [lightboxOpen, setLightboxOpen] = useState(false);

    const isCancelled = order.status === "cancelled" || order.status === "payment_rejected";

    const timelineSteps = [
        { id: "pending", label: "Pending", icon: "🕒" },
        { id: "confirmed", label: "Confirmed", icon: "📄" },
        { id: "shipped", label: "Shipped", icon: "🚚" },
        { id: "delivered", label: "Delivered", icon: "✅" },
    ];

    const currentStepIndex = timelineSteps.findIndex((s) => s.id === order.status);
    const payment = order.payment || {};
    const receipt = useOrderPaymentReceipt(order);
    const receiptUrl = receipt.url;
    const isOnline = payment.method === "online";

    return (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
            <div className="bg-white w-full max-w-3xl rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 max-h-[95vh] flex flex-col dark:bg-[#0a0a0a] dark:border dark:border-gray-800 border border-gray-100">

                {/* MODAL HEADER */}
                <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/70 dark:bg-gray-800/70 dark:border-gray-700">
                    <div>
                        <div className="flex items-center gap-2">
                            <button
                                onClick={onClose}
                                className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 flex items-center gap-1 group transition-colors"
                            >
                                <span className="group-hover:-translate-x-0.5 transition-transform">←</span>
                                <span>Back to {customerName || "Customer"}</span>
                            </button>
                        </div>
                        <div className="flex items-center gap-2.5 mt-1">
                            <h2 className="text-xl font-black text-gray-900 dark:text-white">
                                Order #{order.id.slice(0, 8).toUpperCase()}
                            </h2>
                            <StatusBadge status={order.status} />
                            {order.isManual && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-800 uppercase">
                                    Manual ({order.source || "Manual"})
                                </span>
                            )}
                        </div>
                        <p className="text-xs text-gray-400 font-mono mt-0.5">Full ID: {order.id}</p>
                    </div>

                    <div className="flex items-center gap-2">
                        <a
                            href={`/orders?orderId=${order.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-300 dark:hover:bg-indigo-900/60 rounded-xl text-xs font-bold transition-colors border border-indigo-100 dark:border-indigo-800"
                        >
                            <span>Open in Orders Page</span>
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                            </svg>
                        </a>
                        <button
                            onClick={onClose}
                            className="p-2 hover:bg-white rounded-full transition-colors border border-transparent hover:border-gray-200 dark:hover:bg-gray-700 dark:hover:border-gray-600"
                        >
                            <svg className="w-5 h-5 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>
                    </div>
                </div>

                <div className="p-6 md:p-8 overflow-y-auto flex-1 custom-scrollbar">

                    {/* STEPPER / TIMELINE */}
                    {!isCancelled ? (
                        <div className="mb-6 md:mb-10 px-0 sm:px-4">
                            <div className="flex items-center justify-between relative">
                                <div className="absolute top-4 sm:top-5 left-0 w-full h-0.5 bg-gray-100 -z-10 dark:bg-gray-800"></div>
                                <div
                                    className="absolute top-4 sm:top-5 left-0 h-0.5 bg-emerald-500 transition-all duration-500 -z-10"
                                    style={{ width: `${Math.max(0, (currentStepIndex / (timelineSteps.length - 1)) * 100)}%` }}
                                ></div>

                                {timelineSteps.map((step, idx) => (
                                    <div key={step.id} className="flex flex-col items-center">
                                        <div
                                            className={`w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center border-2 sm:border-4 transition-all duration-300 ${idx <= currentStepIndex
                                                    ? "bg-white border-emerald-500 text-sm sm:text-lg dark:bg-gray-900 shadow-sm"
                                                    : "bg-white border-gray-100 text-sm sm:text-lg opacity-40 dark:bg-gray-800 dark:border-gray-700"
                                                }`}
                                        >
                                            {step.icon}
                                        </div>
                                        <span
                                            className={`text-[9px] sm:text-xs font-bold mt-2 uppercase tracking-tight text-center ${idx <= currentStepIndex ? "text-gray-900 dark:text-white" : "text-gray-300 dark:text-gray-600"
                                                }`}
                                        >
                                            {step.label}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : (
                        <div className="mb-6 md:mb-8 px-4 py-3 bg-rose-50 border border-rose-100 rounded-xl flex items-center gap-4 dark:bg-rose-900/20 dark:border-rose-900/50">
                            <div className="w-10 h-10 bg-white rounded-full flex items-center justify-center text-xl shadow-sm dark:bg-rose-900">
                                🚫
                            </div>
                            <div>
                                <h4 className="text-rose-700 font-bold dark:text-rose-300 uppercase tracking-wider text-xs">
                                    Order {order.status.replace("_", " ")}
                                <InfoTip label="Order" /></h4>
                                <p className="text-rose-600/80 text-xs dark:text-rose-400/80">
                                    This order has been terminated and did not complete.
                                </p>
                            </div>
                        </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                        {/* LEFT COLUMN: CUSTOMER & DELIVERY INFO */}
                        <div className="space-y-6">
                            <section>
                                <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">Customer & Contact<InfoTip label="Customer & Contact" /></h3>
                                <div className="p-4 bg-gray-50 rounded-xl space-y-2 dark:bg-gray-800/50 border border-gray-100 dark:border-gray-800">
                                    <p className="font-bold text-gray-900 dark:text-white text-sm">
                                        {order.delivery?.firstName} {order.delivery?.lastName}
                                    </p>
                                    {(order.contact?.email || order.customer?.email) && (
                                        <div className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400 break-all">
                                            <span>📧</span>
                                            <span>{order.contact?.email || order.customer?.email}</span>
                                        </div>
                                    )}
                                    <div className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400">
                                        <span>📞</span>
                                        <span className="font-mono">{order.delivery?.phone || order.contact?.phone}</span>
                                    </div>
                                    {order.delivery?.secondPhone && (
                                        <div className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400">
                                            <span>📱</span>
                                            <span className="font-mono">{order.delivery.secondPhone}</span>
                                            <span className="text-[10px] font-bold text-gray-400 uppercase">(2nd)</span>
                                        </div>
                                    )}
                                </div>
                            </section>

                            <section>
                                <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">Delivery Address<InfoTip label="Delivery Address" /></h3>
                                <div className="p-4 bg-gray-50 rounded-xl dark:bg-gray-800/50 border border-gray-100 dark:border-gray-800 space-y-1">
                                    <p className="text-xs text-gray-800 dark:text-gray-300 leading-relaxed font-medium">
                                        {order.delivery?.address}
                                        {order.delivery?.apartment && <>, Apt {order.delivery.apartment}</>}
                                    </p>
                                    <p className="text-xs text-gray-600 dark:text-gray-400 font-bold">
                                        {order.delivery?.city}
                                        {order.delivery?.government && <>, {order.delivery.government}</>}
                                    </p>
                                </div>
                            </section>

                            {/* PAYMENT SUMMARY CARD */}
                            <section>
                                <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">Payment Info<InfoTip label="Payment Info" /></h3>
                                <div
                                    className={`rounded-xl border p-4 space-y-3 ${payment.paid
                                            ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-800/60 dark:bg-emerald-900/20"
                                            : "border-amber-200 bg-amber-50/60 dark:border-amber-800/60 dark:bg-amber-900/20"
                                        }`}
                                >
                                    <div className="flex items-center justify-between flex-wrap gap-2">
                                        <div className="flex items-center gap-2">
                                            <span className="text-lg">{isOnline ? "💳" : "💵"}</span>
                                            <span className="font-bold text-gray-800 dark:text-gray-100 text-xs">
                                                {isOnline ? "Online Payment (Instapay)" : "Cash on Delivery"}
                                            </span>
                                        </div>
                                        <span
                                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${payment.fullyPaid
                                                    ? "bg-emerald-500 text-white border-emerald-600"
                                                    : payment.paid
                                                        ? "bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900 dark:text-emerald-300"
                                                        : "bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900 dark:text-amber-300"
                                                }`}
                                        >
                                            {paymentStatusLabel(order)}
                                        </span>
                                    </div>

                                    {payment.depositAmount > 0 && (
                                        <div className="flex items-center justify-between text-xs">
                                            <span className="text-gray-500 dark:text-gray-400">
                                                {depositLabel(payment)}
                                            </span>
                                            <span className="font-bold text-gray-900 dark:text-white">
                                                {payment.depositAmount.toLocaleString()} EGP
                                            </span>
                                        </div>
                                    )}

                                    {receipt.loading && <p role="status" className="text-xs text-gray-500">Loading InstaPay receipt…</p>}


                                    {receipt.error && <p role="alert" className="text-xs text-red-600">{receipt.error} <button type="button" className="underline" onClick={receipt.retry}>Retry</button></p>}
                                    {receiptUrl && (
                                        <div className="space-y-1.5 pt-2 border-t border-emerald-200/60 dark:border-emerald-800/60">
                                            <p className="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                                                Instapay Receipt
                                            </p>
                                            <div
                                                className="relative w-full h-36 rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700 cursor-zoom-in group"
                                                onClick={() => setLightboxOpen(true)}
                                            >
                                                <Image
                                                    src={receiptUrl}
                                                    alt="Instapay receipt"
                                                    fill
                                                    className="object-cover group-hover:scale-105 transition-transform duration-300"
                                                    sizes="(max-width: 768px) 100vw, 350px"
                                                    unoptimized
                                                />
                                                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
                                                    <span className="opacity-0 group-hover:opacity-100 transition-opacity text-white font-bold text-[11px] bg-black/70 px-3 py-1 rounded-full">
                                                        🔍 Click to enlarge
                                                    </span>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </section>
                        </div>

                        {/* RIGHT COLUMN: ITEMS & TOTALS */}
                        <div className="space-y-6">
                            <section>
                                <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">
                                    Order Items ({order.items?.length || 0})
                                </h3>
                                <div className="border border-gray-100 rounded-xl overflow-hidden divide-y divide-gray-50 dark:border-gray-800 dark:divide-gray-800 shadow-sm">
                                    {(order.items || []).map((item, idx) => (
                                        <div
                                            key={idx}
                                            className={`p-3.5 flex items-center gap-3 bg-white dark:bg-[#0a0a0a] ${isCancelled ? "opacity-70" : ""
                                                }`}
                                        >
                                            <div className="relative w-12 h-12 bg-gray-50 rounded-lg flex-shrink-0 overflow-hidden border border-gray-100 dark:bg-gray-800 dark:border-gray-700">
                                                {item.image || item.productImage || (item.images && item.images[0]) ? (
                                                    <Image
                                                        src={item.image || item.productImage || item.images[0]}
                                                        alt={item.title || item.productName || "Product"}
                                                        fill
                                                        className="object-cover"
                                                        sizes="48px"
                                                        unoptimized
                                                    />
                                                ) : (
                                                    <div className="w-full h-full flex items-center justify-center text-[9px] font-bold text-gray-300 uppercase">
                                                        No IMG
                                                    </div>
                                                )}
                                            </div>

                                            <div className="flex-1 min-w-0">
                                                <p
                                                    className={`text-xs font-bold text-gray-900 truncate dark:text-white ${isCancelled ? "line-through decoration-rose-500/50" : ""
                                                        }`}
                                                >
                                                    {item.title || item.productName || "Product"}
                                                </p>
                                                <div className="flex flex-wrap gap-1 mt-1">
                                                    {item.color && (
                                                        <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-bold bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300 uppercase">
                                                            {item.color}
                                                        </span>
                                                    )}
                                                    {item.size && (
                                                        <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-bold bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300 uppercase">
                                                            {item.size}
                                                        </span>
                                                    )}
                                                    {item.sku && (
                                                        <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-mono text-slate-500 dark:text-slate-400">
                                                            {item.sku}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>

                                            <div className="text-right">
                                                <p className="text-xs font-bold text-gray-900 dark:text-white">
                                                    x{item.qty}
                                                    {item.returnedQty > 0 && (
                                                        <span className="text-rose-500 ml-1">(-{item.returnedQty})</span>
                                                    )}
                                                </p>
                                                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                                                    {((item.price || 0) * (item.qty || 1)).toLocaleString()} EGP
                                                </p>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </section>

                            {/* TOTALS TABLE */}
                            <div className="p-4 bg-gray-50/70 rounded-xl border border-gray-100 dark:bg-gray-800/40 dark:border-gray-800 space-y-2.5">
                                <div className="flex justify-between text-xs text-gray-500 dark:text-gray-400">
                                    <span>Subtotal</span>
                                    <span className="font-medium text-gray-900 dark:text-white">
                                        {(order.totals?.subtotal || 0).toLocaleString()} EGP
                                    </span>
                                </div>
                                <div className="flex justify-between text-xs text-gray-500 dark:text-gray-400">
                                    <span>Shipping</span>
                                    <span className="font-medium text-gray-900 dark:text-white">
                                        {(order.totals?.shipping || 0).toLocaleString()} EGP
                                    </span>
                                </div>
                                {order.totals?.discount > 0 && (
                                    <div className="flex justify-between text-xs text-rose-500 font-medium">
                                        <span>Discount</span>
                                        <span>-{(order.totals.discount).toLocaleString()} EGP</span>
                                    </div>
                                )}
                                <div className="flex justify-between text-sm font-black pt-2 text-gray-900 border-t border-gray-200 dark:text-white dark:border-gray-700">
                                    <span>Grand Total</span>
                                    <span className="text-emerald-600 dark:text-emerald-400 text-base font-extrabold">
                                        {(order.totals?.total || 0).toLocaleString()} EGP
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* MODAL FOOTER */}
                <div className="p-4 px-6 bg-gray-50/80 border-t border-gray-100 flex items-center justify-between dark:bg-gray-800/80 dark:border-gray-700">
                    <button
                        onClick={onClose}
                        className="px-4 py-2 text-xs font-bold text-gray-600 bg-white border border-gray-200 hover:bg-gray-50 rounded-xl transition-all shadow-sm dark:bg-gray-800 dark:border-gray-600 dark:text-white"
                    >
                        ← Back to Customer Profile
                    </button>
                    <a
                        href={`/orders?orderId=${order.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-5 py-2 text-xs font-bold text-white bg-indigo-800 hover:bg-indigo-700 rounded-xl transition-all shadow-sm flex items-center gap-1.5"
                    >
                        <span>Open in Orders Page</span>
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                        </svg>
                    </a>
                </div>
            </div>

            {/* LIGHTBOX FOR INSTAPAY SCREENSHOT */}
            {lightboxOpen && receiptUrl && (
                <div
                    className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 cursor-zoom-out"
                    onClick={() => setLightboxOpen(false)}
                >
                    <div className="relative max-w-2xl max-h-[90vh] w-full h-[80vh]">
                        <Image
                            src={receiptUrl}
                            alt="Instapay receipt full"
                            fill
                            className="object-contain rounded-xl"
                            sizes="90vw"
                            unoptimized
                        />
                    </div>
                    <button
                        onClick={() => setLightboxOpen(false)}
                        className="absolute top-4 right-4 text-white bg-black/60 hover:bg-black/80 rounded-full p-2"
                    >
                        ✕
                    </button>
                </div>
            )}
        </div>
    );
}

function StatusBadge({ status }) {
    const colors = {
        pending: "bg-amber-50 text-amber-700 border-amber-100",
        confirmed: "bg-blue-50 text-blue-700 border-blue-100",
        shipped: "bg-indigo-50 text-indigo-700 border-indigo-100 dark:bg-indigo-900 dark:text-indigo-200 dark:border-indigo-800",
        delivered: "bg-emerald-50 text-emerald-700 border-emerald-100 dark:bg-emerald-900 dark:text-emerald-200 dark:border-emerald-800",
        cancelled: "bg-rose-50 text-rose-700 border-rose-100 dark:bg-rose-900 dark:text-rose-200 dark:border-rose-800",
        payment_rejected: "bg-red-50 text-red-700 border-red-100 dark:bg-red-900 dark:text-red-200 dark:border-red-800",
    };

    return (
        <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-widest border ${colors[status] || "bg-gray-50 text-gray-600 border-gray-100"}`}>
            {status}
        </span>
    );
}
