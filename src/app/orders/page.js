"use client";
import { useState, useEffect, useMemo } from "react";
import {
  collection,
  doc,
  updateDoc,
  getDoc,
  query,
  orderBy,
} from "firebase/firestore";
import { db } from "../../firebaseConfig";
import { useCollection } from "react-firebase-hooks/firestore";
import { useAuth } from "../../context/AuthContext";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { useCallback } from "react";
import { logActivity } from "../../utils/logger";

import RoleGuard from "../../components/RoleGuard";

function formatOrderDate(createdAt) {
  if (!createdAt) return "N/A";
  if (typeof createdAt.toDate === "function") {
    return createdAt.toDate().toLocaleDateString("en-GB", {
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
      <OrdersContent />
    </RoleGuard>
  );
}

function OrdersContent() {
  const { user, loading } = useAuth();
  const router = useRouter();

  const [selectedOrder, setSelectedOrder] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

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

  /* MAP & FILTER ORDERS */
  const filteredOrders = useMemo(() => {
    if (!snapshot) return [];

    let list = snapshot.docs.map((docItem) => ({
      id: docItem.id,
      ...docItem.data(),
    }));

    if (statusFilter !== "all") {
      list = list.filter((order) => order.status === statusFilter);
    }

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

    return list;
  }, [snapshot, searchTerm, statusFilter]);

  /* UPDATE STATUS + RESTORE STOCK */
  const updateStatus = async (order, newStatus) => {
    if (order.status === newStatus) return;

    // PREVENT CONFIRMATION IF PAYMENT IS NOT VERIFIED (except manual orders or cash orders)
    const isDepositExempt = Boolean(order.isManual || order.payment?.method === "cash");
    if (newStatus === "confirmed" && !order.payment?.paid && !isDepositExempt) {
      alert("Please confirm the payment (deposit) before confirming this order.");
      return;
    }

    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/orders", {
        method: "PATCH",
        headers: { 
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ 
          orderId: order.id, 
          status: newStatus,
          message: newStatus === 'cancelled' ? (window.prompt("Enter cancellation reason (optional):") || "") : "",
          user: {
            uid: user.uid,
            email: user.email,
            displayName: user.displayName,
            role: user.role || 'user'
          }
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Server returned ${response.status}`);
      }

      // Update local state if modal is open
      if (selectedOrder?.id === order.id) {
        setSelectedOrder({ ...order, status: newStatus });
      }
    } catch (error) {
      console.error("❌ Error updating status:", error);
      alert(`Error updating order status: ${error.message}`);
    }
  };

  /* CONFIRM TOTAL COLLECTION (After Delivery) */
  const confirmTotalCollected = async (order) => {
    if (!confirm("Are you sure you have collected the FULL remaining amount for this order?")) return;

    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/orders", {
        method: "PATCH",
        headers: { 
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ 
          orderId: order.id, 
          paymentFullyPaid: true,
          user: {
            uid: user.uid,
            email: user.email,
            displayName: user.displayName,
            role: user.role || 'user'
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
    }
  };

  /* CONFIRM/REJECT PAYMENT */
  const verdictPayment = async (order, isPaid) => {
    const message = !isPaid ? (window.prompt("Enter reason for payment rejection:") || "Payment was not approved. Please re-order or contact support.") : "";
    
    if (!isPaid && !message) return; // Cancel if no reason provided for rejection

    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/orders", {
        method: "PATCH",
        headers: { 
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ 
          orderId: order.id, 
          status: !isPaid ? 'cancelled' : undefined,
          paymentPaid: isPaid,
          message,
          user: {
            uid: user.uid,
            email: user.email,
            displayName: user.displayName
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
    }
  };

  /* DELETE ORDER PERMANENTLY */
  const deleteOrder = async (orderId) => {
    if (!confirm("⚠️ PERMANENT DELETE: Are you absolutely sure? This order will be removed from the database forever and cannot be recovered.")) return;
    
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/orders", {
        method: "DELETE",
        headers: { 
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ 
          orderId,
          user: {
            uid: user.uid,
            email: user.email,
            displayName: user.displayName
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
    }
  };

  /* PARTIAL RETURN LOGIC */
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [returnQtys, setReturnQtys] = useState({});

  const openReturnModal = () => {
    const initialQtys = {};
    (selectedOrder.items || []).forEach(item => {
      initialQtys[item.variantId] = 0;
    });
    setReturnQtys(initialQtys);
    setShowReturnModal(true);
  };

  const submitPartialReturn = async () => {
    const hasReturns = Object.values(returnQtys).some(q => q > 0);
    if (!hasReturns) {
      alert("No quantities selected for return.");
      return;
    }

    if (!confirm("Are you sure you want to process this partial return? The stock will be restored and totals will be updated.")) return;

    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/orders", {
        method: "PATCH",
        headers: { 
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ 
          orderId: selectedOrder.id, 
          action: 'partial_return',
          returns: returnQtys,
          user: {
            uid: user.uid,
            email: user.email,
            displayName: user.displayName,
            role: user.role || 'user'
          }
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Server returned ${response.status}`);
      }

      alert("Partial return processed successfully. Wait a moment for data to refresh.");
      setShowReturnModal(false);
      // We will let Firestore snapshot listener update the UI
    } catch (error) {
      console.error("❌ Error processing partial return:", error);
      alert(`Error processing partial return: ${error.message}`);
    }
  };


  return (
    <main className="p-4 md:p-8 bg-[#f9fafb] min-h-screen dark:bg-[#1a1b23] dark:text-white">
      <div className="max-w-7xl mx-auto">
        <header className="mb-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Orders</h1>
            <p className="text-gray-500 mt-1 text-sm dark:text-gray-400">Manage and track your customer orders.</p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative">
              <input
                type="text"
                placeholder="Search orders..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-10 pr-4 py-2 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black/5 w-64 shadow-sm transition-all dark:bg-gray-800 dark:border-gray-700 dark:text-white"
              />
              <svg className="w-4 h-4 absolute left-3 top-2.5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-white border border-gray-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-black/5 shadow-sm transition-all outline-none dark:bg-gray-800 dark:border-gray-700 dark:text-white"
            >
              <option value="all">All Status</option>
              <option value="pending">Pending</option>
              <option value="confirmed">Confirmed</option>
              <option value="shipped">Shipped</option>
              <option value="delivered">Delivered</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        </header>

        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-x-auto dark:bg-[#1a1b23] dark:border-gray-800">
          <table className="w-full min-w-[800px] text-left border-collapse">
            <thead>
              <tr className="bg-gray-50/50 border-b border-gray-100 dark:bg-gray-800 dark:border-gray-700">
                <th className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Order</th>
                <th className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Customer</th>
                <th className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Date</th>
                <th className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider">Total</th>
                <th className="p-4 text-xs font-semibold text-gray-500 uppercase tracking-wider text-center">Status</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-gray-50">
              {ordersLoading ? (
                <tr>
                  <td colSpan={5} className="p-20 text-center text-gray-400">
                    <div className="flex flex-col items-center gap-2">
                      <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-gray-300"></div>
                      <span>Loading orders...</span>
                    </div>
                  </td>
                </tr>
              ) : filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-20 text-center text-gray-400">
                    No orders found matching your criteria.
                  </td>
                </tr>
              ) : (
                filteredOrders.map((order) => (
                  <tr
                    key={order.id}
                    onClick={() => setSelectedOrder(order)}
                    className={`group hover:bg-gray-50/80 cursor-pointer transition-colors dark:hover:bg-gray-800 ${
                      (order.status === 'cancelled' || order.status === 'payment_rejected') ? 'opacity-60 bg-gray-50/30' : ''
                    }`}
                  >
                    <td className="p-4">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-gray-900 dark:text-white text-sm">#{order.id.slice(0, 6).toUpperCase()}</span>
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
                        <span className="text-xs text-gray-500 dark:text-gray-400">{order.contact?.email || order.customer?.email || order.delivery?.phone}</span>
                      </div>
                    </td>
                    <td className="p-4 text-sm text-gray-500 dark:text-gray-400">
                      {formatOrderDate(order.createdAt)}
                    </td>
                    <td className="p-4 text-sm font-semibold text-gray-900 dark:text-white">
                      {order.totals?.total?.toLocaleString()} EGP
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
        />
      )}
      {/* PARTIAL RETURN MODAL */}
      {showReturnModal && selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white dark:bg-[#1a1b23] rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
            <div className="p-4 border-b border-gray-100 dark:border-gray-800 flex justify-between items-center bg-gray-50/50 dark:bg-gray-800/30">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white">Partial Return</h2>
              <button onClick={() => setShowReturnModal(false)} className="text-gray-400 hover:text-gray-600 transition-colors">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            
            <div className="p-6 space-y-4 max-h-[60vh] overflow-y-auto">
              <p className="text-sm text-gray-500 mb-4">
                Select the quantity of each item to return. Stock will be restored automatically.
              </p>
              {(selectedOrder.items || []).map((item, i) => {
                const currentReturned = item.returnedQty || 0;
                const maxReturnable = item.qty - currentReturned;
                return (
                  <div key={i} className="flex items-center justify-between gap-4 p-3 border border-gray-100 dark:border-gray-800 rounded-xl">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold truncate text-gray-900 dark:text-white">{item.title}</p>
                      <p className="text-xs text-gray-400 mt-1">
                        Ordered: {item.qty} | Returned so far: {currentReturned}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-xs font-bold text-gray-500">Return:</label>
                      <input
                        type="number"
                        min="0"
                        max={maxReturnable}
                        value={returnQtys[item.variantId] ?? 0}
                        onChange={(e) => {
                          const val = Math.min(maxReturnable, Math.max(0, parseInt(e.target.value) || 0));
                          setReturnQtys(prev => ({ ...prev, [item.variantId]: val }));
                        }}
                        className="w-16 px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-center text-sm font-bold focus:outline-none focus:ring-2 focus:ring-rose-500 dark:bg-gray-800 dark:text-white"
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="p-4 bg-gray-50 dark:bg-gray-800/50 border-t border-gray-100 dark:border-gray-800 flex justify-end gap-3">
              <button
                onClick={() => setShowReturnModal(false)}
                className="px-4 py-2 text-sm font-bold text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={submitPartialReturn}
                className="px-4 py-2 text-sm font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors shadow-sm"
              >
                Process Return
              </button>
            </div>
          </div>
        </div>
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

function OrderDetailsModal({ order, onClose, updateStatus, verdictPayment, confirmTotalCollected, deleteOrder, openReturnModal }) {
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
  const hasScreenshot = !!payment.paymentPhotoUrl;
  const isOnline = payment.method === "online";

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div className="bg-white w-full max-w-3xl rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 max-h-[95vh] flex flex-col dark:bg-[#1a1b23] dark:border dark:border-gray-800">

        {/* MODAL HEADER */}
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/50 dark:bg-gray-800 dark:border-gray-700">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">Order Details</h2>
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
                <h4 className="text-rose-700 font-bold dark:text-rose-300 uppercase tracking-wider text-sm">Order {order.status.replace('_', ' ')}</h4>
                <p className="text-rose-600/80 text-xs dark:text-rose-400/80">This order has been terminated and will not proceed further.</p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            {/* LEFT COLUMN: INFO */}
            <div className="space-y-8">
              <section>
                <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest mb-4">Customer info</h3>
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
                <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest mb-4">Delivery address</h3>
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
                <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest mb-4">Quick actions</h3>
                <div className="flex flex-wrap gap-3">
                  <button
                    onClick={() => updateStatus(order, "confirmed")}
                    disabled={
                      order.status !== "pending" ||
                      (!order.payment?.paid && !order.isManual && order.payment?.method !== "cash")
                    }
                    className={`px-4 py-2 text-white rounded-lg text-xs font-bold transition-colors disabled:opacity-30 disabled:cursor-not-allowed h-10 min-w-[120px] ${
                      !order.payment?.paid && !order.isManual && order.payment?.method !== "cash" && order.status === "pending"
                        ? "bg-gray-400"
                        : "bg-black dark:bg-indigo-600 dark:hover:bg-indigo-700"
                    }`}
                  >
                    {!order.payment?.paid && !order.isManual && order.payment?.method !== "cash" && order.status === "pending"
                      ? "Verify Deposit First"
                      : "Confirm Order"}
                  </button>
                  <button
                    onClick={() => updateStatus(order, "shipped")}
                    disabled={order.status !== "confirmed"}
                    className="px-4 py-2 bg-blue-600 text-white rounded-lg text-xs font-bold hover:bg-blue-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed h-10 min-w-[120px]"
                  >
                    Mark Shipped
                  </button>
                  <button
                    onClick={() => updateStatus(order, "delivered")}
                    disabled={order.status !== "shipped"}
                    className="px-4 py-2 bg-emerald-600 text-white rounded-lg text-xs font-bold hover:bg-emerald-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer h-10 min-w-[120px]"
                  >
                    Mark Delivered
                  </button>
                  {order.status === "delivered" && !order.payment?.fullyPaid && (
                    <button
                      onClick={() => confirmTotalCollected(order)}
                      className="px-4 py-2 bg-amber-600 text-white rounded-lg text-xs font-bold hover:bg-amber-700 transition-colors h-10 min-w-[120px] shadow-sm animate-pulse"
                    >
                      💰 Confirm Total Collected
                    </button>
                  )}
                  <button
                    onClick={() => updateStatus(order, "cancelled")}
                    disabled={order.status === "cancelled" || order.status === "delivered"}
                    className="px-4 py-2 border border-rose-200 text-rose-600 rounded-lg text-xs font-bold hover:bg-rose-50 transition-colors disabled:opacity-30 disabled:cursor-not-allowed h-10 min-w-[120px] dark:border-rose-900/50 dark:text-rose-400 dark:hover:bg-rose-900/20"
                  >
                    Cancel Order
                  </button>
                  {(order.status === "delivered" || order.status === "shipped") && (
                    <button
                      onClick={openReturnModal}
                      className="px-4 py-2 bg-rose-100 text-rose-700 rounded-lg text-xs font-bold hover:bg-rose-200 transition-colors cursor-pointer h-10 min-w-[120px] dark:bg-rose-900/30 dark:text-rose-400"
                    >
                      Partial Return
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
                  <div key={i} className={`p-4 flex items-center gap-4 bg-white hover:bg-gray-50/50 transition-colors dark:bg-[#1a1b23] dark:hover:bg-gray-800 ${isCancelled ? 'opacity-70' : ''}`}>
                    <div className="relative w-14 h-14 bg-gray-50 rounded-xl flex-shrink-0 overflow-hidden border border-gray-100 dark:bg-gray-800 dark:border-gray-700">
                      {item.image || (item.images && item.images[0]) ? (
                        <Image
                          src={item.image || item.images[0]}
                          alt={item.title}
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
                      <p className={`text-sm font-bold text-gray-900 truncate dark:text-white ${isCancelled ? 'line-through decoration-rose-500/50' : ''}`}>{item.title}</p>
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
                          item.variant && <p className="text-xs text-gray-500 dark:text-gray-400 font-medium">{item.variant}</p>
                        )}
                      </div>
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
                  <span className="font-medium text-gray-900 dark:text-white">{order.totals?.shipping?.toLocaleString()} EGP</span>
                </div>
                <div className="flex justify-between text-base font-black pt-3 text-gray-900 border-t border-gray-50 dark:text-white dark:border-gray-800">
                  <span>Grand Total</span>
                  <span className="text-emerald-600 dark:text-emerald-400">{order.totals?.total?.toLocaleString()} EGP</span>
                </div>
              </div>

              {/* ── PAYMENT INFO CARD ── */}
              <div className="mt-8">
                <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest mb-4">Payment</h3>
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
                      {payment.fullyPaid ? "✓ Fully Collected (Total)" : payment.paid ? "✓ Deposit Paid" : "Pending Deposit"}
                    </span>
                  </div>

                  {/* Deposit / Amount row */}
                  {payment.depositAmount != null && (
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-gray-500 dark:text-gray-400">
                        {payment.depositType === "deposit" ? "Deposit (10%)" : "Amount"}
                      </span>
                      <span className="font-bold text-gray-900 dark:text-white">
                        {payment.depositAmount.toLocaleString()} EGP
                      </span>
                    </div>
                  )}

                  {/* Screenshot */}
                  {hasScreenshot && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Instapay Receipt</p>
                      <div
                        className="relative w-full h-48 rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700 cursor-zoom-in group"
                        onClick={() => setLightboxOpen(true)}
                      >
                        <Image
                          src={payment.paymentPhotoUrl}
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
                  {!hasScreenshot && isOnline && (
                    <div className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400 bg-amber-100 dark:bg-amber-900/30 rounded-lg px-3 py-2">
                      <span>⚠️</span>
                      <span>No payment screenshot uploaded yet.</span>
                    </div>
                  )}

                  {/* Confirm/Reject Payment buttons */}
                  {!payment.paid && order.status !== 'payment_rejected' && order.status !== 'cancelled' && (
                    <div className="flex flex-col gap-2">
                      <button
                        onClick={() => handlePaymentVerdict(true)}
                        disabled={processingVerdict || (isOnline && !hasScreenshot && !order.isManual)}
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
                          <>✅ Confirm {isOnline ? "Payment" : "Cash Received"}</>
                        )}
                      </button>
                      
                      <button
                        onClick={() => handlePaymentVerdict(false)}
                        disabled={processingVerdict}
                        className="w-full py-2.5 border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-60 disabled:cursor-not-allowed rounded-xl text-sm font-bold transition-colors shadow-sm dark:border-red-900/50 dark:text-red-400 dark:hover:bg-red-900/20"
                      >
                        ❌ Reject Payment
                      </button>
                    </div>
                  )}

                  {payment.paid && (
                    <p className="text-xs text-center text-emerald-700 dark:text-emerald-400 font-semibold">
                      ✓ Payment has been verified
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
            className="text-xs font-bold text-rose-500 hover:text-rose-600 px-4 py-2 border border-rose-100 rounded-xl hover:bg-rose-50 transition-all dark:border-rose-900/30 dark:hover:bg-rose-900/20"
          >
            🗑️ Delete Permanently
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
      {lightboxOpen && hasScreenshot && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 cursor-zoom-out"
          onClick={() => setLightboxOpen(false)}
        >
          <div className="relative max-w-2xl w-full max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <img
              src={payment.paymentPhotoUrl}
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
              href={payment.paymentPhotoUrl}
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
