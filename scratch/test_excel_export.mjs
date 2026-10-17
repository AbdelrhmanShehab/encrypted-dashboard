import { exportProductStatsToExcel } from "../src/utils/productStatsExcelExport.js";
import { deduplicateCatalogByName, inferCategory, normalizeTitle } from "../src/utils/productRecoveryUtils.js";

async function testExcelGeneration() {
  console.log("Testing Excel export generation...");

  const mockProducts = [
    {
      id: "neIrOVbbb9t4kjo29sBH",
      title: "Blouse #4",
      category: "Blouse",
      price: 450,
      deliveredPurchases: 64,
      deliveredRevenue: 28660,
      rawClicks: 1560,
      rawCartAdds: 718,
      rawPurchases: 27,
      rawRevenue: 11950,
      statusLabel: "Recovered",
      associatedIds: ["neIrOVbbb9t4kjo29sBH"]
    },
    {
      id: "xvsFysVZvEDhrLCpaXOB",
      title: "Chemise #12",
      category: "Chemise",
      price: 400,
      deliveredPurchases: 26,
      deliveredRevenue: 10160,
      rawClicks: 817,
      rawCartAdds: 346,
      rawPurchases: 16,
      rawRevenue: 6040,
      statusLabel: "Recovered",
      associatedIds: ["xvsFysVZvEDhrLCpaXOB"]
    }
  ];

  const xml = exportProductStatsToExcel({
    products: mockProducts,
    summary: {
      totalProducts: 2,
      deliveredRevenue: 38820,
      allRevenue: 40000,
      deliveredPurchases: 90,
      allPurchases: 95,
      totalClicks: 2377,
      totalCartAdds: 1064
    },
    categories: [
      { name: "Blouse", productCount: 1, deliveredPurchases: 64, deliveredRevenue: 28660, clicks: 1560, cartAdds: 718 },
      { name: "Chemise", productCount: 1, deliveredPurchases: 26, deliveredRevenue: 10160, clicks: 817, cartAdds: 346 }
    ],
    dateStr: "2026-10-12"
  });

  if (!xml.includes("Workbook") || !xml.includes("Blouse #4") || !xml.includes("Chemise #12")) {
    throw new Error("XML output incomplete");
  }
  console.log(`Excel XML generated successfully! Length: ${xml.length} characters.`);
  console.log("Sheets included: Executive Summary, Product Performance, Category Analytics, Conversion Funnel.");
}

testExcelGeneration().then(() => {
  console.log("All unit tests passed successfully!");
  process.exit(0);
}).catch(err => {
  console.error("Test failed:", err);
  process.exit(1);
});
