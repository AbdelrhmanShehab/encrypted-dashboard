"use client";
import InfoTip from "../../components/InfoTip";


import { useEffect, useState, useMemo, Suspense } from "react";
import { db } from "../../firebaseConfig";
import { collection, getDocs } from "firebase/firestore";
import { dashboardRequest } from "../../utils/dashboardRequest";
import { useAuth } from "../../context/AuthContext";
import { useRouter, useSearchParams } from "next/navigation";
import RoleGuard from "../../components/RoleGuard";
import format from "date-fns/format";


export default function OffersPage() {
    return (
        <RoleGuard allowedRoles={["admin", "worker"]}>
            <Suspense fallback={<div className="p-20 text-center">Loading...</div>}>
                <OffersContent />
            </Suspense>
        </RoleGuard>
    );
}

function OffersContent() {
    const { user, role } = useAuth();
    const searchParams = useSearchParams();
    const [offers, setOffers] = useState([]);
    const [loading, setLoading] = useState(false);
    const [fetchLoading, setFetchLoading] = useState(true);
    const [fetchError, setFetchError] = useState("");

    // Form State
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [name, setName] = useState("");
    const [type, setType] = useState("all"); // 'product', 'category', 'all'
    const [targetId, setTargetId] = useState("");
    const [discountPercentage, setDiscountPercentage] = useState("");

    // Target Options (Products or Categories)
    const [categories, setCategories] = useState([]);
    const [products, setProducts] = useState([]);

    // Check for query params to pre-fill
    useEffect(() => {
        const pid = searchParams.get("pid");
        const email = searchParams.get("email");

        if (pid && email) {
            // Auto-open modal with pre-filled info
            setName(`Special Offer for ${email}`);
            setType("product");
            setTargetId(pid);
            setIsModalOpen(true);
        }
    }, [searchParams]);

    // Fetch initial data
    useEffect(() => {
        if (user) {
            fetchOffers();
            fetchCategoriesAndProducts();
        }
    }, [user]);

    const fetchOffers = async () => {
        setFetchLoading(true);
        try {
            setOffers(await dashboardRequest(user, "/api/catalogue-offers"));
            setFetchError("");
        } catch (error) {
            setFetchError(error.message);
        } finally {
            setFetchLoading(false);
        }
    };

    const fetchCategoriesAndProducts = async () => {
        try {
            // Fetch Categories
            const catSnap = await getDocs(collection(db, "categories"));
            setCategories(catSnap.docs.map(doc => ({ id: doc.id, name: doc.data().name, slug: doc.data().slug })));

            // Fetch Products
            const prodSnap = await getDocs(collection(db, "products"));
            setProducts(prodSnap.docs.map(doc => ({
                id: doc.id,
                title: doc.data().title,
                category: doc.data().category,
                price: doc.data().price,
                originalPrice: doc.data().originalPrice,
                offerId: doc.data().offerId
            })));
        } catch (err) {
            console.error("Error fetching dependencies: ", err);
        }
    };

    // Open/Close Modal
    const openModal = () => {
        setName("");
        setType("all");
        setTargetId("");
        setDiscountPercentage("");
        setIsModalOpen(true);
    };
    const closeModal = () => setIsModalOpen(false);

    // Apply Offer Logic
    const handleCreateOffer = async (e) => {
        e.preventDefault();
        if (!name || !discountPercentage || !Number.isFinite(Number(discountPercentage)) || Number(discountPercentage) <= 0 || Number(discountPercentage) > 100) {
            alert("Please provide a valid name and discount percentage.");
            return;
        }

        if ((type === "product" || type === "category") && !targetId) {
            alert("Please select a target.");
            return;
        }

        setLoading(true);
        try {
            const personalEmail = searchParams.get("email");
            const personalPid = searchParams.get("pid");
            const leadId = searchParams.get("lid");
            
            const isPersonal = personalEmail && type === "product" && targetId === personalPid;

            if (isPersonal) {
                // PERSONALIZED OFFER: Send Email & Update Lead, but DON'T update product globally
                const targetProduct = products.find(p => p.id === targetId);
                const pPrice = Number(targetProduct?.price || 0);
                const nPrice = Math.round(pPrice * (1 - (Number(discountPercentage) / 100)));

                const token = await user.getIdToken();
                const emailResponse = await fetch('/api/leads/send-offer', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                    body: JSON.stringify({
                        email: personalEmail,
                        productId: targetId,
                        discount: Number(discountPercentage),
                        newPrice: nPrice,
                        originalPrice: pPrice,
                        productName: targetProduct?.title || "Product",
                        leadId: leadId
                    })
                });

                if (!emailResponse.ok) {
                    const failure = await emailResponse.json();
                    throw new Error(failure.error || 'Failed to send offer');
                }
                
            } else {
                await dashboardRequest(user, "/api/catalogue-offers", {
                    method: "POST",
                    body: JSON.stringify({ name, type, targetId, discountPercentage: Number(discountPercentage) }),
                });
            }

            closeModal();
            fetchOffers();
            fetchCategoriesAndProducts(); 
            alert(isPersonal ? "Personal offer sent successfully!" : "Offer created and applied successfully!");

        } catch (err) {
            console.error("Error creating offer: ", err);
            alert("Error creating offer: " + err.message);
        } finally {
            setLoading(false);
        }
    };

    // Remove Offer Logic
    const handleRemoveOffer = async (offerId, offerName) => {
        if (!confirm(`Are you sure you want to remove offer "${offerName}" and revert prices?`)) return;

        setLoading(true);
        try {
            await dashboardRequest(user, "/api/catalogue-offers", {
                method: "DELETE",
                body: JSON.stringify({ id: offerId }),
            });

            fetchOffers();
            fetchCategoriesAndProducts(); // Refresh
            alert("Offer removed successfully!");

        } catch (err) {
            console.error("Error removing offer: ", err);
            alert("Error removing offer: " + err.message);
        } finally {
            setLoading(false);
        }
    };


    return (
        <main className="p-6 bg-gray-50 min-h-screen dark:bg-[#0a0a0a] dark:text-white">
            {/* HEADER */}
            <div className="flex justify-between items-center mb-8">
                <h1 className="text-2xl font-semibold">Offers & Discounts<InfoTip label="Offers & Discounts" /></h1>
                {searchParams.get("email") && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">This sends a discount email. Checkout cannot accept codes yet. Help the customer place the order manually.</p>}
                {role === "admin" && (
                    <button onClick={openModal} className="bg-black text-white px-6 py-2 rounded-lg">
                        Create Offer
                    </button>
                )}
            </div>

            {/* TABLE */}
            <div className="bg-white rounded-xl shadow-sm overflow-x-auto dark:bg-[#0a0a0a] dark:border dark:border-gray-800">
                <table className="w-full min-w-[800px] text-sm text-left">
                    <thead className="bg-gray-100 text-gray-600 uppercase text-xs dark:bg-gray-800 dark:text-gray-400">
                        <tr>
                            <th className="p-4">Name<InfoTip label="Name" /></th>
                            <th className="p-4">Type<InfoTip label="Type" /></th>
                            <th className="p-4">Target<InfoTip label="Target" /></th>
                            <th className="p-4">Discount<InfoTip label="Discount" /></th>
                            <th className="p-4">Created Date<InfoTip label="Created Date" /></th>
                            {role === "admin" && <th className="p-4">Actions<InfoTip label="Actions" /></th>}
                        </tr>
                    </thead>
                    <tbody>
                        {fetchLoading && <tr><td colSpan={role === "admin" ? 6 : 5} className="p-10 text-center">Loading...</td></tr>}
                        {fetchError && <tr><td colSpan={role === "admin" ? 6 : 5} role="alert">{fetchError}</td></tr>}
                        {!fetchError && !fetchLoading && offers.length === 0 && <tr><td colSpan={role === "admin" ? 6 : 5} className="p-10 text-center">No active offers.</td></tr>}
                        {!fetchLoading && offers.map((offer) => (
                            <tr key={offer.id} className="border-t dark:border-gray-700">
                                <td className="p-4 font-medium">{offer.name}</td>
                                <td className="p-4 capitalize">{offer.type}</td>
                                <td className="p-4">{offer.targetName || "All Products"}</td>
                                <td className="p-4 text-green-600 font-semibold">{offer.discountPercentage}%</td>
                                <td className="p-4">
                                    {offer.createdAt ? format(new Date(offer.createdAt), "dd MMM yyyy, HH:mm") : "-"}
                                </td>
                                {role === "admin" && (
                                    <td className="p-4">
                                        <button onClick={() => handleRemoveOffer(offer.id, offer.name)} className="text-red-500 hover:text-red-700 font-medium disabled:opacity-50" disabled={loading}>
                                            End Offer
                                        </button>
                                    </td>
                                )}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {/* CREATE OFFER MODAL */}
            {isModalOpen && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
                    <div className="bg-white dark:bg-[#0a0a0a] p-6 rounded-xl w-full max-w-md shadow-lg border dark:border-gray-700">
                        <h2 className="text-xl font-semibold mb-4">Create New Offer<InfoTip label="Create New Offer" /></h2>

                        <form onSubmit={handleCreateOffer} className="space-y-4">
                            <div>
                                <div className="flex items-center gap-1"><label className="block text-sm font-medium mb-1">Offer Name</label><InfoTip label="Offer Name" /></div>
                                <input required type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Summer Sale" className="w-full border p-2 rounded dark:bg-gray-800 dark:border-gray-600" />
                            </div>

                            <div>
                                <div className="flex items-center gap-1"><label className="block text-sm font-medium mb-1">Discount Type</label><InfoTip label="Discount Type" /></div>
                                <select value={type} onChange={(e) => { setType(e.target.value); setTargetId(""); }} className="w-full border p-2 rounded dark:bg-gray-800 dark:border-gray-600">
                                    <option value="all">All Products</option>
                                    <option value="category">Specific Category</option>
                                    <option value="product">Specific Product</option>
                                </select>
                            </div>

                            {type === "category" && (
                                <div>
                                    <div className="flex items-center gap-1"><label className="block text-sm font-medium mb-1">Select Category</label><InfoTip label="Select Category" /></div>
                                    <select required={type === "category"} value={targetId} onChange={(e) => setTargetId(e.target.value)} className="w-full border p-2 rounded dark:bg-gray-800 dark:border-gray-600">
                                        <option value="">-- Choose Category --</option>
                                        {categories.map((c) => (
                                            <option key={c.id} value={c.slug || c.name}>{c.name}</option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            {type === "product" && (
                                <div>
                                    <div className="flex items-center gap-1"><label className="block text-sm font-medium mb-1">Select Product</label><InfoTip label="Select Product" /></div>
                                    <select required={type === "product"} value={targetId} onChange={(e) => setTargetId(e.target.value)} className="w-full border p-2 rounded dark:bg-gray-800 dark:border-gray-600">
                                        <option value="">-- Choose Product --</option>
                                        {products.map((p) => (
                                            <option key={p.id} value={p.id}>{p.title} (EGP {p.price})</option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            <div>
                                <div className="flex items-center gap-1"><label className="block text-sm font-medium mb-1">Discount Percentage (%)</label><InfoTip label="Discount Percentage (%)" /></div>
                                <input required type="number" min="1" max="99" value={discountPercentage} onChange={(e) => setDiscountPercentage(e.target.value)} placeholder="20" className="w-full border p-2 rounded dark:bg-gray-800 dark:border-gray-600" />
                            </div>

                            <div className="flex gap-4 justify-end mt-6">
                                <button type="button" onClick={closeModal} className="px-4 py-2 border rounded-lg text-gray-600 dark:text-gray-300">
                                    Cancel
                                </button>
                                <button type="submit" disabled={loading} className="px-4 py-2 bg-black text-white rounded-lg disabled:opacity-50">
                                    {loading ? "Applying..." : "Apply Offer"}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

        </main>
    );
}
