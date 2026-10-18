"use client";
import InfoTip from "../../components/InfoTip";


import { useEffect, useState, useMemo } from "react";
import { db, storage } from "../../firebaseConfig";
import {
  collection,
  addDoc,
  getDocs,
  serverTimestamp,
  deleteDoc,
  doc,
  updateDoc,
} from "firebase/firestore";
import { ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { useAuth } from "../../context/AuthContext";
import { useRouter } from "next/navigation";
import Image from "next/image";

import RoleGuard from "../../components/RoleGuard";

export default function Categories() {
  return (
    <RoleGuard allowedRoles={["admin", "worker"]}>
      <CategoriesContent />
    </RoleGuard>
  );
}

function CategoriesContent() {
  const { user } = useAuth();
  const router = useRouter();

  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState("");
  const [imageFile, setImageFile] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState("");
  const [editImageFile, setEditImageFile] = useState(null);

  const fetchData = async () => {
    setLoading(true);
    try {
      const catSnap = await getDocs(collection(db, "categories"));
      setCategories(catSnap.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  /* ---------------- CATEGORY ACTIONS ---------------- */

  const addCategory = async () => {
    if (!name.trim()) return;
    setLoading(true);
    try {
      let imageUrl = "";
      if (imageFile) {
        const imgRef = ref(storage, `categories/${Date.now()}-${imageFile.name}`);
        await uploadBytes(imgRef, imageFile);
        imageUrl = await getDownloadURL(imgRef);
      }
      
      const token = user ? await user.getIdToken() : '';
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ name, image: imageUrl })
      });
      
      if (!res.ok) {
        const data = await res.json();
        alert(data.error || 'Failed to create category');
        return;
      }
      
      setName("");
      setImageFile(null);
      fetchData();
    } catch (error) {
      console.error(error);
      alert('Error creating category');
    } finally {
      setLoading(false);
    }
  };

  const saveEdit = async (cat) => {
    try {
      let imageUrl = cat.image || "";
      if (editImageFile) {
        const imgRef = ref(storage, `categories/${Date.now()}-${editImageFile.name}`);
        await uploadBytes(imgRef, editImageFile);
        imageUrl = await getDownloadURL(imgRef);
      }
      
      const token = user ? await user.getIdToken() : '';
      const res = await fetch(`/api/categories/${cat.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ name: editName, image: imageUrl })
      });
      
      if (!res.ok) {
        const data = await res.json();
        alert(data.error || 'Failed to update category');
        return;
      }
      
      setEditingId(null);
      fetchData();
    } catch (error) {
      console.error(error);
      alert('Error updating category');
    }
  };

  const deleteCategory = async (id) => {
    if (!confirm("Delete this category?")) return;
    try {
      const token = user ? await user.getIdToken() : '';
      const res = await fetch(`/api/categories/${id}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      
      if (!res.ok) {
        const data = await res.json();
        alert(data.error || 'Failed to delete category');
        return;
      }
      
      fetchData();
    } catch (error) {
      console.error(error);
      alert('Error deleting category');
    }
  };

  return (
    <main className="p-4 md:p-8 bg-gray-50/50 min-h-screen dark:bg-[#1a1b23] dark:text-white transition-colors duration-300">
      <div className="max-w-7xl mx-auto">
        <header className="mb-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div>
            <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white tracking-tight">Categories<InfoTip label="Categories" /></h1>
            <p className="text-gray-500 mt-1 dark:text-gray-400 font-medium">Manage your product departments and structures.</p>
          </div>
        </header>

        {/* ADD CATEGORY FORM */}
        <div className="bg-white p-6 md:p-8 rounded-3xl shadow-sm border border-gray-100 mb-12 dark:bg-gray-900/40 dark:border-gray-800 backdrop-blur-sm">
          <h2 className="text-xl font-bold mb-6 flex items-center gap-3">
            <div className="w-10 h-10 bg-black text-white rounded-xl flex items-center justify-center dark:bg-white dark:text-black">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 4v16m8-8H4" />
              </svg>
            </div>
            Create New Category
          <InfoTip label="Create New Category" /></h2>
          
          <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_auto] gap-6 items-end">
            <div className="space-y-2">
              <div className="flex items-center gap-1"><label className="text-xs font-black uppercase tracking-widest text-gray-400 ml-1">Category Name</label><InfoTip label="Category Name" /></div>
              <input
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Menswear, Electronics, Home Decor..."
                className="w-full bg-gray-50/50 border border-gray-200 px-5 py-3 rounded-2xl text-sm focus:outline-none focus:ring-4 focus:ring-black/5 transition-all dark:bg-gray-800 dark:border-gray-700 dark:text-white dark:focus:ring-white/5"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1"><label className="text-xs font-black uppercase tracking-widest text-gray-400 ml-1">Icon / Image</label><InfoTip label="Icon / Image" /></div>
              <div className="relative group overflow-hidden rounded-2xl">
                <input
                  type="file"
                  accept="image/*"
                  onChange={e => setImageFile(e.target.files?.[0] || null)}
                  className="absolute inset-0 opacity-0 cursor-pointer z-10"
                />
                <div className="px-6 py-3 bg-gray-50/50 border border-gray-200 rounded-2xl text-sm text-gray-500 group-hover:bg-gray-100 transition-colors flex items-center gap-3 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-400">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                  </svg>
                  <span className="truncate max-w-[150px]">
                    {imageFile ? imageFile.name : 'Upload Category Image'}
                  </span>
                </div>
              </div>
            </div>

            <button
              onClick={addCategory}
              disabled={loading || !name.trim()}
              className="bg-black text-white px-10 py-3 rounded-2xl text-sm font-black h-[50px] hover:scale-[1.02] active:scale-[0.98] transition-all disabled:opacity-20 disabled:hover:scale-100 dark:bg-white dark:text-black shadow-lg shadow-black/10 dark:shadow-white/5"
            >
              {loading ? "Processing..." : "Create Category"}
            </button>
          </div>
        </div>

        {/* CATEGORIES GRID */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8">
          {categories.map(cat => (
            <div
              key={cat.id}
              className="group bg-white rounded-3xl p-6 shadow-sm border border-gray-100 hover:shadow-xl hover:shadow-black/5 hover:-translate-y-1 transition-all duration-300 dark:bg-gray-900/40 dark:border-gray-800"
            >
              <div className="flex flex-col items-center text-center gap-5">
                <div className="relative w-32 h-32 bg-gray-50 rounded-2xl p-1 overflow-hidden transition-all duration-500 group-hover:rotate-2 dark:bg-gray-800 shadow-inner">
                  {cat.image ? (
                    <img src={cat.image} alt={cat.name} className="w-full h-full object-cover rounded-xl shadow-sm" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-gray-300">
                      <svg className="w-12 h-12" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                    </div>
                  )}
                </div>

                <div className="w-full">
                  {editingId === cat.id ? (
                    <div className="space-y-4">
                      <input
                        value={editName}
                        onChange={e => setEditName(e.target.value)}
                        className="w-full bg-gray-50 border border-gray-200 px-4 py-2.5 rounded-xl text-sm font-bold focus:outline-none dark:bg-gray-800 dark:border-gray-700 dark:text-white"
                      />
                      <div className="relative">
                         <input
                          type="file"
                          accept="image/*"
                          onChange={e => setEditImageFile(e.target.files?.[0] || null)}
                          className="absolute inset-0 opacity-0 cursor-pointer z-10"
                        />
                        <div className="text-[10px] uppercase font-black tracking-widest text-blue-500 bg-blue-50 dark:bg-blue-900/20 py-2 rounded-lg">
                          {editImageFile ? 'Ready to Change' : 'Update Icon'}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      <h3 className="text-xl font-bold text-gray-900 dark:text-white line-clamp-1 mb-1">{cat.name}</h3>
                      <p className="inline-block px-3 py-1 bg-gray-50 text-[10px] font-black uppercase tracking-widest text-gray-400 rounded-lg dark:bg-gray-800/50">
                        /{cat.slug}
                      </p>
                    </>
                  )}
                </div>

                <div className="w-full flex items-center justify-between pt-4 border-t border-gray-50 dark:border-gray-800/50">
                  {editingId === cat.id ? (
                    <>
                      <button onClick={() => saveEdit(cat)} className="flex-1 text-xs font-bold text-green-600 hover:bg-green-50 py-2.5 rounded-xl transition-all">Save</button>
                      <button onClick={() => setEditingId(null)} className="flex-1 text-xs font-bold text-gray-400 hover:bg-gray-50 py-2.5 rounded-xl transition-all">Cancel</button>
                    </>
                  ) : (
                    <>
                      <button onClick={() => { setEditingId(cat.id); setEditName(cat.name); }} className="flex-1 text-xs font-bold text-indigo-600 hover:bg-indigo-50 py-2.5 rounded-xl transition-all">Edit</button>
                      <button onClick={() => deleteCategory(cat.id)} className="flex-1 text-xs font-bold text-rose-500 hover:bg-rose-50 py-2.5 rounded-xl transition-all">Remove</button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
