"use client";
import FitGuideFields from "../../components/FitGuideFields";
import { fitGuideFromDraft } from "../../utils/fitGuide";
import ColorPhotoFields from "../../components/ColorPhotoFields";
import { productColors } from "../../utils/colorImages";
import { uploadColorPhotos } from "../../utils/uploadColorPhotos";
import { CATALOG_IMAGE_ACCEPT } from "../../utils/catalogImageLimits";
import { uploadCatalogImage } from "../../utils/uploadCatalogImage";
import InfoTip from "../../components/InfoTip";


import { useEffect, useState, useMemo } from "react";
import { db } from "../../firebaseConfig";
import { collection, getDocs } from "firebase/firestore";
import { useRouter } from "next/navigation";
import { useAuth } from "../../context/AuthContext";
import VariantInput from "../../components/VariantInput";
import VariantTable from "../../components/VariantTable";
import RoleGuard from "../../components/RoleGuard";

export default function CreateProductPage() {
  return (
    <RoleGuard allowedRoles={["admin", "worker"]}>
      <CreateProductContent />
    </RoleGuard>
  );
}

function CreateProductContent() {
  const router = useRouter();
  const { user } = useAuth();

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [categories, setCategories] = useState([]);

  const [form, setForm] = useState({
    title: "",
    description: "",
    category: "",
    price: "",
    cost: "",
    status: "active",
    isBestSeller: false,
    customizable: false,
  });

  const [colors, setColors] = useState([]);
  const [sizes, setSizes] = useState([]);

  const [colorInput, setColorInput] = useState("");
  const [sizeInput, setSizeInput] = useState("");

  const [variants, setVariants] = useState([]);

  const [fitDraft, setFitDraft] = useState({});
  const [colorPhotos, setColorPhotos] = useState({});
  const photoColors = productColors(colors.map(color => ({ color })));
  const [newImages, setNewImages] = useState([]);
  const [imagePreviews, setImagePreviews] = useState([]);

  /* ---------------- FETCH CATEGORIES ---------------- */
  useEffect(() => {
    const fetchCategories = async () => {
      const snap = await getDocs(collection(db, "categories"));
      setCategories(
        snap.docs.map(doc => ({
          id: doc.id,
          ...doc.data(),
        }))
      );
    };
    fetchCategories();
  }, []);

  /* ---------------- GENERATE VARIANTS ---------------- */
  useEffect(() => {
    setVariants(prevVariants => {
      const generated = [];

      colors.forEach(color => {
        sizes.forEach(size => {
          const id = `${color}-${size}`
            .toLowerCase()
            .replace(/\s/g, "");

          const existing = prevVariants.find(v => v.id === id);

          generated.push({
            id,
            color,
            size,
            stock: existing ? existing.stock : 0,
          });
        });
      });

      return generated;
    });
  }, [colors, sizes]);


  /* ---------------- IMAGE SELECT ---------------- */
  const handleImageSelect = (e) => {
    const files = Array.from(e.target.files || []);

    if (files.length + newImages.length > 7) {
      setError("Maximum 7 images allowed");
      return;
    }

    setNewImages(prev => [...prev, ...files]);

    const previews = files.map(file =>
      URL.createObjectURL(file)
    );

    setImagePreviews(prev => [...prev, ...previews]);
  };

  /* ---------------- IMAGE UPLOAD ---------------- */
  const uploadImages = async () => {
    const uploaded = [];

    for (const file of newImages) {
      uploaded.push(await uploadCatalogImage(user, file, "product"));
    }

    return uploaded;
  };

  /* ---------------- VALIDATION ---------------- */
  const validate = () => {
    if (!form.title.trim()) return "Title required";
    if (!form.description.trim()) return "Description required";
    if (!form.category) return "Category required";
    if (!form.price || Number(form.price) <= 0) return "Valid price required";
    if (form.cost && Number(form.cost) < 0) return "Cost cannot be negative";
    if (!colors.length) return "Add at least one color";
    if (form.customizable && colors.some(color => !["Neon green", "Neon pink"].includes(color))) return "Use Neon green or Neon pink for the encrypted hoodie.";
    if (!sizes.length) return "Add at least one size";
    if (!variants.length) return "Variants not generated";
    if (variants.some(v => v.stock < 0)) return "Invalid stock value";
    if (!newImages.length) return "Add at least one photo to the product gallery";

    return null;
  };

  /* ---------------- SAVE PRODUCT ---------------- */
  const handleSave = async () => {
    setError("");

    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    try {
      const fitGuide = fitGuideFromDraft(fitDraft, variants);
      setSaving(true);

      const uploadedImages = await uploadImages();
      const colorImages = await uploadColorPhotos(user, photoColors, colorPhotos, newImages, uploadedImages);

      const payload = {
        title: form.title,
        description: form.description,
        category: form.category,
        price: Number(form.price),
        cost: form.cost ? Number(form.cost) : 0,
        status: form.status,
        isBestSeller: form.isBestSeller,
        customizable: form.customizable,
        images: uploadedImages,
        colorImages,
        ...(fitGuide.length ? { fitGuide } : {}),
        variants,
      };

      const token = user ? await user.getIdToken() : '';
      const res = await fetch('/api/products', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to create product via API');
      }

      router.push("/products");

    } catch (err) {
      console.error(err);
      setError(err.message || "Failed to create product");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto p-4 md:p-8 rounded-2xl shadow-lg bg-white text-gray-900 dark:bg-[#101411] dark:text-[#f1f5f1] dark:border dark:border-[#29332c]">
      <h1 className="text-3xl font-bold mb-6">Create Product<InfoTip label="Create Product" /></h1>

      {error && (
        <div className="bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300 p-3 rounded mb-4">
          {error}
        </div>
      )}

      {/* TITLE */}
      <div className="flex items-center gap-1"><label htmlFor="new-product-Title" className="text-sm">Title</label><InfoTip label="Title" /></div>
      <input
        id="new-product-Title"
        placeholder="Title"
        className="w-full border p-3 rounded mb-4 dark:border-[#29332c] dark:bg-[#111713] dark:text-[#f1f5f1]"
        value={form.title}
        onChange={e => setForm({ ...form, title: e.target.value })}
      />

      {/* DESCRIPTION */}
      <div className="flex items-center gap-1"><label htmlFor="new-product-Description" className="text-sm">Description</label><InfoTip label="Description" /></div>
      <textarea
        id="new-product-Description"
        placeholder="Description"
        className="w-full border p-3 rounded mb-4 dark:border-[#29332c] dark:bg-[#111713] dark:text-[#f1f5f1]"
        value={form.description}
        onChange={e => setForm({ ...form, description: e.target.value })}
      />

      <div className="flex items-center gap-1"><span className="text-sm">Category</span><InfoTip label="Category" /></div>
      {/* CATEGORY */}
      <select
        className="w-full border p-3 rounded mb-4 dark:border-[#29332c] dark:bg-[#111713] dark:text-[#f1f5f1]"
        value={form.category}
        onChange={e => setForm({ ...form, category: e.target.value })}
      >
        <option value="">Select Category</option>
        {categories.map(cat => (
          <option key={cat.id} value={cat.slug || cat.name}>
            {cat.name}
          </option>
        ))}
      </select>

      {/* PRICING */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
        <div>
          <div className="flex items-center gap-1"><label className="block text-xs font-bold uppercase tracking-wider text-gray-500 mb-1.5">Sale Price (EGP) *</label><InfoTip label="Sale Price (EGP) *" /></div>
          <input
            type="number"
            placeholder="Sale Price"
            className="w-full border p-3 rounded dark:border-[#29332c] dark:bg-[#111713] dark:text-[#f1f5f1]"
            value={form.price}
            onChange={e => setForm({ ...form, price: e.target.value })}
          />
        </div>
        <div>
          <div className="flex items-center gap-1"><label className="block text-xs font-bold uppercase tracking-wider text-gray-500 mb-1.5">Product Cost / Wholesale (EGP)</label><InfoTip label="Product Cost / Wholesale (EGP)" /></div>
          <input
            type="number"
            placeholder="Purchase Cost"
            className="w-full border p-3 rounded dark:border-[#29332c] dark:bg-[#111713] dark:text-[#f1f5f1]"
            value={form.cost}
            onChange={e => setForm({ ...form, cost: e.target.value })}
          />
        </div>
        {Number(form.price) > 0 && Number(form.cost) > 0 && Number(form.price) < Number(form.cost) && (
          <div className="col-span-1 md:col-span-2 text-amber-600 bg-amber-50 p-3 rounded text-sm font-semibold flex items-center gap-2">
            ⚠️ Warning: The selling price is lower than the product cost.
          </div>
        )}
      </div>
      {/* STATUS */}
      <div className="mb-4">
        <div className="flex items-center gap-1"><label className="block text-sm mb-2 font-medium">
          Status
        </label><InfoTip label="Status" /></div>

        <select
          value={form.status}
          onChange={(e) =>
            setForm({ ...form, status: e.target.value })
          }
          className="w-full border p-3 rounded dark:border-[#29332c] dark:bg-[#111713] dark:text-[#f1f5f1]"
        >
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      {/* BEST SELLER */}
      <button
        type="button"
        onClick={() =>
          setForm(prev => ({
            ...prev,
            isBestSeller: !prev.isBestSeller,
          }))
        }
        className={`px-4 py-4 mb-4 rounded-full text-sm ${form.isBestSeller
          ? "bg-[#00c92f] text-black"
          : "bg-gray-200 text-gray-600 dark:bg-[#202822] dark:text-[#d5ddd7]"
          }`}
      >
        {form.isBestSeller ? "Best Seller ✓" : "Mark as Best Seller"}
      </button>


      <label className="mb-4 flex items-start gap-3 rounded-lg border p-3 dark:border-[#29332c] dark:bg-[#101411]">
        <input
          type="checkbox"
          checked={form.customizable}
          onChange={event => {
            const checked = event.target.checked;
            setForm(previous => ({ ...previous, customizable: checked }));
            if (checked) setColors(["Neon green", "Neon pink"]);
          }}
          className="mt-1"
        />
        <span className="text-gray-900 dark:text-[#f1f5f1]">
          <span className="block text-sm font-semibold">Custom encrypted hoodie</span>
          <span className="text-xs text-gray-500">Enable sleeve messages and list this product on the storefront customization page. Customers pay a 20% deposit and wait 2 to 7 working days.</span>
        </span>
      </label>

      {/* COLORS */}
      <VariantInput
        label="Colors"
        value={colorInput}
        setValue={setColorInput}
        items={colors}
        setItems={setColors}
      />

      {/* SIZES */}
      <VariantInput
        label="Sizes"
        value={sizeInput}
        setValue={setSizeInput}
        items={sizes}
        setItems={setSizes}
      />

      {/* VARIANT STOCK TABLE */}
      <VariantTable variants={variants} setVariants={setVariants} />
      <FitGuideFields variants={variants} draft={fitDraft} disabled={saving}
        onChange={(size, field, value) => setFitDraft(previous => ({ ...previous, [size]: { ...previous[size], [field]: value } }))} />

      {/* IMAGE UPLOAD */}
      <div className="mt-6">
        <input type="file" multiple accept={CATALOG_IMAGE_ACCEPT} onChange={handleImageSelect} />
        <div className="flex gap-3 mt-3 flex-wrap">
          {imagePreviews.map((img, i) => (
            <img key={i} src={img} className="w-20 h-20 object-cover rounded" />
          ))}
        </div>
      </div>

      <div className="mt-6">
        <ColorPhotoFields colors={photoColors} photos={colorPhotos} setPhotos={setColorPhotos} disabled={saving}
          galleryImages={newImages.map((image, index) => ({ id: `new-${index}`, label: `Product photo ${index + 1}`, value: image }))} />
      </div>

      <button
        onClick={handleSave}
        disabled={saving}
        className="w-full mt-6 bg-black text-white py-3 rounded-xl hover:bg-[#00f23a] hover:text-black transition-colors dark:bg-[#00f23a] dark:text-black dark:hover:bg-[#76ff86]"
      >
        {saving ? "Saving..." : "Create Product"}
      </button>
    </div>
  );
}
