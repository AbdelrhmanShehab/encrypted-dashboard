import { initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { fetchReconstructedProductCatalog, deduplicateCatalogByName } from "../src/utils/productRecoveryUtils.js";

async function main() {
  console.log("Testing fetchReconstructedProductCatalog...");
  const rawCatalog = await fetchReconstructedProductCatalog();
  console.log(`Raw Catalog count: ${rawCatalog.length}`);

  const deduplicated = deduplicateCatalogByName(rawCatalog);
  console.log(`Deduplicated count: ${deduplicated.length}`);

  // Sample top 5 items by delivered revenue
  const topRevenue = [...deduplicated].sort((a, b) => b.deliveredRevenue - a.deliveredRevenue);
  console.log("\nTop 5 products by delivered revenue:");
  topRevenue.slice(0, 5).forEach((p, i) => {
    console.log(`${i + 1}. ${p.title} (${p.category}) - ${p.deliveredRevenue} EGP | Units Sold: ${p.deliveredPurchases} | Clicks: ${p.rawClicks} | CartAdds: ${p.rawCartAdds} | IDs: [${p.associatedIds.join(", ")}]`);
  });

  // Calculate summary totals
  const totalDeliveredRev = deduplicated.reduce((s, p) => s + p.deliveredRevenue, 0);
  const totalDeliveredUnits = deduplicated.reduce((s, p) => s + p.deliveredPurchases, 0);
  const totalClicks = deduplicated.reduce((s, p) => s + p.rawClicks, 0);
  const totalCartAdds = deduplicated.reduce((s, p) => s + p.rawCartAdds, 0);

  console.log("\nSummary totals:");
  console.log(`Delivered Revenue: ${totalDeliveredRev} EGP`);
  console.log(`Delivered Units Sold: ${totalDeliveredUnits}`);
  console.log(`Total Clicks: ${totalClicks}`);
  console.log(`Total Cart Adds: ${totalCartAdds}`);

  process.exit(0);
}

main().catch(err => {
  console.error("Test failed:", err);
  process.exit(1);
});
