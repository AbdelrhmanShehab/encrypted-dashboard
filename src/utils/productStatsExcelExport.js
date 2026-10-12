/**
 * SpreadsheetML (XML) Excel generator for Product Stats & Analytics.
 * Generates an executive, beautifully formatted multi-sheet Excel workbook.
 */

export function exportProductStatsToExcel({
    products = [],
    summary = {},
    categories = [],
    funnel = {},
    dateStr = new Date().toISOString().slice(0, 10),
}) {
    const sanitize = (val) =>
        String(val ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&apos;");

    // Format helper for numbers
    const num = (n) => (typeof n === "number" && !isNaN(n) ? n : 0);

    const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">

 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Alignment ss:Vertical="Center"/>
   <Font ss:FontName="Segoe UI" ss:Size="10" ss:Color="#1E293B"/>
  </Style>
  
  <Style ss:ID="Title">
   <Font ss:FontName="Segoe UI" ss:Size="16" ss:Bold="1" ss:Color="#1E1B4B"/>
  </Style>

  <Style ss:ID="Subtitle">
   <Font ss:FontName="Segoe UI" ss:Size="9" ss:Italic="1" ss:Color="#64748B"/>
  </Style>

  <Style ss:ID="HeaderPrimary">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Font ss:FontName="Segoe UI" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#312E81" ss:Pattern="Solid"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#1E1B4B"/>
   </Borders>
  </Style>

  <Style ss:ID="HeaderSecondary">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Font ss:FontName="Segoe UI" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#4338CA" ss:Pattern="Solid"/>
  </Style>

  <Style ss:ID="HeaderAccent">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Font ss:FontName="Segoe UI" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#059669" ss:Pattern="Solid"/>
  </Style>

  <Style ss:ID="CellBold">
   <Font ss:FontName="Segoe UI" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/>
  </Style>

  <Style ss:ID="CellCenter">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
  </Style>

  <Style ss:ID="CellNumber">
   <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
   <NumberFormat ss:Format="#,##0"/>
  </Style>

  <Style ss:ID="CellNumberBold">
   <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
   <Font ss:FontName="Segoe UI" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/>
   <NumberFormat ss:Format="#,##0"/>
  </Style>

  <Style ss:ID="CellCurrency">
   <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
   <NumberFormat ss:Format="#,##0.00 &quot;EGP&quot;"/>
  </Style>

  <Style ss:ID="CellCurrencyBold">
   <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
   <Font ss:FontName="Segoe UI" ss:Size="10" ss:Bold="1" ss:Color="#047857"/>
   <NumberFormat ss:Format="#,##0.00 &quot;EGP&quot;"/>
  </Style>

  <Style ss:ID="CellPercent">
   <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
   <NumberFormat ss:Format="0.0%"/>
  </Style>

  <Style ss:ID="CellPercentBold">
   <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
   <Font ss:FontName="Segoe UI" ss:Size="10" ss:Bold="1" ss:Color="#1D4ED8"/>
   <NumberFormat ss:Format="0.0%"/>
  </Style>

  <Style ss:ID="KpiLabel">
   <Font ss:FontName="Segoe UI" ss:Size="10" ss:Bold="1" ss:Color="#475569"/>
   <Interior ss:Color="#F8FAFC" ss:Pattern="Solid"/>
  </Style>

  <Style ss:ID="KpiValue">
   <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
   <Font ss:FontName="Segoe UI" ss:Size="11" ss:Bold="1" ss:Color="#0F172A"/>
   <Interior ss:Color="#F8FAFC" ss:Pattern="Solid"/>
  </Style>
 </Styles>

 <!-- ========================================================================= -->
 <!-- SHEET 1: EXECUTIVE SUMMARY                                               -->
 <!-- ========================================================================= -->
 <Worksheet ss:Name="Executive Summary">
  <Table>
   <Column ss:Width="260"/>
   <Column ss:Width="180"/>
   <Column ss:Width="220"/>
   
   <Row ss:Height="28">
    <Cell ss:StyleID="Title"><Data ss:Type="String">PRODUCT STATS &amp; ANALYTICS OVERVIEW</Data></Cell>
   </Row>
   <Row ss:Height="18">
    <Cell ss:StyleID="Subtitle"><Data ss:Type="String">Generated on: ${dateStr} | Hedoomyy E-Commerce Store</Data></Cell>
   </Row>
   <Row ss:Height="12"/>

   <Row ss:Height="22" ss:StyleID="HeaderPrimary">
    <Cell><Data ss:Type="String">Key Performance Indicator (KPI)</Data></Cell>
    <Cell><Data ss:Type="String">Value</Data></Cell>
    <Cell><Data ss:Type="String">Notes &amp; Source</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="KpiLabel"><Data ss:Type="String">Total Products Tracked</Data></Cell>
    <Cell ss:StyleID="CellNumberBold"><Data ss:Type="Number">${num(summary.totalProducts)}</Data></Cell>
    <Cell><Data ss:Type="String">Total recovered &amp; archived catalog</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="KpiLabel"><Data ss:Type="String">Verified Delivered Revenue</Data></Cell>
    <Cell ss:StyleID="CellCurrencyBold"><Data ss:Type="Number">${num(summary.deliveredRevenue)}</Data></Cell>
    <Cell><Data ss:Type="String">Authoritative delivered orders only</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="KpiLabel"><Data ss:Type="String">Gross Revenue (All Orders)</Data></Cell>
    <Cell ss:StyleID="CellCurrency"><Data ss:Type="Number">${num(summary.allRevenue)}</Data></Cell>
    <Cell><Data ss:Type="String">Includes pending &amp; cancelled</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="KpiLabel"><Data ss:Type="String">Verified Delivered Units Sold</Data></Cell>
    <Cell ss:StyleID="CellNumberBold"><Data ss:Type="Number">${num(summary.deliveredPurchases)}</Data></Cell>
    <Cell><Data ss:Type="String">Items delivered to customers</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="KpiLabel"><Data ss:Type="String">Total Storefront Clicks</Data></Cell>
    <Cell ss:StyleID="CellNumber"><Data ss:Type="Number">${num(summary.totalClicks)}</Data></Cell>
    <Cell><Data ss:Type="String">Catalog item clicks</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="KpiLabel"><Data ss:Type="String">Total Cart Additions</Data></Cell>
    <Cell ss:StyleID="CellNumber"><Data ss:Type="Number">${num(summary.totalCartAdds)}</Data></Cell>
    <Cell><Data ss:Type="String">Items added to bag</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="KpiLabel"><Data ss:Type="String">Click → Cart Rate</Data></Cell>
    <Cell ss:StyleID="CellPercentBold"><Data ss:Type="Number">${summary.totalClicks > 0 ? (summary.totalCartAdds / summary.totalClicks) : 0}</Data></Cell>
    <Cell><Data ss:Type="String">Engagement to cart conversion</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="KpiLabel"><Data ss:Type="String">Cart → Purchase Rate</Data></Cell>
    <Cell ss:StyleID="CellPercentBold"><Data ss:Type="Number">${summary.totalCartAdds > 0 ? (summary.deliveredPurchases / summary.totalCartAdds) : 0}</Data></Cell>
    <Cell><Data ss:Type="String">Cart closing / conversion rate</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="KpiLabel"><Data ss:Type="String">Overall Conversion (Click → Buy)</Data></Cell>
    <Cell ss:StyleID="CellPercentBold"><Data ss:Type="Number">${summary.totalClicks > 0 ? (summary.deliveredPurchases / summary.totalClicks) : 0}</Data></Cell>
    <Cell><Data ss:Type="String">End-to-end purchasing efficiency</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="KpiLabel"><Data ss:Type="String">Average Revenue Per Click (RPC)</Data></Cell>
    <Cell ss:StyleID="CellCurrency"><Data ss:Type="Number">${summary.totalClicks > 0 ? (summary.deliveredRevenue / summary.totalClicks) : 0}</Data></Cell>
    <Cell><Data ss:Type="String">Delivered Revenue / Total Clicks</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="KpiLabel"><Data ss:Type="String">Average Order Item Value</Data></Cell>
    <Cell ss:StyleID="CellCurrency"><Data ss:Type="Number">${summary.deliveredPurchases > 0 ? (summary.deliveredRevenue / summary.deliveredPurchases) : 0}</Data></Cell>
    <Cell><Data ss:Type="String">Average selling price per unit sold</Data></Cell>
   </Row>
  </Table>
 </Worksheet>

 <!-- ========================================================================= -->
 <!-- SHEET 2: PRODUCT PERFORMANCE TABLE                                        -->
 <!-- ========================================================================= -->
 <Worksheet ss:Name="Product Performance">
  <Table>
   <Column ss:Width="40"/>
   <Column ss:Width="200"/>
   <Column ss:Width="110"/>
   <Column ss:Width="160"/>
   <Column ss:Width="80"/>
   <Column ss:Width="90"/>
   <Column ss:Width="90"/>
   <Column ss:Width="120"/>
   <Column ss:Width="80"/>
   <Column ss:Width="80"/>
   <Column ss:Width="90"/>
   <Column ss:Width="90"/>
   <Column ss:Width="90"/>
   <Column ss:Width="80"/>
   <Column ss:Width="100"/>

   <Row ss:Height="26" ss:StyleID="HeaderPrimary">
    <Cell><Data ss:Type="String">#</Data></Cell>
    <Cell><Data ss:Type="String">Product Name</Data></Cell>
    <Cell><Data ss:Type="String">Category</Data></Cell>
    <Cell><Data ss:Type="String">Document ID(s)</Data></Cell>
    <Cell><Data ss:Type="String">Status</Data></Cell>
    <Cell><Data ss:Type="String">Price (EGP)</Data></Cell>
    <Cell><Data ss:Type="String">Units Sold</Data></Cell>
    <Cell><Data ss:Type="String">Revenue (EGP)</Data></Cell>
    <Cell><Data ss:Type="String">Clicks</Data></Cell>
    <Cell><Data ss:Type="String">Cart Adds</Data></Cell>
    <Cell><Data ss:Type="String">Click→Cart</Data></Cell>
    <Cell><Data ss:Type="String">Cart→Buy</Data></Cell>
    <Cell><Data ss:Type="String">Conv Rate</Data></Cell>
    <Cell><Data ss:Type="String">Raw Sales</Data></Cell>
    <Cell><Data ss:Type="String">Raw Rev (EGP)</Data></Cell>
   </Row>

   ${products
            .map((p, idx) => {
                const clickToCart = p.rawClicks > 0 ? p.rawCartAdds / p.rawClicks : 0;
                const cartToBuy = p.rawCartAdds > 0 ? p.deliveredPurchases / p.rawCartAdds : 0;
                const overallConv = p.rawClicks > 0 ? p.deliveredPurchases / p.rawClicks : 0;
                const docIds = (p.associatedIds || [p.id]).join(", ");

                return `
   <Row ss:Height="20">
    <Cell ss:StyleID="CellCenter"><Data ss:Type="Number">${idx + 1}</Data></Cell>
    <Cell ss:StyleID="CellBold"><Data ss:Type="String">${sanitize(p.title)}</Data></Cell>
    <Cell><Data ss:Type="String">${sanitize(p.category)}</Data></Cell>
    <Cell><Data ss:Type="String">${sanitize(docIds)}</Data></Cell>
    <Cell ss:StyleID="CellCenter"><Data ss:Type="String">${sanitize(p.statusLabel || "Archived")}</Data></Cell>
    <Cell ss:StyleID="CellCurrency"><Data ss:Type="Number">${num(p.price)}</Data></Cell>
    <Cell ss:StyleID="CellNumberBold"><Data ss:Type="Number">${num(p.deliveredPurchases)}</Data></Cell>
    <Cell ss:StyleID="CellCurrencyBold"><Data ss:Type="Number">${num(p.deliveredRevenue)}</Data></Cell>
    <Cell ss:StyleID="CellNumber"><Data ss:Type="Number">${num(p.rawClicks)}</Data></Cell>
    <Cell ss:StyleID="CellNumber"><Data ss:Type="Number">${num(p.rawCartAdds)}</Data></Cell>
    <Cell ss:StyleID="CellPercent"><Data ss:Type="Number">${clickToCart}</Data></Cell>
    <Cell ss:StyleID="CellPercent"><Data ss:Type="Number">${cartToBuy}</Data></Cell>
    <Cell ss:StyleID="CellPercentBold"><Data ss:Type="Number">${overallConv}</Data></Cell>
    <Cell ss:StyleID="CellNumber"><Data ss:Type="Number">${num(p.rawPurchases)}</Data></Cell>
    <Cell ss:StyleID="CellCurrency"><Data ss:Type="Number">${num(p.rawRevenue)}</Data></Cell>
   </Row>`;
            })
            .join("")}
  </Table>
 </Worksheet>

 <!-- ========================================================================= -->
 <!-- SHEET 3: CATEGORY ANALYTICS                                               -->
 <!-- ========================================================================= -->
 <Worksheet ss:Name="Category Analytics">
  <Table>
   <Column ss:Width="160"/>
   <Column ss:Width="90"/>
   <Column ss:Width="90"/>
   <Column ss:Width="130"/>
   <Column ss:Width="100"/>
   <Column ss:Width="90"/>
   <Column ss:Width="90"/>
   <Column ss:Width="100"/>

   <Row ss:Height="26" ss:StyleID="HeaderSecondary">
    <Cell><Data ss:Type="String">Category</Data></Cell>
    <Cell><Data ss:Type="String">Products</Data></Cell>
    <Cell><Data ss:Type="String">Units Sold</Data></Cell>
    <Cell><Data ss:Type="String">Delivered Rev (EGP)</Data></Cell>
    <Cell><Data ss:Type="String">Revenue Share</Data></Cell>
    <Cell><Data ss:Type="String">Clicks</Data></Cell>
    <Cell><Data ss:Type="String">Cart Adds</Data></Cell>
    <Cell><Data ss:Type="String">Conversion</Data></Cell>
   </Row>

   ${categories
            .map((cat) => {
                const revShare = summary.deliveredRevenue > 0 ? cat.deliveredRevenue / summary.deliveredRevenue : 0;
                const conv = cat.clicks > 0 ? cat.deliveredPurchases / cat.clicks : 0;
                return `
   <Row ss:Height="20">
    <Cell ss:StyleID="CellBold"><Data ss:Type="String">${sanitize(cat.name)}</Data></Cell>
    <Cell ss:StyleID="CellNumber"><Data ss:Type="Number">${num(cat.productCount)}</Data></Cell>
    <Cell ss:StyleID="CellNumberBold"><Data ss:Type="Number">${num(cat.deliveredPurchases)}</Data></Cell>
    <Cell ss:StyleID="CellCurrencyBold"><Data ss:Type="Number">${num(cat.deliveredRevenue)}</Data></Cell>
    <Cell ss:StyleID="CellPercent"><Data ss:Type="Number">${revShare}</Data></Cell>
    <Cell ss:StyleID="CellNumber"><Data ss:Type="Number">${num(cat.clicks)}</Data></Cell>
    <Cell ss:StyleID="CellNumber"><Data ss:Type="Number">${num(cat.cartAdds)}</Data></Cell>
    <Cell ss:StyleID="CellPercentBold"><Data ss:Type="Number">${conv}</Data></Cell>
   </Row>`;
            })
            .join("")}
  </Table>
 </Worksheet>

 <!-- ========================================================================= -->
 <!-- SHEET 4: CONVERSION FUNNEL                                                -->
 <!-- ========================================================================= -->
 <Worksheet ss:Name="Conversion Funnel">
  <Table>
   <Column ss:Width="200"/>
   <Column ss:Width="120"/>
   <Column ss:Width="120"/>
   <Column ss:Width="140"/>
   
   <Row ss:Height="26" ss:StyleID="HeaderAccent">
    <Cell><Data ss:Type="String">Funnel Stage</Data></Cell>
    <Cell><Data ss:Type="String">Volume (Count)</Data></Cell>
    <Cell><Data ss:Type="String">Conversion Rate</Data></Cell>
    <Cell><Data ss:Type="String">Drop-off Rate</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="CellBold"><Data ss:Type="String">1. Storefront Clicks</Data></Cell>
    <Cell ss:StyleID="CellNumberBold"><Data ss:Type="Number">${num(summary.totalClicks)}</Data></Cell>
    <Cell ss:StyleID="CellPercent"><Data ss:Type="Number">1.0</Data></Cell>
    <Cell ss:StyleID="CellPercent"><Data ss:Type="Number">0.0</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="CellBold"><Data ss:Type="String">2. Added to Cart</Data></Cell>
    <Cell ss:StyleID="CellNumberBold"><Data ss:Type="Number">${num(summary.totalCartAdds)}</Data></Cell>
    <Cell ss:StyleID="CellPercentBold"><Data ss:Type="Number">${summary.totalClicks > 0 ? summary.totalCartAdds / summary.totalClicks : 0}</Data></Cell>
    <Cell ss:StyleID="CellPercent"><Data ss:Type="Number">${summary.totalClicks > 0 ? (summary.totalClicks - summary.totalCartAdds) / summary.totalClicks : 0}</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="CellBold"><Data ss:Type="String">3. Orders Placed (Total Units)</Data></Cell>
    <Cell ss:StyleID="CellNumberBold"><Data ss:Type="Number">${num(summary.allPurchases)}</Data></Cell>
    <Cell ss:StyleID="CellPercentBold"><Data ss:Type="Number">${summary.totalCartAdds > 0 ? summary.allPurchases / summary.totalCartAdds : 0}</Data></Cell>
    <Cell ss:StyleID="CellPercent"><Data ss:Type="Number">${summary.totalCartAdds > 0 ? Math.max(0, (summary.totalCartAdds - summary.allPurchases) / summary.totalCartAdds) : 0}</Data></Cell>
   </Row>

   <Row ss:Height="20">
    <Cell ss:StyleID="CellBold"><Data ss:Type="String">4. Delivered &amp; Verified Purchases</Data></Cell>
    <Cell ss:StyleID="CellNumberBold"><Data ss:Type="Number">${num(summary.deliveredPurchases)}</Data></Cell>
    <Cell ss:StyleID="CellPercentBold"><Data ss:Type="Number">${summary.allPurchases > 0 ? summary.deliveredPurchases / summary.allPurchases : 0}</Data></Cell>
    <Cell ss:StyleID="CellPercent"><Data ss:Type="Number">${summary.allPurchases > 0 ? (summary.allPurchases - summary.deliveredPurchases) / summary.allPurchases : 0}</Data></Cell>
   </Row>
  </Table>
 </Worksheet>

</Workbook>`;

    // Download blob in browser
    if (typeof window !== "undefined") {
        const blob = new Blob([xml], { type: "application/vnd.ms-excel;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `Hedoomyy_Product_Stats_Analytics_${dateStr}.xls`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    return xml;
}
