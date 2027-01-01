"use client";
import FitGuideFields from "../../../../components/FitGuideFields";
import { fitGuideDraft, fitGuideFromDraft } from "../../../../utils/fitGuide";
import ColorPhotoFields from "../../../../components/ColorPhotoFields";
import { productColors } from "../../../../utils/colorImages";
import { uploadColorPhotos } from "../../../../utils/uploadColorPhotos";
import { CATALOG_IMAGE_ACCEPT } from "../../../../utils/catalogImageLimits";
import { uploadCatalogImage } from "../../../../utils/uploadCatalogImage";

import { useEffect, useState } from "react";
import { db } from "../../../../firebaseConfig";
import {
  doc,
  getDoc,
  collection,
  getDocs,
} from "firebase/firestore";
import { useRouter, useParams } from "next/navigation";
import { useAuth } from "../../../../context/AuthContext";
import Image from "next/image";
import InfoTip from "../../../../components/InfoTip";
import RoleGuard from "../../../../components/RoleGuard";
import { categoryForProduct } from "../../../../utils/storeOperations";

export default function EditProductPage() { return <RoleGuard allowedRoles={["admin", "worker"]}><EditProductContent /></RoleGuard>; }

function EditProductContent() {
  const { id } = useParams();
  const router = useRouter();
  const { user } = useAuth();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [originalData, setOriginalData] = useState(null);
  const [categories, setCategories] = useState([]);

  const [form, setForm] = useState({
    title: "",
    description: "",
    category: "",
    price: "",
    originalPrice: "",
    cost: "",
    status: "active",
    isBestSeller: false,
  });

  const [variants, setVariants] = useState([]);
  const [images, setImages] = useState([]);
  const [fitDraft, setFitDraft] = useState({});
  const [fitGuideModified, setFitGuideModified] = useState(false);
  const [colorPhotos, setColorPhotos] = useState({});
  const photoColors = productColors(variants);
  const [newImages, setNewImages] = useState([]);
  const galleryImages = [
    ...images.map((image, index) => ({ id: `existing-${index}`, label: `Product photo ${index + 1}`, value: image })),
    ...newImages.map((image, index) => ({ id: `new-${index}`, label: `New product photo ${index + 1}`, value: image })),
  ];

  // For adding new variants
  const [newVariant, setNewVariant] = useState({ color: "", size: "", stock: 0 });
  const [variantsModified, setVariantsModified] = useState(false);

  /* ---------------- LOAD DATA ---------------- */
  useEffect(() => {
    const fetchData = async () => {
      try {
        // Fetch Product
        const snap = await getDoc(doc(db, "products", id));
        if (!snap.exists()) {
          router.push("/products");
          return;
        }

        const data = snap.data();
        setForm({
          title: data.title || "",
          description: data.description || "",
          category: data.category || "",
          price: data.price ?? "",
          originalPrice: data.originalPrice ?? "",
          cost: data.cost ?? "",
          status: data.status || "active",
          isBestSeller: data.isBestSeller || false,
        });

        setOriginalData(data);
        setVariants(data.variants || []);
        setFitDraft(fitGuideDraft(data.fitGuide));
        setFitGuideModified(false);
        setImages(data.images || []);
        setColorPhotos(Object.fromEntries(Object.entries(data.colorImages || {}).flatMap(([name, photo]) =>
          typeof photo === "string" && photo ? [[name.trim().toLowerCase(), photo]] : []
        )));

        // Fetch Categories
        const catSnap = await getDocs(collection(db, "categories"));
        setCategories(catSnap.docs.map(doc => ({ id: doc.id, ...doc.data() })));

      } catch (err) {
        setError("Failed to load product data");
      } finally {
        setLoading(false);
      }
    };

    if (id) fetchData();
  }, [id, router]);

  /* ---------------- ACTIONS ---------------- */

  const removeImage = (index) => {
    const removed = images[index];
    setImages(prev => prev.filter((_, i) => i !== index));
    setColorPhotos(prev => Object.fromEntries(Object.entries(prev).filter(([, photo]) => photo !== removed)));
  };

  const removeNewImage = (index) => {
    const removed = newImages[index];
    setNewImages(prev => prev.filter((_, i) => i !== index));
    setColorPhotos(prev => Object.fromEntries(Object.entries(prev).filter(([, photo]) => photo !== removed)));
  };

  const addVariant = () => {
    if (!newVariant.color || !newVariant.size) {
      alert("Please enter color and size");
      return;
    }
    const colorClean = newVariant.color.trim();
    const sizeClean = newVariant.size.trim();
    const vid = `${colorClean}-${sizeClean}`.toLowerCase().replace(/\s/g, "");

    if (variants.some(v => v.id === vid)) {
      alert("A variant with this color and size already exists");
      return;
    }

    const stockVal = Math.max(0, parseInt(newVariant.stock) || 0);
    setVariants([...variants, { color: colorClean, size: sizeClean, stock: stockVal, id: vid }]);
    setNewVariant({ color: "", size: "", stock: 0 });
    setVariantsModified(true);
  };

  const removeVariant = (vid) => {
    setVariants(variants.filter(v => v.id !== vid));
    setVariantsModified(true);
  };

  const updateVariantStock = (vid, stock) => {
    const stockVal = Math.max(0, parseInt(stock) || 0);
    setVariants(variants.map(v => v.id === vid ? { ...v, stock: stockVal } : v));
    setVariantsModified(true);
  };

  /* ---------------- SAVE ---------------- */
  const handleSave = async () => {
    setError("");

    if (!form.title.trim()) return setError("Title required");
    if (!form.price || !Number.isFinite(Number(form.price)) || Number(form.price) <= 0) return setError("Valid price required");
    if (form.cost !== "" && (!Number.isFinite(Number(form.cost)) || Number(form.cost) < 0)) return setError("Cost cannot be negative");
    if (variantsModified && !variants.length) return setError("At least one variant is required");
    if (!images.length && !newImages.length) return setError("Keep at least one photo in the product gallery.");

    if (form.originalPrice !== "" && (!Number.isFinite(Number(form.originalPrice)) || Number(form.originalPrice) < Number(form.price))) return setError("Original price must be at least the sale price, or leave it blank.");
    if (!categoryForProduct({ category: form.category }, categories)) return setError("Choose a current category. The previous category may have been deleted.");
    try {
      const fitGuide = fitGuideModified ? fitGuideFromDraft(fitDraft, variants) : undefined;
      setSaving(true);

      const uploaded = [];
      for (const file of newImages) {
        uploaded.push(await uploadCatalogImage(user, file, "product"));
      }

      const updatedImages = [...images, ...uploaded];
      const colorImages = await uploadColorPhotos(user, photoColors, colorPhotos, newImages, uploaded);

      const updateData = {
        title: form.title,
        description: form.description,
        category: form.category,
        price: Number(form.price),
        originalPrice: form.originalPrice !== "" ? Number(form.originalPrice) : null,
        cost: form.cost !== "" ? Number(form.cost) : 0,
        status: form.status,
        isBestSeller: form.isBestSeller,
        images: updatedImages,
        colorImages,
        ...(fitGuideModified ? { fitGuide } : {}),
      };

      // Only include variants if the admin explicitly modified inventory
      if (variantsModified) {
        updateData.variants = variants;
      }

      const token = user ? await user.getIdToken() : '';
      const res = await fetch(`/api/products/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(updateData)
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to update product via API');
      }

      router.push("/products");

    } catch (err) {
      console.error(err);
      setError(err.message || "Failed to update product");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return (
    <div className="flex items-center justify-center min-h-screen">
      <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-black"></div>
    </div>
  );

  return (
    <main className="p-6 bg-gray-50 min-h-screen dark:bg-[#0a0a0a] dark:text-white">
      <div className="max-w-4xl mx-auto bg-white dark:bg-gray-900 rounded-3xl p-8 shadow-sm border border-gray-100 dark:border-gray-800">
        <header className="flex justify-between items-center mb-8">
          <h1 className="text-2xl font-bold">Edit Product<InfoTip label="Edit Product" /></h1>
          <button
            onClick={() => router.back()}
            className="text-sm text-gray-500 hover:text-black dark:hover:text-white"
          >
            Cancel
          </button>
        </header>

        {error && (
          <div className="bg-red-50 text-red-600 p-4 rounded-2xl mb-6 text-sm border border-red-100">
            {error}
          </div>
        )}

        <div className="space-y-6">
          {/* BASIC INFO */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <div className="flex items-center gap-1"><label className="text-xs font-bold uppercase tracking-widest text-gray-400">Title</label><InfoTip label="Title" /></div>
              <input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3 rounded-xl focus:outline-none focus:ring-2 focus:ring-black dark:focus:ring-white transition-all"
                placeholder="Product Name"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1"><label className="text-xs font-bold uppercase tracking-widest text-gray-400">Category</label><InfoTip label="Category" /></div>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3 rounded-xl focus:outline-none transition-all"
              >
                <option value="">Select Category</option>
                {form.category && !categoryForProduct({ category: form.category }, categories) && <option value={form.category} disabled>Previous category removed - choose a category</option>}
                {categories.map(cat => (
                  <option key={cat.id} value={cat.slug || cat.name}>{cat.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-1"><label className="text-xs font-bold uppercase tracking-widest text-gray-400">Description</label><InfoTip label="Description" /></div>
            <textarea
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3 rounded-xl focus:outline-none h-32"
              placeholder="Product details..."
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-widest text-gray-400">Sale price (EGP)</label><InfoTip label="Sale price">What the customer pays for one item.</InfoTip>
              <input
                type="number" min="0"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
                className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3 rounded-xl focus:outline-none"
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-widest text-gray-400">Original price (EGP)</label><InfoTip label="Original price">The price before a discount. Customers see it crossed out. Leave it empty if there is no discount.</InfoTip>
              <input
                type="number" min="0"
                value={form.originalPrice}
                onChange={(e) => setForm({ ...form, originalPrice: e.target.value })}
                className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3 rounded-xl focus:outline-none"
                placeholder="Optional"
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-widest text-gray-400">Product cost (EGP)</label><InfoTip label="Product cost">What you paid for one item. Customers do not see this. We use it to work out your profit.</InfoTip>
              <input
                type="number" min="0"
                value={form.cost}
                onChange={(e) => setForm({ ...form, cost: e.target.value })}
                className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-3 rounded-xl focus:outline-none"
                placeholder="Cost per item"
              />
            </div>
            {Number(form.price) > 0 && Number(form.cost) > 0 && Number(form.price) < Number(form.cost) && (
              <div className="md:col-span-3 text-amber-600 bg-amber-50 p-3 rounded text-sm font-semibold flex items-center gap-2">
                ⚠️ Warning: The selling price is lower than the product cost.
              </div>
            )}
          </div>

          {/* STATUS & BEST SELLER */}
          <div className="flex flex-wrap gap-8 items-center py-4 border-y border-gray-100 dark:border-gray-800">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1"><label className="text-sm font-medium">Status:</label><InfoTip label="Status:" /></div>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="bg-gray-100 dark:bg-gray-800 px-4 py-2 rounded-lg text-sm outline-none"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>

            <div className="flex items-center gap-1"><label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isBestSeller}
                onChange={(e) => setForm({ ...form, isBestSeller: e.target.checked })}
                className="w-5 h-5 rounded-md accent-black"
              />
              <span className="text-sm font-medium">Best Seller</span>
            </label><InfoTip label="Best Seller" /></div>
          </div>

          {/* IMAGES */}
          <div className="space-y-4">
            <div className="flex items-center gap-1"><label className="text-xs font-bold uppercase tracking-widest text-gray-400">Product Images</label><InfoTip label="Product Images" /></div>
            
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-4">
              {/* Existing Images */}
              {images.map((img, idx) => (
                <div key={idx} className="relative group aspect-square rounded-2xl overflow-hidden border border-gray-100 dark:border-gray-800">
                  <Image src={img} alt="Product" fill className="object-cover" />
                  <button
                    onClick={() => removeImage(idx)}
                    className="absolute top-2 right-2 bg-red-500 text-white p-1.5 rounded-full opacity-0 group-hover:opacity-100 transition-opacity shadow-lg"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              ))}

              {/* New Image Previews */}
              {newImages.map((file, idx) => (
                <div key={`new-${idx}`} className="relative group aspect-square rounded-2xl overflow-hidden border border-gray-100 dark:border-gray-800 bg-blue-50/50">
                   <div className="absolute inset-0 flex items-center justify-center text-[10px] font-black text-blue-500 uppercase tracking-tighter">New</div>
                   <Image src={URL.createObjectURL(file)} alt="Preview" fill className="object-cover opacity-60" />
                   <button
                    onClick={() => removeNewImage(idx)}
                    className="absolute top-2 right-2 bg-red-500 text-white p-1.5 rounded-full shadow-lg"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              ))}

              {/* Upload Button */}
              <label className="aspect-square rounded-2xl border-2 border-dashed border-gray-200 dark:border-gray-700 flex flex-col items-center justify-center cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
                <input
                  type="file"
                  multiple
                  accept={CATALOG_IMAGE_ACCEPT}
                  onChange={(e) => setNewImages([...newImages, ...Array.from(e.target.files)])}
                  className="hidden"
                />
                <svg className="w-6 h-6 text-gray-400 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" />
                </svg>
                <span className="text-[10px] font-bold text-gray-400 uppercase">Add Photos</span>
              </label>
            </div>
          </div>

          {/* VARIANTS */}
          <div className="space-y-4 pt-6">
             <div className="flex items-center gap-1"><label className="text-xs font-bold uppercase tracking-widest text-gray-400">Inventory & Variants</label><InfoTip label="Inventory & Variants" /></div>
             
             <div className="bg-gray-50 dark:bg-gray-800/50 p-6 rounded-3xl border border-gray-100 dark:border-gray-800">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
                  <input
                    placeholder="Color (e.g. Red)"
                    value={newVariant.color}
                    onChange={e => setNewVariant({...newVariant, color: e.target.value})}
                    className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 p-3 rounded-xl text-sm"
                  />
                  <input
                    placeholder="Size (e.g. XL)"
                    value={newVariant.size}
                    onChange={e => setNewVariant({...newVariant, size: e.target.value})}
                    className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 p-3 rounded-xl text-sm"
                  />
                  <div className="flex gap-2">
                    <input
                      type="number" min="0"
                      placeholder="Stock"
                      value={newVariant.stock}
                      onChange={e => setNewVariant({...newVariant, stock: Number(e.target.value)})}
                      className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 p-3 rounded-xl text-sm flex-1"
                    />
                    <button
                      onClick={addVariant}
                      className="bg-black dark:bg-white dark:text-black text-white px-4 rounded-xl text-sm font-bold"
                    >
                      Add
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  {variants.map((v) => (
                    <div key={v.id} className="bg-white dark:bg-gray-900 p-4 rounded-2xl flex items-center justify-between border border-gray-100 dark:border-gray-800">
                      <div className="flex gap-4 items-center">
                        <span className="px-3 py-1 bg-gray-100 dark:bg-gray-800 rounded-lg text-xs font-bold">{v.color}</span>
                        <span className="px-3 py-1 bg-gray-100 dark:bg-gray-800 rounded-lg text-xs font-bold">{v.size}</span>
                      </div>
                      <div className="flex items-center gap-4">
                        <div className="flex items-center gap-2">
                          <div className="flex items-center gap-1"><label className="text-[10px] font-black uppercase text-gray-400">Stock</label><InfoTip label="Stock" /></div>
                          <input
                            type="number" min="0"
                            value={v.stock}
                            onChange={(e) => updateVariantStock(v.id, e.target.value)}
                            className="w-16 bg-gray-50 dark:bg-gray-800 border-none p-1 text-center rounded-lg text-sm font-bold"
                          />
                        </div>
                        <button
                          onClick={() => removeVariant(v.id)}
                          className="text-red-500 hover:bg-red-50 p-2 rounded-xl transition-colors"
                        >
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 2 0 00-1-1h-4a1 2 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
             </div>
          </div>
        </div>

        <FitGuideFields variants={variants} draft={fitDraft} disabled={saving}
          onChange={(size, field, value) => {
            setFitGuideModified(true);
            setFitDraft(previous => ({ ...previous, [size]: { ...previous[size], [field]: value } }));
          }} />
        <div className="mt-6"><ColorPhotoFields colors={photoColors} photos={colorPhotos} setPhotos={setColorPhotos} disabled={saving} galleryImages={galleryImages} /></div>

        <div className="mt-12 flex gap-4">
           <button
            onClick={handleSave}
            disabled={saving}
            className="flex-1 bg-black dark:bg-white dark:text-black text-white py-4 rounded-2xl font-black text-lg hover:scale-[1.02] active:scale-[0.98] transition-all disabled:opacity-50"
          >
            {saving ? "Updating Product..." : "Save Changes"}
          </button>
        </div>
      </div>
    </main>
  );
}
