import { uploadCatalogImage } from "./uploadCatalogImage";

export async function uploadColorMockups(user, entries, variants) {
  const colors = [...new Set(variants.map(v => String(v.color || "").trim()).filter(Boolean))];
  return (await Promise.all(colors.map(async color => {
    const entry = entries.find(item => item.color.trim().toLowerCase() === color.toLowerCase());
    if (!entry || (!entry.file && !entry.image?.trim())) return null;
    let image = entry.image?.trim() || "";
    if (entry.file) image = await uploadCatalogImage(user, entry.file, "mockup");
    const parsed = new URL(image);
    if (parsed.protocol !== "https:") throw new Error(`Mockup for ${color} must use an HTTPS image URL.`);
    return { color, image };
  }))).filter(Boolean);
}
