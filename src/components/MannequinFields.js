"use client";

import { useEffect, useState } from "react";

function MockupPreview({ entry, color }) {
  const [source, setSource] = useState(entry.image || "");
  useEffect(() => {
    if (!entry.file) { setSource(entry.image || ""); return; }
    const url = URL.createObjectURL(entry.file);
    setSource(url);
    return () => URL.revokeObjectURL(url);
  }, [entry.file, entry.image]);
  return source ? <img src={source} alt={`${color} mannequin mockup`} className="h-36 w-28 object-contain rounded-xl border border-gray-200 bg-gray-100" /> : <div className="h-36 w-28 flex items-center justify-center rounded-xl border border-dashed border-gray-300 text-xs text-gray-400 text-center p-3">No mockup</div>;
}

export default function MannequinFields({ variants, slot, setSlot, mockups, setMockups, disabled }) {
  const colors = [...new Set(variants.map(v => String(v.color || "").trim()).filter(Boolean))];
  const change = (color, patch) => setMockups(previous => {
    const entry = previous.find(item => item.color.trim().toLowerCase() === color.toLowerCase());
    return [...previous.filter(item => item !== entry), { color, image: "", ...entry, ...patch }];
  });
  return <fieldset disabled={disabled} className="my-8 rounded-2xl border border-purple-200 bg-purple-50/40 p-5 space-y-5">
    <legend className="px-2 font-bold">Storefront mannequin / المانيكان</legend>
    <p className="text-sm text-gray-500">Upload a front-facing transparent PNG or WebP for each color. These are used only in the outfit builder. Catalog photos stay separate. Colors without a mockup are hidden in the builder.</p>
    <label className="block text-sm font-semibold">Mannequin position
      <select value={slot} onChange={e => setSlot(e.target.value)} className="mt-2 block w-full rounded-xl border border-gray-300 bg-white text-gray-900 p-3">
        <option value="">Not shown in outfit builder</option><option value="top">Top / shirt / jacket</option><option value="bottom">Bottom / trousers / skirt</option>
      </select>
    </label>
    {!colors.length && <p className="text-sm text-gray-500">Add product colors or variants to see their mockup fields.</p>}
    {colors.map(color => {
      const entry = mockups.find(item => item.color.trim().toLowerCase() === color.toLowerCase()) || { color, image: "" };
      return <div key={color} className="flex flex-wrap gap-4 rounded-xl bg-white dark:bg-gray-900 p-4 border border-gray-200">
        <MockupPreview entry={entry} color={color}/>
        <div className="flex-1 min-w-48 space-y-3"><h3 className="font-bold">{color}</h3>
          <label className="block text-xs">Mockup photo<input type="file" accept="image/png,image/webp" className="block w-full mt-2 text-sm" onChange={e => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (!["image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) { alert("Choose a PNG or WebP up to 8 MB."); e.target.value = ""; return; }
            change(color, { file });
          }}/></label>
          <label className="block text-xs">Or image URL<input type="url" value={entry.image || ""} disabled={Boolean(entry.file)} placeholder="https://…" onChange={e => change(color, { image: e.target.value })} className="mt-1 block w-full rounded-lg border border-gray-300 bg-white text-gray-900 p-2"/></label>
          {(entry.image || entry.file) && <button type="button" onClick={() => change(color, { image: "", file: null })} className="text-xs text-red-600 underline">Remove mockup</button>}
        </div>
      </div>;
    })}
  </fieldset>;
}
