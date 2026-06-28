
"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import Image from "next/image";
import Link from "next/link";
import { db } from "../../firebaseConfig";
import {
  collection,
  deleteDoc,
  updateDoc,
  serverTimestamp,
  doc,
  query,
  orderBy,
  limit,
  getDocs,
  startAfter,
  endBefore,
  limitToLast,
} from "firebase/firestore";
import format from "date-fns/format";
import { useAuth } from "../../context/AuthContext";
import { useRouter } from "next/navigation";
import { logActivity } from "../../utils/logger";

import RoleGuard from "../../components/RoleGuard";

export default function ProductsPage() {
  return (
    <RoleGuard allowedRoles={["admin", "worker"]}>
      <ProductsContent />
    </RoleGuard>
  );
}

function ProductsContent() {
  const { user } = useAuth();
  const router = useRouter();

  const [searchTerm, setSearchTerm] = useState("");
  const [productToDelete, setProductToDelete] = useState(null);

  // Pagination State
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [firstDoc, setFirstDoc] = useState(null);
  const [lastDoc, setLastDoc] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [isLastPage, setIsLastPage] = useState(false);

  // Stats State
  const [stats, setStats] = useState({ total: 0, active: 0, outOfStock: 0 });

  const fetchStats = async () => {
    try {
      const snap = await getDocs(collection(db, "products"));
      const allDocs = snap.docs.map(d => d.data());
      setStats({
        total: snap.size,
        active: allDocs.filter(p => p.status === "active").length,
        outOfStock: allDocs.filter(p => {
          const stock = p.variants ? p.variants.reduce((s, v) => s + v.stock, 0) : 0;
          return stock === 0;
        }).length
      });
    } catch (err) {
      console.error("Stats fetch error:", err);
    }
  };

  const fetchProducts = useCallback(async (direction = "initial") => {
    setLoading(true);
    try {
      let q;
      const productsRef = collection(db, "products");

      if (direction === "next" && lastDoc) {
        q = query(
          productsRef,
          orderBy("createdAt", "desc"),
          startAfter(lastDoc),
          limit(pageSize)
        );
      } else if (direction === "prev" && firstDoc) {
        q = query(
          productsRef,
          orderBy("createdAt", "desc"),
          endBefore(firstDoc),
          limitToLast(pageSize)
        );
      } else {
        q = query(
          productsRef,
          orderBy("createdAt", "desc"),
          limit(pageSize)
        );
      }

      const snap = await getDocs(q);

      if (snap.empty) {
        if (direction === "next") setIsLastPage(true);
        setLoading(false);
        return;
      }

      const docs = snap.docs.map(docItem => {
        const data = docItem.data();
        const totalStock = data.variants
          ? data.variants.reduce((sum, v) => sum + v.stock, 0)
          : 0;

        return {
          id: docItem.id,
          ...data,
          totalStock,
          price: Number(data.price || 0),
          createdAt: data.createdAt || null,
        };
      }).filter(p => !p.isArchived);

      setProducts(docs);
      setFirstDoc(snap.docs[0]);
      setLastDoc(snap.docs[snap.docs.length - 1]);

      if (snap.docs.length < pageSize) {
        setIsLastPage(true);
      } else {
        setIsLastPage(false);
      }

      if (direction === "next") setPage(p => p + 1);
      if (direction === "prev") setPage(p => Math.max(1, p - 1));
      if (direction === "initial") setPage(1);

    } catch (err) {
      console.error("Error fetching products:", err);
    } finally {
      setLoading(false);
    }
  }, [firstDoc, lastDoc, pageSize]);

  useEffect(() => {
    fetchProducts();
    fetchStats();
  }, []);

  /* ---------------- DELETE ---------------- */
  const deleteProduct = async () => {
    if (!productToDelete) return;

    try {
      const token = user ? await user.getIdToken() : '';
      const res = await fetch(`/api/products/${productToDelete}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to archive product');
      }

      setProductToDelete(null);
      fetchProducts();
      fetchStats();
    } catch (err) {
      console.error(err);
      alert(err.message || 'Error archiving product');
    }
  };

  /* ---------------- FILTER ---------------- */
  const filteredProducts = products.filter((product) =>
    (product.title || "").toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <main className="p-6 bg-gray-50 min-h-screen dark:bg-[#1a1b23] dark:text-white">
      {/* HEADER */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-8">
        <h1 className="text-2xl font-semibold">Products</h1>

        <div className="flex flex-col sm:flex-row gap-4 items-stretch sm:items-center w-full md:w-auto">
          <input
            type="text"
            placeholder="Search products..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="border px-4 py-2 rounded-lg dark:bg-gray-800 dark:border-gray-700 dark:text-white flex-1"
          />

          <Link href="/createproduct">
            <button className="bg-black text-white px-6 py-2 rounded-lg w-full sm:w-auto whitespace-nowrap">
              Add Product
            </button>
          </Link>
        </div>
      </div>

      {/* STATS CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 mb-8">
        <div className="bg-white p-6 rounded-xl shadow-sm dark:bg-gray-800 border dark:border-gray-700">
          <p className="text-sm text-gray-500 mb-1">Total Products</p>
          <p className="text-2xl font-bold">{stats.total}</p>
        </div>
        <div className="bg-white p-6 rounded-xl shadow-sm dark:bg-gray-800 border dark:border-gray-700">
          <p className="text-sm text-gray-500 mb-1">Active Products</p>
          <p className="text-2xl font-bold text-green-600">{stats.active}</p>
        </div>
        <div className="bg-white p-6 rounded-xl shadow-sm dark:bg-gray-800 border dark:border-gray-700">
          <p className="text-sm text-gray-500 mb-1">Out of Stock</p>
          <p className="text-2xl font-bold text-red-600">{stats.outOfStock}</p>
        </div>
      </div>

      {/* TABLE */}
      <div className="bg-white rounded-xl shadow-sm overflow-x-auto dark:bg-[#1a1b23] dark:border dark:border-gray-800">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-gray-100 text-gray-600 uppercase text-xs dark:bg-gray-800 dark:text-gray-400">
            <tr>
              <th className="p-4 text-left w-16">S/N</th>
              <th className="p-4 text-left">Image</th>
              <th className="p-4 text-left">Name</th>
              <th className="p-4 text-left">Price</th>
              <th className="p-4 text-left">Stock</th>
              <th className="p-4 text-left">Variants</th>
              <th className="p-4 text-left">Created</th>
              <th className="p-4 text-left">Best Seller</th>
              <th className="p-4 text-left">Actions</th>
            </tr>
          </thead>

          <tbody>
            {loading && products.length === 0 ? (
              <tr>
                <td colSpan={9} className="p-10 text-center">
                  Loading products…
                </td>
              </tr>
            ) : filteredProducts.length === 0 ? (
              <tr>
                <td colSpan={9} className="p-10 text-center text-gray-400">
                  No products found
                </td>
              </tr>
            ) : (
              filteredProducts.map((product, index) => (
                <tr key={product.id} className="border-t dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/50">
                  <td className="p-4 font-medium text-gray-500">
                    {(page - 1) * pageSize + index + 1}
                  </td>

                  <td className="p-4">
                    {product.images[0] && (
                      <Image
                        src={product.images[0]}
                        alt={product.title}
                        width={50}
                        height={50}
                        className="rounded object-cover"
                        unoptimized
                      />
                    )}
                  </td>

                  <td className="p-4 font-medium dark:text-white">
                    {product.title}
                  </td>

                  <td className="p-4 dark:text-gray-300">
                    {product.originalPrice && product.originalPrice !== product.price ? (
                      <div className="flex flex-col">
                        <span className="text-gray-400 line-through text-xs">EGP {product.originalPrice}</span>
                        <span className="text-green-600 font-medium">EGP {product.price}</span>
                      </div>
                    ) : (
                      <span>EGP {product.price}</span>
                    )}
                  </td>

                  <td className="p-4">
                    <span
                      className={`min-w-[48px] px-2 py-1 rounded-full text-xs ${product.totalStock === 0
                          ? "bg-red-100 text-red-700"
                          : product.totalStock < 5
                            ? "bg-yellow-100 text-yellow-700"
                            : "bg-green-100 text-green-700"
                        }`}
                    >
                      {product.totalStock} total
                    </span>
                  </td>

                  <td className="p-4 text-gray-500">
                    {product.variants?.length || 0}
                  </td>

                  <td className="p-4 text-gray-500">
                    {product.createdAt
                      ? format(product.createdAt.toDate(), "dd MMM yyyy")
                      : "-"}
                  </td>

                  <td className="p-4">
                    {product.isBestSeller ? (
                      <span className="bg-purple-100 text-purple-700 px-2 py-1 rounded-full text-xs min-w-[70px]">
                        ★ Best Seller
                      </span>
                    ) : (
                      <span className="text-gray-400 text-xs">—</span>
                    )}
                  </td>

                  <td className="p-4 space-x-3">
                    <button
                      onClick={() => router.push(`/products/edit/${product.id}`)}
                      className="text-blue-600 hover:underline"
                    >
                      Edit
                    </button>

                    <button
                      onClick={() => setProductToDelete(product.id)}
                      className="text-red-600 hover:underline"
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

      {/* PAGINATION CONTROLS */}
      <div className="mt-6 flex items-center justify-between">
        <p className="text-sm text-gray-500">
          Page {page}
        </p>
        <div className="flex gap-2">
          <button
            onClick={() => fetchProducts("prev")}
            disabled={loading || page === 1}
            className="px-4 py-2 border rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-50"
          >
            Previous
          </button>
          <button
            onClick={() => fetchProducts("next")}
            disabled={loading || isLastPage}
            className="px-4 py-2 bg-black text-white rounded-lg hover:bg-gray-800 disabled:opacity-50"
          >
            Next
          </button>
        </div>
      </div>

      {/* DELETE MODAL */}
      {productToDelete && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-[100]">
          <div className="bg-white p-6 rounded-xl w-[400px] dark:bg-[#1a1b23] dark:border dark:border-gray-800 dark:text-white">
            <h2 className="font-semibold mb-4">Delete Product?</h2>
            <p className="text-sm text-gray-500 mb-6">Are you sure you want to remove this product?</p>

            <div className="flex justify-end gap-4">
              <button
                onClick={() => setProductToDelete(null)}
                className="border px-4 py-2 rounded"
              >
                Cancel
              </button>

              <button
                onClick={deleteProduct}
                className="bg-red-600 text-white px-4 py-2 rounded"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
