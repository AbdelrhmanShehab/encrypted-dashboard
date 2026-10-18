"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import Image from "next/image";
import Link from "next/link";
import { db } from "../../firebaseConfig";
import {
  collection,
  query,
  orderBy,
  getDocs,
} from "firebase/firestore";
import format from "date-fns/format";
import { useAuth } from "../../context/AuthContext";
import { useRouter } from "next/navigation";
import RoleGuard from "../../components/RoleGuard";
import InfoTip from "../../components/InfoTip";
import { categoryForProduct } from "../../utils/storeOperations";
import { useCollection } from "react-firebase-hooks/firestore";

export default function ProductsPage() {
  return (
    <RoleGuard allowedRoles={["admin", "worker"]}>
      <ProductsContent />
    </RoleGuard>
  );
}

function ProductsContent() {
  const { user, role } = useAuth();
  const router = useRouter();

  // Search & Filter State
  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [stockFilter, setStockFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [bestSellerFilter, setBestSellerFilter] = useState("all");
  const [sortBy, setSortBy] = useState("newest");

  // Pagination State (Default 15 items per page, consistent with Orders and Business Overview)
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  // Data State
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [productToDelete, setProductToDelete] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);

  // Fetch all products
  const fetchAllProducts = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, "products"));

      const docs = snap.docs.map((docItem) => {
        const data = docItem.data();
        const totalStock = Array.isArray(data.variants)
          ? data.variants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0)
          : Number(data.stock) || 0;

        return {
          id: docItem.id,
          ...data,
          isArchived: Boolean(data.isArchived || data.status === "archived"),
          totalStock,
          price: Number(data.price || 0),
          createdAt: data.createdAt || null,
        };
      });

      setProducts(docs);
    } catch (err) {
      console.error("Error fetching products:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch categories
  const fetchCategories = useCallback(async () => {
    try {
      const snap = await getDocs(collection(db, "categories"));
      const list = snap.docs.map((d) => ({
        id: d.id,
        name: d.data().name || d.id,
        slug: d.data().slug || "",
      }));
      setCategories(list);
    } catch (err) {
      console.error("Error fetching categories:", err);
    }
  }, []);

  useEffect(() => {
    fetchAllProducts();
    fetchCategories();
  }, [fetchAllProducts, fetchCategories]);

  // Only live categories are selectable; orphaned products remain visible.
  const [liveCategories] = useCollection(collection(db, "categories"));
  useEffect(() => {
    if (liveCategories) setCategories(liveCategories.docs.map(item => ({ ...item.data(), id: item.id })));
  }, [liveCategories]);
  const allCategoryNames = useMemo(() => categories.map(item => ({ ...item, value: item.id })).sort((a, b) => a.name.localeCompare(b.name)), [categories]);
  useEffect(() => { if (categoryFilter !== "all" && categoryFilter !== "uncategorized" && !categories.some(item => item.id === categoryFilter)) setCategoryFilter("all"); }, [categories, categoryFilter]);

  // Overall Catalog Stats
  const stats = useMemo(() => {
    const activeProducts = products.filter((p) => !p.isArchived);
    const total = activeProducts.length;
    const active = activeProducts.filter((p) => p.status === "active").length;
    const outOfStock = activeProducts.filter((p) => p.totalStock === 0).length;
    const lowStock = activeProducts.filter((p) => p.totalStock > 0 && p.totalStock < 5).length;
    const archived = products.filter((p) => p.isArchived).length;
    return { total, active, outOfStock, lowStock, archived };
  }, [products]);

  // Filter & Sort
  const filteredProducts = useMemo(() => {
    let list = [...products];

    // Status filter (Active Catalog / Active Only / Draft Only / Archived)
    if (statusFilter === "archived") {
      list = list.filter((p) => p.isArchived);
    } else if (statusFilter === "active") {
      list = list.filter((p) => !p.isArchived && p.status === "active");
    } else if (statusFilter === "draft") {
      list = list.filter((p) => !p.isArchived && p.status === "draft");
    } else {
      // "all" defaults to all active catalog products (non-archived)
      list = list.filter((p) => !p.isArchived);
    }

    // Search filter
    if (searchTerm.trim() !== "") {
      const term = searchTerm.toLowerCase();
      list = list.filter((p) => {
        const titleMatch = (p.title || "").toLowerCase().includes(term);
        const catMatch = (p.category || "").toLowerCase().includes(term);
        const descMatch = (p.description || "").toLowerCase().includes(term);
        return titleMatch || catMatch || descMatch;
      });
    }

    // Category filter
    if (categoryFilter !== "all") {
      list = list.filter((p) => { const category = categoryForProduct(p, categories); return categoryFilter === "uncategorized" ? !category : category?.id === categoryFilter; });
    }

    // Stock filter
    if (stockFilter === "in_stock") {
      list = list.filter((p) => p.totalStock > 0);
    } else if (stockFilter === "low_stock") {
      list = list.filter((p) => p.totalStock > 0 && p.totalStock < 5);
    } else if (stockFilter === "out_of_stock") {
      list = list.filter((p) => p.totalStock === 0);
    }

    // Best Seller filter
    if (bestSellerFilter === "best_seller") {
      list = list.filter((p) => Boolean(p.isBestSeller));
    } else if (bestSellerFilter === "regular") {
      list = list.filter((p) => !p.isBestSeller);
    }

    // Sorting
    list.sort((a, b) => {
      const getTimestamp = (item) => {
        if (!item.createdAt) return 0;
        if (typeof item.createdAt.toMillis === "function") return item.createdAt.toMillis();
        if (typeof item.createdAt.toDate === "function") return item.createdAt.toDate().getTime();
        const d = new Date(item.createdAt);
        return isNaN(d.getTime()) ? 0 : d.getTime();
      };

      if (sortBy === "newest") {
        return getTimestamp(b) - getTimestamp(a);
      }
      if (sortBy === "oldest") {
        return getTimestamp(a) - getTimestamp(b);
      }
      if (sortBy === "price_asc") {
        return (a.price || 0) - (b.price || 0);
      }
      if (sortBy === "price_desc") {
        return (b.price || 0) - (a.price || 0);
      }
      if (sortBy === "name_asc") {
        return (a.title || "").localeCompare(b.title || "");
      }
      if (sortBy === "name_desc") {
        return (b.title || "").localeCompare(a.title || "");
      }
      if (sortBy === "stock_asc") {
        return a.totalStock - b.totalStock;
      }
      if (sortBy === "stock_desc") {
        return b.totalStock - a.totalStock;
      }
      return 0;
    });

    return list;
  }, [products, categories, searchTerm, categoryFilter, stockFilter, statusFilter, bestSellerFilter, sortBy]);

  // Reset page when any filter or search changes
  useEffect(() => {
    setPage(1);
  }, [searchTerm, categoryFilter, stockFilter, statusFilter, bestSellerFilter, sortBy, pageSize]);

  // Pagination calculations
  const totalFiltered = filteredProducts.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const safePage = Math.max(1, Math.min(page, totalPages));
  const startIndex = (safePage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalFiltered);
  const paginatedProducts = filteredProducts.slice(startIndex, endIndex);

  const hasActiveFilters =
    searchTerm.trim() !== "" ||
    categoryFilter !== "all" ||
    stockFilter !== "all" ||
    statusFilter !== "all" ||
    bestSellerFilter !== "all" ||
    sortBy !== "newest";

  const resetFilters = () => {
    setSearchTerm("");
    setCategoryFilter("all");
    setStockFilter("all");
    setStatusFilter("all");
    setBestSellerFilter("all");
    setSortBy("newest");
    setPage(1);
  };

  /* ---------------- RESTORE PRODUCT ---------------- */
  const restoreProduct = async (productId) => {
    if (isRestoring) return;
    try {
      setIsRestoring(true);
      const token = user ? await user.getIdToken() : "";
      const res = await fetch(`/api/products/${productId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isArchived: false, status: "active" }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to restore product");
      }

      await fetchAllProducts();
    } catch (err) {
      console.error(err);
      alert(err.message || "Error restoring product");
    } finally {
      setIsRestoring(false);
    }
  };

  /* ---------------- DELETE PRODUCT ---------------- */
  const deleteProduct = async () => {
    if (!productToDelete || isDeleting) return;

    try {
      setIsDeleting(true);
      let token = user ? await user.getIdToken() : "";
      let res = await fetch(`/api/products/${productToDelete}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (res.status === 401 && user) {
        token = await user.getIdToken(true);
        res = await fetch(`/api/products/${productToDelete}`, {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
      }

      if (!res.ok) {
        if (role === 'admin' || user) {
          try {
            const { doc, deleteDoc } = await import("firebase/firestore");
            await deleteDoc(doc(db, "products", productToDelete));
            setProductToDelete(null);
            await fetchAllProducts();
            return;
          } catch (clientErr) {
            console.error("Client fallback delete product failed:", clientErr);
          }
        }
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to delete product");
      }

      setProductToDelete(null);
      await fetchAllProducts();
    } catch (err) {
      if (role === 'admin' || user) {
        try {
          const { doc, deleteDoc } = await import("firebase/firestore");
          await deleteDoc(doc(db, "products", productToDelete));
          setProductToDelete(null);
          await fetchAllProducts();
          return;
        } catch (clientErr) {
          console.error("Client fallback delete product failed:", clientErr);
        }
      }
      console.error(err);
      alert(err.message || "Error deleting product");
    } finally {
      setIsDeleting(false);
    }
  };

  // Generate pagination page numbers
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

  return (
    <main className="p-4 md:p-8 bg-gray-50 min-h-screen dark:bg-[#1a1b23] dark:text-white">
      {/* HEADER */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900 dark:text-white">Products<InfoTip label="Products" /></h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            Manage your store catalog, variants, and inventory.
          </p>
        </div>

        <div className="flex items-center gap-3 w-full md:w-auto">
          <Link href="/createproduct" className="w-full sm:w-auto">
            <button className="bg-black text-white px-5 py-2.5 rounded-xl font-medium text-sm hover:bg-gray-800 transition-colors w-full sm:w-auto shadow-sm flex items-center justify-center gap-2">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
              </svg>
              Add Product
            </button>
          </Link>
        </div>
      </div>

      {/* STATS CARDS */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 mb-6">
        <div className="bg-white p-5 rounded-2xl shadow-sm dark:bg-gray-800 border border-gray-100 dark:border-gray-700">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Total Products</p>
          <p className="text-2xl font-bold text-gray-900 dark:text-white">{stats.total}</p>
        </div>
        <div className="bg-white p-5 rounded-2xl shadow-sm dark:bg-gray-800 border border-gray-100 dark:border-gray-700">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Active</p>
          <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">{stats.active}</p>
        </div>
        <div className="bg-white p-5 rounded-2xl shadow-sm dark:bg-gray-800 border border-gray-100 dark:border-gray-700">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Low Stock (&lt;5)</p>
          <p className="text-2xl font-bold text-amber-600 dark:text-amber-400">{stats.lowStock}</p>
        </div>
        <div className="bg-white p-5 rounded-2xl shadow-sm dark:bg-gray-800 border border-gray-100 dark:border-gray-700">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Out of Stock</p>
          <p className="text-2xl font-bold text-rose-600 dark:text-rose-400">{stats.outOfStock}</p>
        </div>
        <div
          onClick={() => setStatusFilter((curr) => (curr === "archived" ? "all" : "archived"))}
          className={`p-5 rounded-2xl shadow-sm border transition-all cursor-pointer ${
            statusFilter === "archived"
              ? "bg-purple-50 border-purple-300 dark:bg-purple-950/40 dark:border-purple-600"
              : "bg-white border-gray-100 dark:bg-gray-800 dark:border-gray-700 hover:border-purple-200 dark:hover:border-purple-800"
          }`}
          title="Click to view archived products"
        >
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Archived</p>
          <p className="text-2xl font-bold text-purple-600 dark:text-purple-400">{stats.archived}</p>
        </div>
      </div>

      {/* FILTER & SEARCH BAR */}
      <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 dark:bg-gray-800/80 dark:border-gray-700 mb-6 space-y-3">
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center">
          {/* Search Box */}
          <div className="relative flex-1">
            <input
              type="text"
              placeholder="Search by title, category, description..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-black/5 dark:bg-gray-900 dark:border-gray-700 dark:text-white transition-all"
            />
            <svg
              className="w-4 h-4 absolute left-3 top-2.5 text-gray-400"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>

          {/* Quick Clear Button */}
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

        {/* Dropdown Filters Row */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 pt-1">
          {/* Category Filter */}
          <div className="flex flex-col gap-1">
            <label className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Category</label><InfoTip label="Category filter">Choose a current category. Products from a deleted category are under Uncategorized / deleted category.</InfoTip>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-black/5 dark:bg-gray-900 dark:border-gray-700 dark:text-white"
            >
              <option value="all">All Categories</option>
              <option value="uncategorized">Uncategorized / deleted category</option>
              {allCategoryNames.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          {/* Stock Filter */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1"><label className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Stock Status</label><InfoTip label="Stock Status" /></div>
            <select
              value={stockFilter}
              onChange={(e) => setStockFilter(e.target.value)}
              className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-black/5 dark:bg-gray-900 dark:border-gray-700 dark:text-white"
            >
              <option value="all">All Stock Levels</option>
              <option value="in_stock">In Stock (&gt;0)</option>
              <option value="low_stock">Low Stock (1–4)</option>
              <option value="out_of_stock">Out of Stock (0)</option>
            </select>
          </div>

          {/* Product Status (Active Catalog / Active Only / Draft Only / Archived) */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1"><label className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Status</label><InfoTip label="Status" /></div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-black/5 dark:bg-gray-900 dark:border-gray-700 dark:text-white"
            >
              <option value="all">Active Catalog ({stats.total})</option>
              <option value="active">Active Only ({stats.active})</option>
              <option value="draft">Draft Only</option>
              <option value="archived">Archived ({stats.archived})</option>
            </select>
          </div>

          {/* Best Seller Filter */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1"><label className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Highlight</label><InfoTip label="Highlight" /></div>
            <select
              value={bestSellerFilter}
              onChange={(e) => setBestSellerFilter(e.target.value)}
              className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-black/5 dark:bg-gray-900 dark:border-gray-700 dark:text-white"
            >
              <option value="all">All Products</option>
              <option value="best_seller">★ Best Sellers</option>
              <option value="regular">Regular</option>
            </select>
          </div>

          {/* Sort By */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1"><label className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">Sort By</label><InfoTip label="Sort By" /></div>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-black/5 dark:bg-gray-900 dark:border-gray-700 dark:text-white"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="name_asc">Name: A to Z</option>
              <option value="name_desc">Name: Z to A</option>
              <option value="stock_asc">Stock: Low to High</option>
              <option value="stock_desc">Stock: High to Low</option>
            </select>
          </div>
        </div>
      </div>

      {/* TABLE */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden dark:bg-[#1a1b23] dark:border-gray-800">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-gray-50/75 text-gray-500 uppercase text-xs border-b border-gray-100 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-400">
              <tr>
                <th className="p-4 text-left w-14">#</th>
                <th className="p-4 text-left">Product<InfoTip label="Product" /></th>
                <th className="p-4 text-left">Category<InfoTip label="Category" /></th>
                <th className="p-4 text-left">Price<InfoTip label="Price" /></th>
                <th className="p-4 text-left">Stock<InfoTip label="Stock" /></th>
                <th className="p-4 text-left">Variants<InfoTip label="Variants" /></th>
                <th className="p-4 text-left">Created<InfoTip label="Created" /></th>
                <th className="p-4 text-left">Status<InfoTip label="Status" /></th>
                <th className="p-4 text-left">Best Seller<InfoTip label="Best Seller" /></th>
                <th className="p-4 text-right pr-6">Actions<InfoTip label="Actions" /></th>
              </tr>
            </thead>

            <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
              {loading ? (
                <tr>
                  <td colSpan={10} className="p-16 text-center text-gray-400">
                    <div className="flex flex-col items-center gap-2">
                      <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-gray-400"></div>
                      <span>Loading products...</span>
                    </div>
                  </td>
                </tr>
              ) : paginatedProducts.length === 0 ? (
                <tr>
                  <td colSpan={10} className="p-16 text-center text-gray-400">
                    <div className="flex flex-col items-center gap-2">
                      <svg className="w-8 h-8 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
                      </svg>
                      <span>No products found matching your filters.</span>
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
                paginatedProducts.map((product, index) => (
                  <tr
                    key={product.id}
                    className="hover:bg-gray-50/60 dark:hover:bg-gray-800/50 transition-colors"
                  >
                    <td className="p-4 font-medium text-gray-400 text-xs">
                      {startIndex + index + 1}
                    </td>

                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        <div className="relative w-12 h-12 rounded-lg overflow-hidden bg-gray-100 flex-shrink-0 border border-gray-100 dark:border-gray-700">
                          {product.images?.[0] ? (
                            <Image
                              src={product.images[0]}
                              alt={product.title}
                              fill
                              className="object-cover"
                              unoptimized
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[9px] text-gray-400 uppercase">
                              No IMG
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-gray-900 dark:text-white truncate max-w-[220px]">
                            {product.title}
                          </p>
                          <p className="text-[11px] text-gray-400 font-mono truncate max-w-[200px]">
                            ID: {product.id.slice(0, 8)}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="p-4 text-xs font-medium text-gray-600 dark:text-gray-300">
                      <span className="px-2 py-1 bg-gray-100 dark:bg-gray-800 rounded-md">
                        {categoryForProduct(product, categories)?.name || "Uncategorized / deleted category"}
                      </span>
                    </td>

                    <td className="p-4 dark:text-gray-300 text-xs font-semibold">
                      {product.originalPrice && product.originalPrice !== product.price ? (
                        <div className="flex flex-col">
                          <span className="text-gray-400 line-through text-[11px]">
                            {Number(product.originalPrice).toLocaleString()} EGP
                          </span>
                          <span className="text-emerald-600 font-bold">
                            {Number(product.price).toLocaleString()} EGP
                          </span>
                        </div>
                      ) : (
                        <span>{Number(product.price).toLocaleString()} EGP</span>
                      )}
                    </td>

                    <td className="p-4">
                      <span
                        className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold ${
                          product.totalStock === 0
                            ? "bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-900/30 dark:text-rose-300"
                            : product.totalStock < 5
                            ? "bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-900/30 dark:text-amber-300"
                            : "bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300"
                        }`}
                      >
                        {product.totalStock} {product.totalStock === 1 ? "unit" : "units"}
                      </span>
                    </td>

                    <td className="p-4 text-xs text-gray-500">
                      {product.variants?.length ? (
                        <span className="text-gray-700 dark:text-gray-300 font-medium">
                          {product.variants.length} {product.variants.length === 1 ? "variant" : "variants"}
                        </span>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>

                    <td className="p-4 text-xs text-gray-500">
                      {product.createdAt
                        ? format(
                            product.createdAt.toDate ? product.createdAt.toDate() : new Date(product.createdAt),
                            "dd MMM yyyy"
                          )
                        : "—"}
                    </td>

                    <td className="p-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                          product.isArchived
                            ? "bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300"
                            : product.status === "active"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
                            : "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400"
                        }`}
                      >
                        {product.isArchived ? "archived" : (product.status || "active")}
                      </span>
                    </td>

                    <td className="p-4">
                      {product.isBestSeller ? (
                        <span className="bg-purple-50 text-purple-700 border border-purple-200 px-2 py-0.5 rounded-full text-[11px] font-semibold dark:bg-purple-900/30 dark:text-purple-300 dark:border-purple-800">
                          ★ Best Seller
                        </span>
                      ) : (
                        <span className="text-gray-300 text-xs dark:text-gray-600">—</span>
                      )}
                    </td>

                    <td className="p-4 text-right pr-6 space-x-2">
                      {product.isArchived ? (
                        <button
                          onClick={() => restoreProduct(product.id)}
                          disabled={isRestoring}
                          className="text-xs font-semibold px-2.5 py-1 text-emerald-600 hover:bg-emerald-50 rounded-md transition-colors dark:hover:bg-emerald-900/30 dark:text-emerald-400 disabled:opacity-50"
                        >
                          Restore
                        </button>
                      ) : (
                        <button
                          onClick={() => router.push(`/products/edit/${product.id}`)}
                          className="text-xs font-semibold px-2.5 py-1 text-blue-600 hover:bg-blue-50 rounded-md transition-colors dark:hover:bg-blue-900/30 dark:text-blue-400"
                        >
                          Edit
                        </button>
                      )}

                      <button
                        onClick={() => setProductToDelete(product.id)}
                        className="text-xs font-semibold px-2.5 py-1 text-rose-600 hover:bg-rose-50 rounded-md transition-colors dark:hover:bg-rose-900/30 dark:text-rose-400"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* PAGINATION CONTROLS & PRODUCT COUNT BAR */}
        <div className="px-6 py-4 border-t border-gray-100 dark:border-gray-800 flex flex-col sm:flex-row items-center justify-between gap-4 bg-gray-50/50 dark:bg-gray-800/40">
          {/* PRODUCT COUNT INDICATOR */}
          <div className="text-xs sm:text-sm text-gray-600 dark:text-gray-400 font-medium flex items-center gap-2 flex-wrap">
            {totalFiltered === 0 ? (
              <span>Showing 0 products</span>
            ) : (
              <span>
                Showing <strong className="text-gray-900 dark:text-white font-semibold">{startIndex + 1}</strong> to{" "}
                <strong className="text-gray-900 dark:text-white font-semibold">{endIndex}</strong> of{" "}
                <strong className="text-gray-900 dark:text-white font-semibold">{totalFiltered}</strong>{" "}
                {totalFiltered === 1 ? "product" : "products"}
                {statusFilter === "archived" ? (
                  <span className="text-purple-600 dark:text-purple-400 font-semibold ml-1.5">(Archived)</span>
                ) : (
                  hasActiveFilters && totalFiltered !== stats.total && (
                    <span className="text-gray-400 ml-1">({stats.total} total active in catalog)</span>
                  )
                )}
              </span>
            )}
          </div>

          {/* PAGE CONTROLS & PAGE SIZE */}
          <div className="flex items-center gap-3">
            {/* Page Size Selector */}
            <div className="flex items-center gap-1.5 text-xs text-gray-500">
              <span>Show:</span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="bg-white border border-gray-200 rounded-lg px-2 py-1 text-xs text-gray-700 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-200 outline-none"
              >
                <option value={10}>10</option>
                <option value={15}>15</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
            </div>

            {/* Pagination Buttons */}
            <div className="flex items-center gap-1">
              <button
                onClick={() => setPage(Math.max(1, safePage - 1))}
                disabled={loading || safePage === 1}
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
                      onClick={() => setPage(p)}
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
                onClick={() => setPage(Math.min(totalPages, safePage + 1))}
                disabled={loading || safePage >= totalPages}
                className="px-3 py-1.5 text-xs font-medium border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-white dark:hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                title="Next Page"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* DELETE MODAL */}
      {productToDelete && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-[1px] flex items-center justify-center z-[100] p-4">
          <div className="bg-white p-6 rounded-2xl w-full max-w-md shadow-2xl dark:bg-[#1a1b23] dark:border dark:border-gray-800 dark:text-white">
            <h2 className="text-lg font-bold mb-2">Delete Product Permanently?<InfoTip label="Delete Product Permanently?" /></h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-6 leading-relaxed">
              Are you sure you want to delete this product? It will be removed from your store catalog.
              Historical orders referencing this product will remain completely preserved.
            </p>

            <div className="flex justify-end gap-3">
              <button
                onClick={() => setProductToDelete(null)}
                disabled={isDeleting}
                className="px-4 py-2 border border-gray-200 dark:border-gray-700 rounded-xl text-sm font-medium hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
              >
                Cancel
              </button>

              <button
                onClick={deleteProduct}
                disabled={isDeleting}
                className="bg-rose-600 text-white px-5 py-2 rounded-xl text-sm font-semibold hover:bg-rose-700 transition-colors disabled:opacity-50 flex items-center gap-2"
              >
                {isDeleting ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                    Deleting...
                  </>
                ) : (
                  "Delete Product"
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
