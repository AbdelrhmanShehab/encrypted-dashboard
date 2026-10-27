import { ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { storage } from "../firebaseConfig";

export async function uploadColorMockups(entries, variants) {
  const colors = [...new Set(variants.map(v => String(v.color || "").trim()).filter(Boolean))];
  return (await Promise.all(colors.map(async color => {
    const entry = entries.find(item => item.color.trim().toLowerCase() === color.toLowerCase());
    if (!entry || (!entry.file && !entry.image?.trim())) return null;
    let image = entry.image?.trim() || "";
    if (entry.file) {
      const fileRef = ref(storage, `products/mockups/${crypto.randomUUID()}-${entry.file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`);
      await uploadBytes(fileRef, entry.file, { contentType: entry.file.type });
      image = await getDownloadURL(fileRef);
    }
    const parsed = new URL(image);
    if (parsed.protocol !== "https:") throw new Error(`Mockup for ${color} must use an HTTPS image URL.`);
    return { color, image };
  }))).filter(Boolean);
}
