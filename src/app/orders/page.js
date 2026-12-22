"use client";
import useOrderPaymentReceipt from "../../hooks/useOrderPaymentReceipt";
import OrderDiscount from "../../components/OrderDiscount";
import { depositLabel, hasDeposit, needsPaymentCheck, paymentStatusLabel } from "../../utils/paymentTerms";
import InfoTip from "../../components/InfoTip";

import { useState, useEffect, useMemo, useCallback, Suspense } from "react";
import {
  collection,
  doc,
  getDoc,
  query,
  orderBy,
} from "firebase/firestore";
import { db } from "../../firebaseConfig";
import { useCollection } from "react-firebase-hooks/firestore";
import { useAuth } from "../../context/AuthContext";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";

import RoleGuard from "../../components/RoleGuard";
import { customerKeyForOrder } from "../../utils/customerIdentity";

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

function formatOrderDate(createdAt) {
  if (!createdAt) return "N/A";
  if (typeof createdAt.toDate === "function") {
    return createdAt.toDate().toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }
  if (typeof createdAt.toMillis === "function") {
    return new Date(createdAt.toMillis()).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }
  if (typeof createdAt.seconds === "number") {
    return new Date(createdAt.seconds * 1000).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }
  const d = new Date(createdAt);
  return isNaN(d.getTime())
    ? "N/A"
    : d.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
}

export default function OrdersPage() {
  return (
    <RoleGuard allowedRoles={["admin", "worker"]}>
      <Suspense fallback={<div className="p-12 text-center text-gray-500 font-medium">Loading orders...</div>}>
        <OrdersContent />
      </Suspense>
    </RoleGuard>
  );
}

function OrdersContent() {
  const { user, role, loading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const customerKey = searchParams.get("customerKey") || "";

  const [selectedOrder, setSelectedOrder] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [cancelModalData, setCancelModalData] = useState(null);
  const [isActionProcessing, setIsActionProcessing] = useState(false);
  const [activeAction, setActiveAction] = useState(null);

  // Pagination State (Strictly 15 orders per page)
  const ORDERS_PER_PAGE = 15;
  const [currentPage, setCurrentPage] = useState(1);

  // Additional Filter States
  const [paymentMethodFilter, setPaymentMethodFilter] = useState("all");
  const [paymentStatusFilter, setPaymentStatusFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [dateRangeFilter, setDateRangeFilter] = useState("all");

  const confirmCancellation = (order) => {
    return new Promise((resolve) => {
      setCancelModalData({
        order,
        resolve,
        reason: "",
        isSubmitting: false,
      });
    });
  };

  const handleDismissCancel = () => {
    if (cancelModalData?.isSubmitting || isActionProcessing) return;
    if (cancelModalData?.resolve) {
      cancelModalData.resolve({ confirmed: false });
    }
    setCancelModalData(null);
  };

  const handleConfirmCancel = () => {
    if (!cancelModalData || cancelModalData.isSubmitting || isActionProcessing) return;
    setCancelModalData((prev) => (prev ? { ...prev, isSubmitting: true } : prev));
    if (cancelModalData.resolve) {
      cancelModalData.resolve({
        confirmed: true,
        reason: cancelModalData.reason || "",
      });
    }
  };

  const ordersQuery = query(
    collection(db, "orders"),
    orderBy("createdAt", "desc")
  );

  const [snapshot, ordersLoading] = useCollection(ordersQuery);

  /* AUTH CHECK */
  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login");
    }
  }, [user, loading, router]);

  // Reset to page 1 whenever any filter or search term changes
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter, paymentMethodFilter, paymentStatusFilter, sourceFilter, dateRangeFilter]);

  // Handle URL query parameter ?orderId=... to auto-open specific order
  useEffect(() => {
    const targetId = searchParams?.get("orderId") || searchParams?.get("id");
    if (!targetId || !snapshot || snapshot.docs.length === 0) return;

    const allDocs = snapshot.docs.map((docItem) => ({
      id: docItem.id,
      ...docItem.data(),
    }));

    const cleanTarget = targetId.trim();
    const found = allDocs.find(
      (o) =>
        o.id === cleanTarget ||
        o.id?.toLowerCase() === cleanTarget.toLowerCase() ||
        o.id?.slice(0, 8).toUpperCase() === cleanTarget.replace(/^#/, "").toUpperCase() ||
        String(o.orderNumber) === cleanTarget ||
        `#${o.id.slice(0, 8).toUpperCase()}` === cleanTarget.toUpperCase()
    );

    if (found) {
      setSelectedOrder(found);
    }
  }, [searchParams, snapshot]);

  /* MAP & FILTER ORDERS */
  const filteredOrders = useMemo(() => {
    if (!snapshot) return [];

    let list = snapshot.docs.map((docItem) => ({
      id: docItem.id,
      ...docItem.data(),
    }));

    if (customerKey) list = list.filter(order => customerKeyForOrder(order) === customerKey);

    // Status filter
    if (statusFilter !== "all") {
      list = list.filter((order) => order.status === statusFilter);
    }

    // Payment method filter
    if (paymentMethodFilter !== "all") {
      if (paymentMethodFilter === "online") {
        list = list.filter((order) => order.payment?.method === "online");
      } else if (paymentMethodFilter === "cash") {
        list = list.filter(
          (order) =>
            order.payment?.method === "cash" ||
            order.payment?.method === "cod" ||
            !order.payment?.method
        );
      }
    }

    // Payment status / verification filter
    if (paymentStatusFilter !== "all") {
      if (paymentStatusFilter === "fully_paid") {
        list = list.filter((order) => Boolean(order.payment?.fullyPaid));
      } else if (paymentStatusFilter === "deposit_paid") {
        list = list.filter(
          (order) => Boolean(order.payment?.paid) && !order.payment?.fullyPaid
        );
      } else if (paymentStatusFilter === "pending_deposit") {
        list = list.filter(needsPaymentCheck);
      } else if (paymentStatusFilter === "pay_on_delivery") {
        list = list.filter(
          (order) => !order.payment?.paid && !order.payment?.fullyPaid && !needsPaymentCheck(order)
        );
      }
    }

    // Source filter (storefront vs manual)
    if (sourceFilter !== "all") {
      if (sourceFilter === "manual") {
        list = list.filter((order) => Boolean(order.isManual));
      } else if (sourceFilter === "storefront") {
        list = list.filter((order) => !order.isManual);
      }
    }

    // Date range filter
    if (dateRangeFilter !== "all") {
      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
      const startOf7DaysAgo = startOfToday - 6 * 24 * 60 * 60 * 1000;
      const startOf30DaysAgo = startOfToday - 29 * 24 * 60 * 60 * 1000;
      const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

      list = list.filter((order) => {
        let t = 0;
        if (order.createdAt?.toMillis) {
          t = order.createdAt.toMillis();
        } else if (order.createdAt?.toDate) {
          t = order.createdAt.toDate().getTime();
        } else if (order.createdAt) {
          const d = new Date(order.createdAt);
          t = isNaN(d.getTime()) ? 0 : d.getTime();
        }
        if (!t) return false;

        if (dateRangeFilter === "today") return t >= startOfToday;
        if (dateRangeFilter === "yesterday") return t >= startOfYesterday && t < startOfToday;
        if (dateRangeFilter === "last7days") return t >= startOf7DaysAgo;
        if (dateRangeFilter === "last30days") return t >= startOf30DaysAgo;
        if (dateRangeFilter === "thisMonth") return t >= startOfThisMonth;
        return true;
      });
    }

    // Search query
    if (searchTerm.trim() !== "") {
      const term = searchTerm.toLowerCase();
      list = list.filter((order) => {
        const fullName = `${order.delivery?.firstName || ""} ${order.delivery?.lastName || ""}`.toLowerCase();
        const email = (order.contact?.email || order.customer?.email || "").toLowerCase();
        return (
          fullName.includes(term) ||
          order.id.toLowerCase().includes(term) ||
          email.includes(term) ||
          (order.delivery?.phone && order.delivery.phone.includes(term)) ||
          (order.delivery?.secondPhone && order.delivery.secondPhone.includes(term))
        );
      });
    }

    // Authoritative newest-to-oldest sorting across all filters & searches
    list.sort((a, b) => getOrderTimestamp(b) - getOrderTimestamp(a));

    return list;
  }, [
    snapshot,
    customerKey,
    searchTerm,
    statusFilter,
    paymentMethodFilter,
    paymentStatusFilter,
    sourceFilter,
    dateRangeFilter,
  ]);

  // Pagination Calculations (15 per page)
  const totalOrders = filteredOrders.length;
  const totalPages = Math.max(1, Math.ceil(totalOrders / ORDERS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * ORDERS_PER_PAGE;
  const endIndex = Math.min(startIndex + ORDERS_PER_PAGE, totalOrders);

  const paginatedOrders = useMemo(() => {
    return filteredOrders.slice(startIndex, endIndex);
  }, [filteredOrders, startIndex, endIndex]);

  const hasActiveFilters =
    searchTerm.trim() !== "" ||
    statusFilter !== "all" ||
    paymentMethodFilter !== "all" ||
    paymentStatusFilter !== "all" ||
    sourceFilter !== "all" ||
    dateRangeFilter !== "all";

  const resetFilters = () => {
    setSearchTerm("");
    setStatusFilter("all");
    setPaymentMethodFilter("all");
    setPaymentStatusFilter("all");
    setSourceFilter("all");
    setDateRangeFilter("all");
    setCurrentPage(1);
  };

  const pageNumbers = useMemo(() => {
    const pages = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1);
      if (safePage > 3) pages.push("...");
      const start = Math.max(2, safePage - 1);
      const end = Math.min(totalPages - 1, safePage + 1);
      for (let i = start; i <= end; i++) {
        pages.push(i);
      }
      if (safePage < totalPages - 2) pages.push("...");
      pages.push(totalPages);
    }
    return pages;
  }, [totalPages, safePage]);

  /* SAFE AUTHENTICATED FETCH WITH AUTOMATIC TOKEN REFRESH ON 401 */
  const fetchWithAuth = useCallback(async (url, options = {}) => {
    if (!user) throw new Error("You must be logged in to perform this action.");

    let token;
    try {
      token = await user.getIdToken();
    } catch {
      token = await user.getIdToken(true);
    }

    const headers = {
      ...(options.headers || {}),
      "Authorization": `Bearer ${token}`,
    };

    let response = await fetch(url, { ...options, headers });

    // If 401 Unauthorized (e.g. token expired), force refresh token once and retry
    if (response.status === 401) {
      console.warn("⚠️ Received 401 Unauthorized. Forcing token refresh and retrying...");
      try {
        token = await user.getIdToken(true);
        const retryHeaders = {
          ...(options.headers || {}),
          "Authorization": `Bearer ${token}`,
        };
        response = await fetch(url, { ...options, headers: retryHeaders });
      } catch (refreshErr) {
        console.error("Token refresh failed:", refreshErr);
        throw new Error("Your session has expired. Please refresh the page or log in again.");
      }
    }

    return response;
  }, [user]);

  /* UPDATE STATUS + RESTORE STOCK */
  const updateStatus = async (order, newStatus) => {
    if (order.status === newStatus || isActionProcessing) return;

    let cancellationReason = "";
    if (newStatus === "cancelled") {
      const confirmation = await confirmCancellation(order);
      // Strictly abort if user selected No, Cancel, Close, X, Escape, or clicked outside:
      if (!confirmation || !confirmation.confirmed) {
        return;
      }
      cancellationReason = confirmation.reason || "";
    }

    // InstaPay orders and customized-hoodie deposits must be verified first. Regular cash orders have no deposit.
    if (newStatus === "confirmed" && needsPaymentCheck(order)) {
      alert("Please confirm the payment (deposit) before confirming this order.");
      return;
    }

    try {
      setIsActionProcessing(true);
      setActiveAction(newStatus);
      const response = await fetchWithAuth("/api/orders", {
        method: "PATCH",
        headers: { 
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ 
          orderId: order.id, 
          status: newStatus,
          message: newStatus === 'cancelled' ? cancellationReason : "",
          user: {
            uid: user?.uid,
            email: user?.email,
            displayName: user?.displayName,
            role: user?.role || 'user'
          }
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Server returned ${response.status}`);
      }

      // Update local state if modal is open only on success
      if (selectedOrder?.id === order.id) {
        setSelectedOrder({ ...order, status: newStatus });
      }
    } catch (error) {
      console.error("❌ Error updating status:", error);
      alert(`Error updating order status: ${error.message}`);
    } finally {
      setIsActionProcessing(false);
      setActiveAction(null);
      setCancelModalData(null);
    }
  };

  /* CONFIRM TOTAL COLLECTION (After Delivery) */
  const confirmTotalCollected = async (order) => {
    if (isActionProcessing) return;
    if (!confirm("Are you sure you have collected the FULL remaining amount for this order?")) return;

    try {
      setIsActionProcessing(true);
      setActiveAction('collecting');
      const response = await fetchWithAuth("/api/orders", {
        method: "PATCH",
        headers: { 
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ 
          orderId: order.id, 
          paymentFullyPaid: true,
          user: {
            uid: user?.uid,
            email: user?.email,
            displayName: user?.displayName,
            role: user?.role || 'user'
          }
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Server returned ${response.status}`);
      }

      if (selectedOrder?.id === order.id) {
        setSelectedOrder({
          ...order,
          payment: { ...order.payment, fullyPaid: true, paid: true },
        });
      }
    } catch (error) {
      console.error("❌ Error confirming collection:", error);
      alert(`Error confirming collection: ${error.message}`);
    } finally {
      setIsActionProcessing(false);
      setActiveAction(null);
    }
  };

  /* CONFIRM/REJECT PAYMENT */
  const verdictPayment = async (order, isPaid) => {
    if (isActionProcessing) return;
    let message = "";
    if (!isPaid) {
      const promptResult = window.prompt("Enter reason for payment rejection (or click Cancel to abort):");
      if (promptResult === null) {
        return; // User clicked Cancel: abort immediately
      }
      message = promptResult.trim() || "Payment was not approved. Please re-order or contact support.";
    }

    try {
      setIsActionProcessing(true);
      setActiveAction(isPaid ? 'confirming_payment' : 'rejecting_payment');
      const response = await fetchWithAuth("/api/orders", {
        method: "PATCH",
        headers: { 
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ 
          orderId: order.id, 
          status: !isPaid ? 'cancelled' : undefined,
          paymentPaid: isPaid,
          message,
          user: {
            uid: user?.uid,
            email: user?.email,
            displayName: user?.displayName
          }
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Server returned ${response.status}`);
      }

      if (selectedOrder?.id === order.id) {
        setSelectedOrder({
          ...order,
          status: !isPaid ? 'cancelled' : order.status,
          payment: { ...order.payment, paid: isPaid },
        });
      }
    } catch (error) {
      console.error("❌ Error updating payment:", error);
      alert(`Error updating payment: ${error.message}`);
    } finally {
      setIsActionProcessing(false);
      setActiveAction(null);
    }
  };

  /* DELETE ORDER PERMANENTLY */
  const deleteOrder = async (orderId) => {
    if (isActionProcessing) return;
    if (!confirm("⚠️ PERMANENT DELETE: Are you absolutely sure? This order will be removed from the database forever and cannot be recovered.")) return;
    
    try {
      setIsActionProcessing(true);
      setActiveAction('deleting');
      const response = await fetchWithAuth("/api/orders", {
        method: "DELETE",
        headers: { 
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ 
          orderId,
          user: {
            uid: user?.uid,
            email: user?.email,
            displayName: user?.displayName
          }
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Server returned ${response.status}`);
      }

      setSelectedOrder(null);
      alert("Order deleted successfully.");
    } catch (error) {
      console.error("❌ Error deleting order:", error);
      alert(`Error deleting order: ${error.message}`);
    } finally {
      setIsActionProcessing(false);
      setActiveAction(null);
    }
  };

  /* PARTIAL RETURN LOGIC */
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [returnQtys, setReturnQtys] = useState({});

  const openReturnModal = () => {
    if (isActionProcessing) return;
    const initialQtys = {};
    (selectedOrder?.items || []).forEach((item, index) => {
      initialQtys[`line:${index}`] = 0;
    });
    setReturnQtys(initialQtys);
    setShowReturnModal(true);
  };

  const submitPartialReturn = async () => {
    if (isActionProcessing) return;
    const hasReturns = Object.values(returnQtys).some(q => Number(q) > 0);
    if (!hasReturns) {
      alert("No quantities selected for return.");
      return;
    }

    // Validate quantities upfront
    for (const [index, item] of (selectedOrder?.items || []).entries()) {
      const q = returnQtys[`line:${index}`];
      if (q != null && q !== 0) {
        const numQ = Number(q);
        if (isNaN(numQ) || !Number.isInteger(numQ) || numQ < 0) {
          alert(`Invalid return quantity for ${item.title}. Must be a positive integer.`);
          return;
        }
        const currentReturned = item.returnedQty || 0;
        const maxReturnable = item.qty - currentReturned;
        if (numQ > maxReturnable) {
          alert(`Cannot return ${numQ} of ${item.title}. Max returnable is ${maxReturnable}.`);
          return;
        }
      }
    }

    try {
      setIsActionProcessing(true);
      setActiveAction('returning');
      const response = await fetchWithAuth("/api/orders", {
        method: "PATCH",
        headers: { 
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ 
          orderId: selectedOrder.id, 
          action: 'partial_return',
          returns: returnQtys,
          user: {
            uid: user?.uid,
            email: user?.email,
            displayName: user?.displayName,
            role: user?.role || 'user'
          }
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Server returned ${response.status}`);
      }

      // Update selectedOrder so the modal immediately reflects the new returned quantities & subtotal
      if (selectedOrder) {
        const updatedItems = (selectedOrder.items || []).map((item, index) => {
          const ret = Number(returnQtys[`line:${index}`]) || 0;
          return {
            ...item,
            returnedQty: (item.returnedQty || 0) + ret,
          };
        });
        const newSubtotal = updatedItems.reduce(
          (sum, item) => sum + item.price * (item.qty - (item.returnedQty || 0)),
          0
        );
        const discount = selectedOrder.totals?.discount || 0;
        const shipping = selectedOrder.totals?.shipping || 0;
        setSelectedOrder({
          ...selectedOrder,
          items: updatedItems,
          totals: {
            ...selectedOrder.totals,
            subtotal: newSubtotal,
            total: Math.max(0, newSubtotal + shipping - discount),
          },
        });
      }

      alert("Partial return processed successfully.");
      setShowReturnModal(false);
    } catch (error) {
      console.error("❌ Error processing partial return:", error);
      alert(`Error processing partial return: ${error.message}`);
    } finally {
      setIsActionProcessing(false);
      setActiveAction(null);
    }
  };


  return (
    <main className="p-4 md:p-8 bg-[#f9fafb] min-h-screen dark:bg-[#0a0a0a] dark:text-white">
      <div className="max-w-7xl mx-auto">
        <header className="mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold text-gray-900 dark:text-white">Orders<InfoTip label="Orders" /></h1>
            <p className="text-gray-500 mt-1 text-sm dark:text-gray-400">Manage, track, and process customer orders.</p>
          </div>
        </header>

        {customerKey && <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-indigo-50 p-4 text-sm text-indigo-900"><p>Showing orders for the customer you selected.</p><button className="font-semibold underline" onClick={() => router.push("/orders")}>Show all customers</button></div>}
        {/* FILTERS & SEARCH CARD */}
        <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 dark:bg-gray-800/80 dark:border-gray-700 mb-6 space-y-3">
          <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center">
            {/* Search Input */}
            <div className="relative flex-1">
              <input
                type="text"
                placeholder="Search by customer name, phone, email, order ID..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black/5 dark:bg-gray-900 dark:border-gray-700 dark:text-white transition-all"
              />
              <svg className="w-4 h-4 absolute left-3 top-2.5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            </div>

            {/* Reset Filters Button */}
            {hasActiveFilters && (
              <button
                onClick={resetFilters}
                className="px-3.5 py-2 text-xs font-semibold text-rose-600 hover:text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-xl transition-colors dark:bg-rose-900/30 dark:text-rose-300 dark:hover:bg-rose-900/50 flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
                Reset Filters
              </button>
            )}
          </div>

          {/* Filter Dropdowns Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 pt-1">
            {/* Status Filter */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1"><label className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Order Status</label><InfoTip label="Order Status" /></div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-black/5 dark:bg-gray-900 dark:border-gray-700 dark:text-white"
              >
                <option value="all">All Status</option>
                <option value="pending">Pending</option>
                <option value="confirmed">Confirmed</option>
                <option value="shipped">Shipped</option>
                <option value="delivered">Delivered</option>
                <option value="cancelled">Cancelled</option>
                <option value="payment_rejected">Payment Rejected</option>
              </select>
            </div>

            {/* Payment Method Filter */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1"><label className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Payment Method</label><InfoTip label="Payment Method" /></div>
              <select
                value={paymentMethodFilter}
                onChange={(e) => setPaymentMethodFilter(e.target.value)}
                className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-black/5 dark:bg-gray-900 dark:border-gray-700 dark:text-white"
              >
                <option value="all">All Methods</option>
                <option value="online">💳 Online (Instapay)</option>
                <option value="cash">💵 Cash on Delivery</option>
              </select>
            </div>

            {/* Payment Verification / Paid Status Filter */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1"><label className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Payment Status</label><InfoTip label="Payment Status" /></div>
              <select
                value={paymentStatusFilter}
                onChange={(e) => setPaymentStatusFilter(e.target.value)}
                className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-black/5 dark:bg-gray-900 dark:border-gray-700 dark:text-white"
              >
                <option value="all">All Payment Status</option>
                <option value="fully_paid">✓ Fully Paid / Collected</option>
                <option value="deposit_paid">✓ Deposit / payment verified</option>
                <option value="pending_deposit">Deposit / payment to verify</option>
                <option value="pay_on_delivery">Pay on delivery</option>
              </select>
            </div>

            {/* Source Filter (Storefront vs Manual) */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1"><label className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Order Source</label><InfoTip label="Order Source" /></div>
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-black/5 dark:bg-gray-900 dark:border-gray-700 dark:text-white"
              >
                <option value="all">All Sources</option>
                <option value="storefront">Storefront</option>
                <option value="manual">Manual Order</option>
              </select>
            </div>

            {/* Date Range Filter */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1"><label className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Date Range</label><InfoTip label="Date Range" /></div>
              <select
                value={dateRangeFilter}
                onChange={(e) => setDateRangeFilter(e.target.value)}
                className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-black/5 dark:bg-gray-900 dark:border-gray-700 dark:text-white"
              >
                <option value="all">All Time</option>
                <option value="today">Today</option>
                <option value="yesterday">Yesterday</option>
                <option value="last7days">Last 7 Days</option>
                <option value="last30days">Last 30 Days</option>
                <option value="thisMonth">This Month</option>
              </select>
            </div>
          </div>
        </div>

        {/* ORDERS TABLE CARD */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden dark:bg-[#0a0a0a] dark:border-gray-800">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[800px] text-left border-collapse">
              <thead>
                <tr className="bg-gray-50/50 border-b border-gray-100 dark:bg-gray-800 dark:border-gray-700">
                  <th className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider w-14">#</th>
                  <th className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Order<InfoTip label="Order" /></th>
                  <th className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Customer<InfoTip label="Customer" /></th>
                  <th className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Date<InfoTip label="Date" /></th>
                  <th className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Payment<InfoTip label="Payment" /></th>
                  <th className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Total<InfoTip label="Total" /></th>
                  <th className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider text-center">Status<InfoTip label="Status" /></th>
                </tr>
              </thead>

              <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
                {ordersLoading ? (
                  <tr>
                    <td colSpan={7} className="p-20 text-center text-gray-400">
                      <div className="flex flex-col items-center gap-2">
                        <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-gray-300"></div>
                        <span>Loading orders...</span>
                      </div>
                    </td>
                  </tr>
                ) : paginatedOrders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-20 text-center text-gray-400">
                      <div className="flex flex-col items-center gap-2">
                        <svg className="w-8 h-8 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                        <span>No orders found matching your criteria.</span>
                        {hasActiveFilters && (
                          <button
                            onClick={resetFilters}
                            className="mt-2 text-xs font-semibold text-blue-600 hover:underline"
                          >
                            Clear all filters
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  paginatedOrders.map((order, idx) => (
                    <tr
                      key={order.id}
                      onClick={() => setSelectedOrder(order)}
                      className={`group hover:bg-gray-50/80 cursor-pointer transition-colors dark:hover:bg-gray-800 ${
                        (order.status === 'cancelled' || order.status === 'payment_rejected') ? 'opacity-60 bg-gray-50/30' : ''
                      }`}
                    >
                      <td className="p-4 text-xs font-medium text-gray-400">
                        {startIndex + idx + 1}
                      </td>

                      <td className="p-4">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-gray-900 dark:text-white text-sm">
                            #{order.id.slice(0, 6).toUpperCase()}
                          </span>
                          {order.isManual && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-800 uppercase">
                              Manual
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="p-4">
                        <div className="flex flex-col">
                          <span className="text-sm font-medium text-gray-900 dark:text-white">
                            {order.delivery?.firstName} {order.delivery?.lastName}
                          </span>
                          <span className="text-xs text-gray-500 dark:text-gray-400">
                            {order.contact?.email || order.customer?.email || order.delivery?.phone}
                          </span>
                        </div>
                      </td>

                      <td className="p-4 text-sm text-gray-500 dark:text-gray-400">
                        {formatOrderDate(order.createdAt)}
                      </td>

                      <td className="p-4 text-xs">
                        <div className="flex flex-col gap-0.5">
                          <span className="font-medium text-gray-700 dark:text-gray-300">
                            {order.payment?.method === "online" ? "💳 Instapay" : "💵 Cash on Delivery"}
                          </span>
                          <span className="text-[11px] text-gray-400">
                            <span className={order.payment?.fullyPaid ? "text-emerald-600 font-semibold" : order.payment?.paid ? "text-blue-600 font-semibold" : needsPaymentCheck(order) ? "text-amber-600" : ""}>
                              {paymentStatusLabel(order)}
                            </span>
                          </span>
                        </div>
                      </td>

                      <td className="p-4 text-sm font-semibold text-gray-900 dark:text-white">
                        {order.totals?.total?.toLocaleString()} EGP
                        <OrderDiscount order={order} compact />
                      </td>

                      <td className="p-4 text-center">
                        <StatusBadge status={order.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* PAGINATION BAR (15 ORDERS PER PAGE) */}
          <div className="px-6 py-4 border-t border-gray-100 dark:border-gray-800 flex flex-col sm:flex-row items-center justify-between gap-4 bg-gray-50/50 dark:bg-gray-800/40">
            {/* ORDER COUNT DISPLAY */}
            <div className="text-xs sm:text-sm text-gray-600 dark:text-gray-400 font-medium">
              {totalOrders === 0 ? (
                <span>Showing 0 orders</span>
              ) : (
                <span>
                  Showing <strong className="text-gray-900 dark:text-white font-semibold">{startIndex + 1}</strong> to{" "}
                  <strong className="text-gray-900 dark:text-white font-semibold">{endIndex}</strong> of{" "}
                  <strong className="text-gray-900 dark:text-white font-semibold">{totalOrders}</strong>{" "}
                  {totalOrders === 1 ? "order" : "orders"}
                  <span className="text-gray-400 ml-1.5">(15 per page)</span>
                  {hasActiveFilters && totalOrders !== (snapshot?.docs?.length || 0) && (
                    <span className="text-gray-400 ml-1">· {snapshot?.docs?.length || 0} total</span>
                  )}
                </span>
              )}
            </div>

            {/* PAGINATION BUTTONS */}
            <div className="flex items-center gap-1">
              <button
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={ordersLoading || safePage === 1}
                className="px-3 py-1.5 text-xs font-medium border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-white dark:hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                title="Previous Page"
              >
                Previous
              </button>

              <div className="hidden sm:flex items-center gap-1">
                {pageNumbers.map((p, idx) =>
                  p === "..." ? (
                    <span key={`ellipsis-${idx}`} className="px-2 text-xs text-gray-400">
                      ...
                    </span>
                  ) : (
                    <button
                      key={`page-${p}`}
                      onClick={() => setCurrentPage(p)}
                      className={`w-8 h-8 rounded-lg text-xs font-semibold transition-colors ${
                        safePage === p
                          ? "bg-black text-white dark:bg-white dark:text-black shadow-sm"
                          : "border border-gray-200 dark:border-gray-700 hover:bg-white dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300"
                      }`}
                    >
                      {p}
                    </button>
                  )
                )}
              </div>

              <span className="sm:hidden text-xs text-gray-500 font-medium px-2">
                {safePage} / {totalPages}
              </span>

              <button
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={ordersLoading || safePage >= totalPages}
                className="px-3 py-1.5 text-xs font-medium border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-white dark:hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                title="Next Page"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ================== ORDER DETAILS MODAL ================== */}
      {selectedOrder && (
        <OrderDetailsModal
          order={selectedOrder}
          onClose={() => setSelectedOrder(null)}
          updateStatus={updateStatus}
          verdictPayment={verdictPayment}
          confirmTotalCollected={confirmTotalCollected}
          deleteOrder={deleteOrder}
          openReturnModal={openReturnModal}
          isActionProcessing={isActionProcessing}
          activeAction={activeAction}
        />
      )}
      {/* CANCEL CONFIRMATION MODAL */}
      {cancelModalData && (
        <CancelConfirmationModal
          data={cancelModalData}
          onConfirm={handleConfirmCancel}
          onDismiss={handleDismissCancel}
          onReasonChange={(reason) =>
            setCancelModalData((prev) => (prev ? { ...prev, reason } : prev))
          }
        />
      )}
      {/* PARTIAL RETURN MODAL */}
      {showReturnModal && selectedOrder && (
        <PartialReturnModal
          order={selectedOrder}
          returnQtys={returnQtys}
          onQtyChange={(variantId, qty) =>
            setReturnQtys((prev) => ({ ...prev, [variantId]: qty }))
          }
          onDismiss={() => {
            if (!isActionProcessing) setShowReturnModal(false);
          }}
          onSubmit={submitPartialReturn}
          isActionProcessing={isActionProcessing}
          activeAction={activeAction}
        />
      )}
    </main>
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
    <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border ${colors[status] || "bg-gray-50 text-gray-600 border-gray-100"}`}>
      {status}
    </span>
  );
}

function OrderDetailsModal({ order, onClose, updateStatus, verdictPayment, confirmTotalCollected, deleteOrder, openReturnModal, isActionProcessing, activeAction }) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [processingVerdict, setProcessingVerdict] = useState(false);

  const handlePaymentVerdict = async (isPaid) => {
    setProcessingVerdict(true);
    try {
      await verdictPayment(order, isPaid);
    } finally {
      setProcessingVerdict(false);
    }
  };

  const isCancelled = order.status === "cancelled" || order.status === "payment_rejected";

  const timelineSteps = [
    { id: "pending", label: "Pending", icon: "🕒" },
    { id: "confirmed", label: "Confirmed", icon: "📄" },
    { id: "shipped", label: "Shipped", icon: "🚚" },
    { id: "delivered", label: "Delivered", icon: "✅" },
  ];

  const currentStepIndex = timelineSteps.findIndex(s => s.id === order.status);

  const payment = order.payment || {};
  const receipt = useOrderPaymentReceipt(order);
  const receiptUrl = receipt.url;
  const hasScreenshot = !!receiptUrl || payment.receiptUploaded === true;
  const isOnline = payment.method === "online";

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div className="bg-white w-full max-w-3xl rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 max-h-[95vh] flex flex-col dark:bg-[#0a0a0a] dark:border dark:border-gray-800">

        {/* MODAL HEADER */}
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/50 dark:bg-gray-800 dark:border-gray-700">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">Order Details<InfoTip label="Order Details" /></h2>
              {order.isManual && (
                <span className="px-2 py-0.5 rounded text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-800 uppercase">
                  Manual ({order.source || "Manual"})
                </span>
              )}
            </div>
            <p className="text-xs text-gray-500 font-mono dark:text-gray-400">ID: {order.id}</p>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-white rounded-full transition-colors border border-transparent hover:border-gray-200 dark:hover:bg-gray-700 dark:hover:border-gray-600">
            <svg className="w-5 h-5 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <div className="p-6 md:p-8 overflow-y-auto flex-1 custom-scrollbar">

          {order.deliveryDays?.length === 2 && !isCancelled && order.status !== "delivered" && (
            <p className="mb-6 rounded-xl border border-gray-200 px-4 py-3 text-sm text-gray-700 dark:border-gray-700 dark:text-gray-200">
              Promised delivery: <strong>{order.deliveryDays.join(" to ")} working days</strong> from confirming the order.
              {order.customAcknowledgedAt && " Customized hoodie: the customer agreed that it is made specially for them."}
            </p>
          )}
          {/* STEPPER / TIMELINE */}
          {!isCancelled ? (
            <div className="mb-6 md:mb-10 px-0 sm:px-4">
              <div className="flex items-center justify-between relative">
                {/* Connector Line */}
                <div className="absolute top-4 sm:top-5 left-0 w-full h-0.5 bg-gray-100 -z-10"></div>
                <div className="absolute top-4 sm:top-5 left-0 h-0.5 bg-emerald-500 transition-all duration-500 -z-10" style={{ width: `${(currentStepIndex / (timelineSteps.length - 1)) * 100}%` }}></div>
  
                {timelineSteps.map((step, idx) => (
                  <div key={step.id} className="flex flex-col items-center">
                    <div className={`w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center border-2 sm:border-4 transition-all duration-300 ${idx <= currentStepIndex
                      ? "bg-white border-emerald-500 text-sm sm:text-lg"
                      : "bg-white border-gray-100 text-sm sm:text-lg opacity-40"
                      }`}>
                      {step.icon}
                    </div>
                    <span className={`text-[9px] sm:text-xs font-bold mt-2 uppercase tracking-tight text-center ${idx <= currentStepIndex ? "text-gray-900 dark:text-white" : "text-gray-300 dark:text-gray-700"}`}>
                      {step.label}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="mb-6 md:mb-10 px-4 py-3 bg-rose-50 border border-rose-100 rounded-xl flex items-center gap-4 dark:bg-rose-900/20 dark:border-rose-900/50">
              <div className="w-12 h-12 bg-white rounded-full flex items-center justify-center text-2xl shadow-sm dark:bg-rose-900">
                🚫
              </div>
              <div>
                <h4 className="text-rose-700 font-bold dark:text-rose-300 uppercase tracking-wider text-sm">Order {order.status.replace('_', ' ')}<InfoTip label="Order" /></h4>
                <p className="text-rose-600/80 text-xs dark:text-rose-400/80">This order has been terminated and will not proceed further.</p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            {/* LEFT COLUMN: INFO */}
            <div className="space-y-8">
              <section>
                <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest mb-4">Customer info<InfoTip label="Customer info" /></h3>
                <div className="p-4 bg-gray-50 rounded-xl space-y-2 dark:bg-gray-800/50">
                  <p className="font-semibold text-gray-900 dark:text-white">{order.delivery?.firstName} {order.delivery?.lastName}</p>
                  {(order.contact?.email || order.customer?.email) && (
                    <div className="flex items-center gap-2">
                      <svg className="w-4 h-4 text-gray-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                      <p className="text-sm text-gray-600 dark:text-gray-400 break-all">{order.contact?.email || order.customer?.email}</p>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <svg className="w-4 h-4 text-gray-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" /></svg>
                    <p className="text-sm text-gray-600 dark:text-gray-400">{order.delivery?.phone || order.contact?.phone}</p>
                  </div>
                  {order.delivery?.secondPhone && (
                    <div className="flex items-center gap-2">
                      <svg className="w-4 h-4 text-gray-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" /></svg>
                      <p className="text-sm text-gray-600 dark:text-gray-400">{order.delivery.secondPhone} <span className="text-[10px] font-bold text-gray-400 uppercase">(2nd)</span></p>
                    </div>
                  )}
                </div>
              </section>

              <section>
                <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest mb-4">Delivery address<InfoTip label="Delivery address" /></h3>
                <div className="p-4 bg-gray-50 rounded-xl dark:bg-gray-800/50 space-y-1">
                  <p className="text-sm text-gray-800 leading-relaxed dark:text-gray-300">
                    {order.delivery?.address}
                    {order.delivery?.apartment && <>, Apt {order.delivery.apartment}</>}
                  </p>
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    {order.delivery?.city}{order.delivery?.government && <>, {order.delivery.government}</>}
                  </p>
                </div>
              </section>

              <section>
                <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest mb-4">Quick actions<InfoTip label="Quick actions" /></h3>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      updateStatus(order, "confirmed");
                    }}
                    disabled={
                      order.status !== "pending" ||
                      needsPaymentCheck(order) ||
                      isActionProcessing
                    }
                    className={`px-4 py-2 text-white rounded-lg text-xs font-bold transition-colors disabled:opacity-30 disabled:cursor-not-allowed h-10 min-w-[120px] flex items-center justify-center ${
                      needsPaymentCheck(order) && order.status === "pending"
                        ? "bg-gray-400"
                        : "bg-black dark:bg-indigo-600 dark:hover:bg-indigo-700"
                    }`}
                  >
                    {activeAction === "confirmed" ? (
                      <span className="flex items-center gap-1.5">
                        <svg className="animate-spin h-3.5 w-3.5 text-white" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/></svg>
                        Confirming...
                      </span>
                    ) : needsPaymentCheck(order) && order.status === "pending" ? (
                      hasDeposit(order) ? "Verify Deposit First" : "Verify Payment First"
                    ) : (
                      "Confirm Order"
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      updateStatus(order, "shipped");
                    }}
                    disabled={order.status !== "confirmed" || isActionProcessing}
                    className="px-4 py-2 bg-blue-600 text-white rounded-lg text-xs font-bold hover:bg-blue-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed h-10 min-w-[120px] flex items-center justify-center"
                  >
                    {activeAction === "shipped" ? (
                      <span className="flex items-center gap-1.5">
                        <svg className="animate-spin h-3.5 w-3.5 text-white" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/></svg>
                        Shipping...
                      </span>
                    ) : (
                      "Mark Shipped"
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      updateStatus(order, "delivered");
                    }}
                    disabled={order.status !== "shipped" || isActionProcessing}
                    className="px-4 py-2 bg-emerald-600 text-white rounded-lg text-xs font-bold hover:bg-emerald-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer h-10 min-w-[120px] flex items-center justify-center"
                  >
                    {activeAction === "delivered" ? (
                      <span className="flex items-center gap-1.5">
                        <svg className="animate-spin h-3.5 w-3.5 text-white" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/></svg>
                        Delivering...
                      </span>
                    ) : (
                      "Mark Delivered"
                    )}
                  </button>
                  {order.status === "delivered" && !order.payment?.fullyPaid && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        confirmTotalCollected(order);
                      }}
                      disabled={isActionProcessing}
                      className="px-4 py-2 bg-amber-600 text-white rounded-lg text-xs font-bold hover:bg-amber-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed h-10 min-w-[120px] shadow-sm flex items-center justify-center"
                    >
                      {activeAction === "collecting" ? (
                        <span className="flex items-center gap-1.5">
                          <svg className="animate-spin h-3.5 w-3.5 text-white" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/></svg>
                          Saving...
                        </span>
                      ) : (
                        "💰 Confirm Total Collected"
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      updateStatus(order, "cancelled");
                    }}
                    disabled={
                      !["pending", "confirmed"].includes(order.status) ||
                      isActionProcessing
                    }
                    className="px-4 py-2 border border-rose-200 text-rose-600 rounded-lg text-xs font-bold hover:bg-rose-50 transition-colors disabled:opacity-30 disabled:cursor-not-allowed h-10 min-w-[120px] flex items-center justify-center dark:border-rose-900/50 dark:text-rose-400 dark:hover:bg-rose-900/20"
                  >
                    {activeAction === "cancelled" ? (
                      <span className="flex items-center gap-1.5">
                        <svg className="animate-spin h-3.5 w-3.5 text-rose-600" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/></svg>
                        Cancelling...
                      </span>
                    ) : (
                      "Cancel Order"
                    )}
                  </button>
                  {(order.status === "delivered" || order.status === "shipped") && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openReturnModal();
                      }}
                      disabled={isActionProcessing}
                      className="px-4 py-2 bg-rose-100 text-rose-700 rounded-lg text-xs font-bold hover:bg-rose-200 transition-colors disabled:opacity-30 disabled:cursor-not-allowed h-10 min-w-[120px] flex items-center justify-center dark:bg-rose-900/30 dark:text-rose-400"
                    >
                      {activeAction === "returning" ? (
                        <span className="flex items-center gap-1.5">
                          <svg className="animate-spin h-3.5 w-3.5 text-rose-700" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/></svg>
                          Returning...
                        </span>
                      ) : (
                        "Partial Return"
                      )}
                    </button>
                  )}
                </div>
              </section>
            </div>

            {/* RIGHT COLUMN: ITEMS */}
            <div>
              <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest mb-4">Order items</h3>
              <div className="border border-gray-100 rounded-xl overflow-hidden divide-y divide-gray-50 dark:border-gray-800 dark:divide-gray-800">
                {(order.items || []).map((item, i) => (
                  <div key={i} className={`p-4 flex items-center gap-4 bg-white hover:bg-gray-50/50 transition-colors dark:bg-[#0a0a0a] dark:hover:bg-gray-800 ${isCancelled ? 'opacity-70' : ''}`}>
                    <div className="relative w-14 h-14 bg-gray-50 rounded-xl flex-shrink-0 overflow-hidden border border-gray-100 dark:bg-gray-800 dark:border-gray-700">
                      {item.image || item.productImage || (item.images && item.images[0]) ? (
                        <Image
                          src={item.image || item.productImage || item.images[0]}
                          alt={item.title || item.productName || "Product"}
                          fill
                          className="object-cover"
                          sizes="56px"
                          unoptimized
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[10px] font-bold text-gray-300 uppercase bg-gray-50">
                          No IMG
                        </div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm font-bold text-gray-900 truncate dark:text-white ${isCancelled ? 'line-through decoration-rose-500/50' : ''}`}>
                        {item.title || item.productName || "Product"}
                      </p>
                      <div className="flex flex-wrap gap-1.5 mt-1">
                        {(item.color || item.size) ? (
                          <>
                            {item.color && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300 border border-gray-200 dark:border-gray-700 uppercase tracking-tighter">
                                Color: {item.color}
                              </span>
                            )}
                            {item.size && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300 border border-gray-200 dark:border-gray-700 uppercase tracking-tighter">
                                Size: {item.size}
                              </span>
                            )}
                          </>
                        ) : (
                          (item.variant || item.variantName) && (
                            <p className="text-xs text-gray-500 dark:text-gray-400 font-medium">
                              {item.variant || item.variantName}
                            </p>
                          )
                        )}
                        {item.sku && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-medium bg-slate-50 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                            SKU: {item.sku}
                          </span>
                        )}
                      </div>
                      {item.customization?.code && (
                        <dl className="mt-3 space-y-1 rounded-lg border border-gray-200 p-2 text-xs dark:border-gray-700">
                          <dt className="font-bold">Made to order: sleeve embroidery</dt>
                          <dd dir="auto" className="break-words">{item.customization.message}</dd>
                          <dd dir="ltr" className="font-mono">Code sleeve: {(item.customization.bits || []).join(" ") || item.customization.code}</dd>
                          <dd dir="ltr" className="font-mono">Key sleeve: {item.customization.key}</dd>
                          <dd>Thread: {item.customization.thread || item.color}</dd>
                        </dl>
                      )}
                    </div>
                    <div className="text-right">
                      <p className="text-xs font-bold text-gray-900 dark:text-white">
                        x{item.qty} 
                        {item.returnedQty > 0 && <span className="text-rose-500 ml-1">(-{item.returnedQty} returned)</span>}
                      </p>
                      <p className="text-xs text-gray-400 mt-0.5 dark:text-gray-500">
                        {item.returnedQty > 0 ? (
                          <>
                            <span className="line-through mr-1 text-gray-300">{(item.price * item.qty).toLocaleString()}</span>
                            {(item.price * (item.qty - item.returnedQty)).toLocaleString()} EGP
                          </>
                        ) : (
                          `${(item.price * item.qty).toLocaleString()} EGP`
                        )}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              {/* TOTALS TABLE */}
              <div className="mt-6 pt-4 border-t-2 border-dashed border-gray-100 space-y-3">
                <div className="flex justify-between text-sm text-gray-500 dark:text-gray-400">
                  <span>Subtotal</span>
                  <span className="font-medium text-gray-900 dark:text-white">{order.totals?.subtotal?.toLocaleString()} EGP</span>
                </div>
                <div className="flex justify-between text-sm text-gray-500 dark:text-gray-400">
                  <span>Shipping</span>
                  <span className="font-medium text-gray-900 dark:text-white">{order.freeShipping ? `Free (offer, ${order.freeShipping.waivedFee?.toLocaleString()} EGP waived)` : `${order.totals?.shipping?.toLocaleString()} EGP`}</span>
                </div>
                <OrderDiscount order={order} />
                <div className="flex justify-between text-base font-black pt-3 text-gray-900 border-t border-gray-50 dark:text-white dark:border-gray-800">
                  <span>Grand Total</span>
                  <span className="text-emerald-600 dark:text-emerald-400">{order.totals?.total?.toLocaleString()} EGP</span>
                </div>
              </div>

              {/* ── PAYMENT INFO CARD ── */}
              <div className="mt-8">
                <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest mb-4">Payment<InfoTip label="Payment" /></h3>
                <div className={`rounded-xl border-2 p-4 space-y-4 ${payment.paid
                  ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-800/60 dark:bg-emerald-900/20"
                  : "border-amber-200 bg-amber-50/60 dark:border-amber-800/60 dark:bg-amber-900/20"
                  }`}>

                  {/* Method + Status row */}
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`text-lg ${isOnline ? "" : ""}`}>
                        {isOnline ? "💳" : "💵"}
                      </span>
                      <span className="font-bold text-gray-800 dark:text-gray-100 text-sm">
                        {isOnline ? "Online Payment (Instapay)" : "Cash on Delivery"}
                      </span>
                    </div>
                    <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border ${payment.fullyPaid
                      ? "bg-emerald-500 text-white border-emerald-600"
                      : payment.paid
                        ? "bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900 dark:text-emerald-300 dark:border-emerald-700"
                        : "bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900 dark:text-amber-300 dark:border-amber-700"
                      }`}>
                      {paymentStatusLabel(order)}
                    </span>
                  </div>

                  {/* Deposit / Amount row */}
                  {payment.depositAmount > 0 && (
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-gray-500 dark:text-gray-400">
                        {depositLabel(payment)}
                      </span>
                      <span className="font-bold text-gray-900 dark:text-white">
                        {payment.depositAmount.toLocaleString()} EGP
                      </span>
                    </div>
                  )}

                  {hasDeposit(order) && !payment.fullyPaid && (
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-gray-500 dark:text-gray-400">To collect on delivery</span>
                      <span className="font-bold text-gray-900 dark:text-white">{Math.max(0, (order.totals?.total || 0) - payment.depositAmount).toLocaleString()} EGP</span>
                    </div>
                  )}

                  {receipt.loading && <p role="status" className="text-xs text-gray-500">Loading InstaPay receipt…</p>}


                  {receipt.error && <p role="alert" className="text-xs text-red-600">{receipt.error} <button type="button" className="underline" onClick={receipt.retry}>Retry</button></p>}
                  {receiptUrl && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Instapay Receipt</p>
                      <div
                        className="relative w-full h-48 rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700 cursor-zoom-in group"
                        onClick={() => setLightboxOpen(true)}
                      >
                        <Image
                          src={receiptUrl}
                          alt="Instapay receipt"
                          fill
                          className="object-cover group-hover:scale-105 transition-transform duration-300"
                          sizes="(max-width: 768px) 100vw, 400px"
                          unoptimized
                        />
                        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                          <span className="opacity-0 group-hover:opacity-100 transition-opacity text-white font-bold text-xs bg-black/60 px-3 py-1.5 rounded-full">
                            🔍 Click to enlarge
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* No screenshot notice */}
                  {!hasScreenshot && needsPaymentCheck(order) && (
                    <div className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400 bg-amber-100 dark:bg-amber-900/30 rounded-lg px-3 py-2">
                      <span>⚠️</span>
                      <span>No payment screenshot uploaded yet.</span>
                    </div>
                  )}

                  {/* Confirm/Reject Payment buttons */}
                  {(needsPaymentCheck(order) || (order.isManual && !payment.paid)) && order.status !== 'payment_rejected' && order.status !== 'cancelled' && (
                    <div className="flex flex-col gap-2">
                      <button
                        onClick={() => handlePaymentVerdict(true)}
                        disabled={processingVerdict || isActionProcessing || (needsPaymentCheck(order) && Number(payment.depositAmount ?? order.totals?.total ?? 0) > 0 && !receiptUrl)}
                        className="w-full mt-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-sm font-bold transition-colors shadow-sm flex items-center justify-center gap-2"
                      >
                        {processingVerdict ? (
                          <>
                            <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                            </svg>
                            Processing...
                          </>
                        ) : (
                          <>✅ Confirm {hasDeposit(order) ? "Deposit" : isOnline ? "Payment" : "Cash Received"}</>
                        )}
                      </button>
                      
                      <button
                        onClick={() => handlePaymentVerdict(false)}
                        disabled={processingVerdict || isActionProcessing}
                        className="w-full py-2.5 border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-60 disabled:cursor-not-allowed rounded-xl text-sm font-bold transition-colors shadow-sm dark:border-red-900/50 dark:text-red-400 dark:hover:bg-red-900/20"
                      >
                        ❌ Reject Payment
                      </button>
                    </div>
                  )}

                  {payment.paid && (
                    <p className="text-xs text-center text-emerald-700 dark:text-emerald-400 font-semibold">
                      ✓ {hasDeposit(order) ? "Deposit" : "Payment"} has been verified
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* MODAL FOOTER */}
        <div className="p-6 bg-gray-50/50 border-t border-gray-100 flex justify-between items-center dark:bg-gray-800/50 dark:border-gray-700">
          <button
            onClick={() => deleteOrder(order.id)}
            disabled={isActionProcessing}
            className="text-xs font-bold text-rose-500 hover:text-rose-600 px-4 py-2 border border-rose-100 rounded-xl hover:bg-rose-50 transition-all disabled:opacity-30 disabled:cursor-not-allowed dark:border-rose-900/30 dark:hover:bg-rose-900/20"
          >
            {activeAction === 'deleting' ? "Deleting..." : "🗑️ Delete Permanently"}
          </button>
          <button
            onClick={onClose}
            className="px-8 py-2.5 bg-white border border-gray-200 text-gray-700 rounded-xl text-sm font-bold hover:bg-gray-50 hover:border-gray-300 transition-all shadow-sm dark:bg-gray-800 dark:border-gray-600 dark:text-white dark:hover:bg-gray-700"
          >
            Done
          </button>
        </div>
      </div>

      {/* ── SCREENSHOT LIGHTBOX ── */}
      {lightboxOpen && receiptUrl && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 cursor-zoom-out"
          onClick={() => setLightboxOpen(false)}
        >
          <div className="relative max-w-2xl w-full max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <img
              src={receiptUrl}
              alt="Instapay receipt full size"
              className="w-full h-auto max-h-[85vh] object-contain rounded-2xl shadow-2xl"
            />
            <button
              onClick={() => setLightboxOpen(false)}
              className="absolute -top-3 -right-3 w-9 h-9 bg-white rounded-full shadow-lg flex items-center justify-center hover:bg-gray-100 transition-colors"
            >
              <svg className="w-4 h-4 text-gray-700" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
            <a
              href={receiptUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="absolute -bottom-3 left-1/2 -translate-x-1/2 text-xs bg-white text-gray-700 px-4 py-1.5 rounded-full shadow-lg font-semibold hover:bg-gray-50 transition-colors"
              onClick={(e) => e.stopPropagation()}
            >
              Open original ↗
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

function CancelConfirmationModal({ data, onConfirm, onDismiss, onReasonChange }) {
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        onDismiss();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onDismiss]);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in"
      onClick={onDismiss}
    >
      <div
        className="bg-white dark:bg-[#0a0a0a] rounded-2xl shadow-2xl w-full max-w-md overflow-hidden border border-gray-100 dark:border-gray-800 animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 border-b border-gray-100 dark:border-gray-800 flex justify-between items-center bg-gray-50/50 dark:bg-gray-800/30">
          <div className="flex items-center gap-2">
            <span className="text-xl">⚠️</span>
            <h2 className="text-base font-bold text-gray-900 dark:text-white">
              Cancel Order #{data.order?.id?.slice(0, 6)?.toUpperCase()}
            </h2>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            disabled={data.isSubmitting}
            className="p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors disabled:opacity-30"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-900/20 border border-rose-100 dark:border-rose-900/40 text-xs text-rose-700 dark:text-rose-300 leading-relaxed font-medium">
            Are you sure you want to cancel this order? This action will restore deducted inventory to stock and mark the order as cancelled.
          </div>

          <div>
            <div className="flex items-center gap-1"><label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1.5">
              Cancellation Reason (Optional)
            </label><InfoTip label="Cancellation Reason (Optional)" /></div>
            <textarea
              rows={2}
              value={data.reason || ""}
              onChange={(e) => onReasonChange(e.target.value)}
              placeholder="e.g. Customer requested cancellation / unreachable phone..."
              disabled={data.isSubmitting}
              className="w-full text-xs p-3 border border-gray-200 dark:border-gray-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500 dark:bg-gray-800 dark:text-white resize-none"
            />
          </div>
        </div>

        <div className="p-4 bg-gray-50 dark:bg-gray-800/50 border-t border-gray-100 dark:border-gray-800 flex justify-end gap-3">
          <button
            type="button"
            onClick={onDismiss}
            disabled={data.isSubmitting}
            className="px-4 py-2 text-xs font-bold text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-xl transition-colors disabled:opacity-40"
          >
            No, Keep Order
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={data.isSubmitting}
            className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
          >
            {data.isSubmitting ? (
              <>
                <svg className="animate-spin -ml-1 mr-1 h-3.5 w-3.5 text-white" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                </svg>
                Cancelling...
              </>
            ) : (
              "Yes, Cancel Order"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

function PartialReturnModal({
  order,
  returnQtys,
  onQtyChange,
  onDismiss,
  onSubmit,
  isActionProcessing,
  activeAction,
}) {
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && !isActionProcessing) {
        onDismiss();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onDismiss, isActionProcessing]);

  const hasPositiveReturns = Object.values(returnQtys || {}).some((q) => Number(q) > 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in"
      onClick={() => {
        if (!isActionProcessing) onDismiss();
      }}
    >
      <div
        className="bg-white dark:bg-[#0a0a0a] rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-gray-100 dark:border-gray-800 flex justify-between items-center bg-gray-50/50 dark:bg-gray-800/30">
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">Partial Return<InfoTip label="Partial Return" /></h2>
          <button
            type="button"
            onClick={onDismiss}
            disabled={isActionProcessing}
            className="text-gray-400 hover:text-gray-600 transition-colors disabled:opacity-30"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-6 space-y-4 max-h-[60vh] overflow-y-auto">
          <p className="text-sm text-gray-500 mb-4">
            Select the quantity of each item to return. Stock will be restored automatically.
          </p>
          {(order.items || []).map((item, i) => {
            const currentReturned = item.returnedQty || 0;
            const maxReturnable = Math.max(0, item.qty - currentReturned);
            return (
              <div key={item.variantId || i} className="flex items-center justify-between gap-4 p-3 border border-gray-100 dark:border-gray-800 rounded-xl">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold truncate text-gray-900 dark:text-white">{item.title || item.productName || "Product"}</p>
                  <p className="text-xs text-gray-400 mt-1">
                    Ordered: {item.qty} | Returned: {currentReturned} | Max: {maxReturnable}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1"><label className="text-xs font-bold text-gray-500">Return:</label><InfoTip label="Return:" /></div>
                  <input
                    type="number"
                    min="0"
                    max={maxReturnable}
                    disabled={isActionProcessing || maxReturnable === 0}
                    value={returnQtys[`line:${i}`] ?? 0}
                    onChange={(e) => {
                      const val = Math.min(maxReturnable, Math.max(0, parseInt(e.target.value, 10) || 0));
                      onQtyChange(`line:${i}`, val);
                    }}
                    className="w-16 px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-center text-sm font-bold focus:outline-none focus:ring-2 focus:ring-rose-500 dark:bg-gray-800 dark:text-white disabled:opacity-50"
                  />
                </div>
              </div>
            );
          })}
        </div>

        <div className="p-4 bg-gray-50 dark:bg-gray-800/50 border-t border-gray-100 dark:border-gray-800 flex justify-end gap-3">
          <button
            type="button"
            onClick={onDismiss}
            disabled={isActionProcessing}
            className="px-4 py-2 text-sm font-bold text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-lg transition-colors disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onSubmit}
            disabled={isActionProcessing || !hasPositiveReturns}
            className="px-4 py-2 text-sm font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
          >
            {activeAction === "returning" ? (
              <>
                <svg className="animate-spin -ml-1 mr-1 h-3.5 w-3.5 text-white" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                </svg>
                Processing Return...
              </>
            ) : (
              "Process Return"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
