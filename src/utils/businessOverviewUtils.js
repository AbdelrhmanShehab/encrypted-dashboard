import { orderFinancials } from "./orderFinancials.js";
import { overviewItem, overviewSales, roundMoney } from "./overviewFinance.js";
import { customerKeyForOrder } from "./customerIdentity.js";
import { overviewTimestamp, formatOverviewDate } from "./overviewDates.js";
/**
 * businessOverviewUtils.js
 * Centralized business logic calculations for the Business Overview dashboard.
 * All formulas are isolated here so adjustments can be made without touching UI components.
 */

/* ─── 1. ITEM METRICS CALCULATION ───────────────────────────────── */
export function calculateItemMetrics(products = [], orders = []) {
  // Map of order items aggregated per productId
  const productOrderStats = Object.create(null);
  const catalogue = new Map(products.map(product => [product.id, product]));
  const historical = new Map();

  orders.forEach((order) => {
    const isCancelled = order.status === 'cancelled' || order.status === 'payment_rejected';
    const isDispatched = order.status === 'shipped' || order.status === 'delivered';
    const items = order.items || [];

    items.forEach((item) => {
      const pId = item.productId || item.title || 'unknown';
      if (!catalogue.has(pId) && !historical.has(pId) && !isCancelled) historical.set(pId, { id: pId, title: item.title || 'Removed product', price: item.price, cost: item.cost, sku: item.sku, isHistorical: true });
      if (!productOrderStats[pId]) {
        productOrderStats[pId] = {
          orderedQty: 0,
          dispatchedQty: 0,
          refundedQty: 0,
          salesRevenue: 0,
          profit: 0,
          profitBreakdown: new Map(),
          missingCostQty: 0,
          refundValue: 0,
          ordersCount: 0,
          orderList: [],
        };
      }

      const line = overviewItem(item, catalogue.get(pId));
      const { qty, returned: returnedQty, price } = line;

      if (!isCancelled) {
        productOrderStats[pId].orderedQty += qty;
        productOrderStats[pId].refundedQty += returnedQty;
        const netQty = Math.max(0, qty - returnedQty);
        productOrderStats[pId].salesRevenue += netQty * price;
        if (line.costKnown) {
          productOrderStats[pId].profit += netQty * line.unitProfit;
          const group = [price, line.cost].join(':');
          const breakdown = productOrderStats[pId].profitBreakdown;
          const previous = breakdown.get(group) || { qty: 0, price, cost: line.cost, unitProfit: line.unitProfit };
          previous.qty += netQty;
          breakdown.set(group, previous);
        } else productOrderStats[pId].missingCostQty += netQty;
        productOrderStats[pId].refundValue += returnedQty * price;
        productOrderStats[pId].ordersCount += 1;
        productOrderStats[pId].orderList.push({
          orderId: order.id,
          orderNumber: order.orderNumber || order.id?.slice(0, 6)?.toUpperCase(),
          date: order.createdAt,
          status: order.status,
          qty,
          returnedQty,
          price,
          total: qty * price,
          clientName: `${order.delivery?.firstName || ''} ${order.delivery?.lastName || ''}`.trim() || order.customer?.name || 'Guest',
        });
      }

      if (isDispatched && !isCancelled) {
        productOrderStats[pId].dispatchedQty += Math.max(0, qty - returnedQty);
      }
    });
  });

  // Calculate row per product
  return [...products, ...historical.values()].map((product) => {
    const stats = productOrderStats[product.id] || {
      orderedQty: 0,
      dispatchedQty: 0,
      refundedQty: 0,
      salesRevenue: 0,
      refundValue: 0,
      ordersCount: 0,
      orderList: [],
    };

    const cost = Number(product.cost) || 0;
    const price = Number(product.price) || 0;

    // Available stock from variants
    const currentStock = (product.variants || []).reduce(
      (sum, v) => sum + (Number(v.stock) || 0),
      0
    );

    // Dynamic calculations as per specifications:
    // Net Sold = orderedQty - refundedQty
    const totalSold = Math.max(0, stats.orderedQty - stats.refundedQty);
    
    // Total Received/Tracked stock = current remaining stock + total dispatched
    const received = currentStock + stats.dispatchedQty;
    const dispatched = stats.dispatchedQty;

    // Profit formula: unit profit = price - cost
    // Profit = Total Sold * (Price - Cost)
    const unitProfit = price - cost;
    const profit = roundMoney(stats.profit || 0);
    const total = roundMoney(stats.salesRevenue);

    return {
      id: product.id,
      itemCode: product.itemCode || product.sku || product.id.slice(0, 8).toUpperCase(),
      itemName: product.title || 'Untitled Product',
      date: product.createdAt,
      category: product.category || 'General',
      currentStock,
      received,
      dispatched,
      totalSold,
      refunds: stats.refundedQty,
      refundValue: stats.refundValue,
      cost,
      price,
      unitProfit,
      profit,
      total,
      image: (product.images || [])[0] || null,
      variants: product.variants || [],
      ordersCount: stats.ordersCount,
      orderList: stats.orderList,
      productRaw: product,
      isHistorical: !!product.isHistorical,
      missingCostQty: stats.missingCostQty || 0,
      profitBreakdown: [...(stats.profitBreakdown?.values() || [])].filter(row => row.qty > 0).map(row => ({ ...row, total: roundMoney(row.qty * row.unitProfit) })),
    };
  });
}

/* ─── 2. CLIENT METRICS CALCULATION ─────────────────────────────── */
export function calculateClientMetrics(orders = [], productCostMap = {}) {
  const clientMap = Object.create(null);

  orders.forEach((order) => {
    const phone = order.delivery?.phone || order.contact?.phone || order.customer?.phone || '';
    const email = (order.contact?.email || order.customer?.email || '').toLowerCase();
    const name = `${order.delivery?.firstName || ''} ${order.delivery?.lastName || ''}`.trim() || order.customer?.name || (email ? email.split('@')[0] : 'Guest Customer');
    
    // Identifier key
    const clientKey = customerKeyForOrder(order);
    const clientCode = `CLI-${(phone ? phone.slice(-4) : (email ? email.slice(0, 4) : order.id.slice(0, 4))).toUpperCase()}`;

    if (!clientMap[clientKey]) {
      clientMap[clientKey] = {
        clientKey,
        clientCode,
        name,
        number: phone || 'N/A',
        email: email || 'N/A',
        city: order.delivery?.city || 'N/A',
        address: order.delivery?.address || '',
        totalOrders: 0,
        totalSpend: 0,
        totalProfit: 0,
        totalRefunds: 0,
        totalCancelled: 0,
        totalDelivered: 0,
        orderList: [],
        firstOrderDate: order.createdAt,
        lastOrderDate: order.createdAt,
      };
    }

    const c = clientMap[clientKey];
    c.totalOrders += 1;
    const timestamp = overviewTimestamp(order.createdAt);
    if (timestamp !== null) {
      if (overviewTimestamp(c.firstOrderDate) === null || timestamp < overviewTimestamp(c.firstOrderDate)) c.firstOrderDate = order.createdAt;
      if (overviewTimestamp(c.lastOrderDate) === null || timestamp > overviewTimestamp(c.lastOrderDate)) c.lastOrderDate = order.createdAt;
    }

    // Update name/phone if initially empty
    if (!c.name && name) c.name = name;
    if (c.number === 'N/A' && phone) c.number = phone;
    if (c.city === 'N/A' && order.delivery?.city) c.city = order.delivery.city;

    const isCancelled = order.status === 'cancelled' || order.status === 'payment_rejected';
    const isDelivered = order.status === 'delivered';

    if (isCancelled) {
      c.totalCancelled += 1;
    }
    if (isDelivered) {
      c.totalDelivered += 1;
    }

    // Spend & Profit
    if (!isCancelled) {
      const orderTotal = orderFinancials(order, productCostMap).expectedTotal;
      c.totalSpend += orderTotal;

      let orderProfit = 0;
      let orderRefundVal = 0;

      (order.items || []).forEach((item) => {
        const itemPrice = Number(item.price) || 0;
        const itemCost = Number(item.cost ?? productCostMap[item.productId] ?? 0);
        const qty = Number(item.qty) || 1;
        const retQty = Number(item.returnedQty) || 0;
        const effectiveQty = Math.max(0, qty - retQty);

        if (item.cost != null || productCostMap[item.productId] != null) orderProfit += effectiveQty * (itemPrice - itemCost);
        orderRefundVal += retQty * itemPrice;
      });

      c.totalProfit += orderFinancials(order, productCostMap).itemMargin;
      c.totalRefunds += orderRefundVal;
    }

    c.orderList.push(order);
  });

  return Object.values(clientMap).sort((a, b) => b.totalSpend - a.totalSpend);
}

/* ─── 3. ORDERS NORMALIZATION ───────────────────────────────────── */
export function normalizeOrderForOverview(order, productCostMap = {}) {
  const isManual = Boolean(
    order.isManual ||
    order.source === 'manual' ||
    order.source === 'instagram' ||
    order.source === 'whatsapp' ||
    order.source === 'offline'
  );

  const clientName = `${order.delivery?.firstName || ''} ${order.delivery?.lastName || ''}`.trim() || order.customer?.name || 'Guest';
  const clientPhone = order.delivery?.phone || order.contact?.phone || order.customer?.phone || '';
  const clientCode = `CLI-${(clientPhone ? clientPhone.slice(-4) : (order.id?.slice(0, 4) || '0000')).toUpperCase()}`;

  const items = order.items || [];
  const totalQty = items.reduce((sum, it) => sum + (Number(it.qty) || 1), 0);

  // Profit calculation for this order
  let orderProfit = 0;
  let totalRefundValue = 0;

  items.forEach((item) => {
    const price = Number(item.price) || 0;
    const cost = Number(item.cost ?? productCostMap[item.productId] ?? 0);
    const qty = Number(item.qty) || 1;
    const retQty = Number(item.returnedQty) || 0;
    const effectiveQty = Math.max(0, qty - retQty);

    if (item.cost != null || productCostMap[item.productId] != null) orderProfit += effectiveQty * (price - cost);
    totalRefundValue += retQty * price;
  });

  return {
    id: order.id,
    orderNo: order.orderNumber || `#${order.id?.slice(0, 6)?.toUpperCase()}`,
    clientName,
    clientPhone,
    clientCode,
    items,
    quantity: totalQty,
    totalPrice: orderFinancials(order, productCostMap).expectedTotal,
    profit: orderFinancials(order, productCostMap).itemMargin,
    refundValue: totalRefundValue,
    status: order.status || 'pending',
    source: isManual ? (order.source || 'Manual') : 'Website',
    isManual,
    createdAt: order.createdAt,
    raw: order,
  };
}

/* ─── 4. REVENUE METRICS CALCULATION ────────────────────────────── */
export function calculateRevenueMetrics(orders = [], expenses = []) {
  return overviewSales(orders, expenses);
}

/* ─── 5. CASHFLOW METRICS CALCULATION ───────────────────────────── */
export function calculateCashflowMetrics(orders = [], expenses = [], balances = {}) {
  const cash = Number(balances.cash) || 0;
  const vodafoneCash = Number(balances.vodafoneCash) || 0;
  const bankAccount = Number(balances.bankAccount) || 0;
  const shippingCompany = Number(balances.shippingCompany) || 0;
  const liquidCashFlow = cash + vodafoneCash + bankAccount;

  const revMetrics = calculateRevenueMetrics(orders, expenses);
  const currentCashFlow = revMetrics.revenueAfterRefunds - revMetrics.totalExpenses;

  // Orders currently 'Under Shipping' (status = 'shipped')
  const underShippingOrders = orders.filter((o) => o.status === 'shipped');
  const underShippingCount = underShippingOrders.length;
  const underShippingTotal = underShippingOrders.reduce(
    (sum, o) => sum + (Number(o.totals?.total) || 0),
    0
  );

  return {
    cash,
    vodafoneCash,
    bankAccount,
    shippingCompany,
    liquidCashFlow,
    currentCashFlow,
    revenueAfterExpenses: revMetrics.revenueAfterExpenses,
    totalExpenses: revMetrics.totalExpenses,
    underShippingCount,
    underShippingTotal,
  };
}

/* ─── 6. EXCEL (SPREADSHEETML) EXPORT GENERATOR ─────────────────── */
export function businessOverviewXml({
  summary = {},
  items = [],
  clients = [],
  orders = [],
  expenses = [],
  revenues = {},
  cashflow = {},
}) {
  const sanitize = (val) =>
    String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const renderCell = (val, type = 'String') =>
    `<Cell><Data ss:Type="${type}">${sanitize(val)}</Data></Cell>`;

  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);

  // Build XML Workbook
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
   <Font ss:FontName="Calibri" ss:Size="11" ss:Color="#000000"/>
  </Style>
  <Style ss:ID="Header">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#312E81" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="SectionTitle">
   <Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1" ss:Color="#1E1B4B"/>
  </Style>
  <Style ss:ID="Currency">
   <NumberFormat ss:Format="#,##0.00 &quot;EGP&quot;"/>
  </Style>
 </Styles>

 <!-- WORKBOOK: SUMMARY & CASHFLOW -->
 <Worksheet ss:Name="Executive Summary">
  <Table>
   <Column ss:Width="220"/>
   <Column ss:Width="160"/>
   <Row ss:Height="24">
    <Cell ss:StyleID="SectionTitle"><Data ss:Type="String">BUSINESS OVERVIEW - EXECUTIVE SUMMARY</Data></Cell>
   </Row>
   <Row><Cell><Data ss:Type="String">Generated: ${dateStr}</Data></Cell></Row>
   <Row ss:Height="5"/>
   <Row ss:StyleID="Header">
    <Cell><Data ss:Type="String">Metric</Data></Cell>
    <Cell><Data ss:Type="String">Value</Data></Cell>
   </Row>
   <Row><Cell><Data ss:Type="String">Total Orders</Data></Cell><Cell><Data ss:Type="Number">${summary.totalOrders || 0}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Website Revenue (EGP)</Data></Cell><Cell><Data ss:Type="Number">${revenues.websiteRevenue || 0}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Manual / Instagram Revenue (EGP)</Data></Cell><Cell><Data ss:Type="Number">${revenues.manualRevenue || 0}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Total Gross Revenue (EGP)</Data></Cell><Cell><Data ss:Type="Number">${revenues.revenueBeforeRefunds || 0}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Total Refunds (EGP)</Data></Cell><Cell><Data ss:Type="Number">${revenues.refunds || 0}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Net Revenue After Refunds (EGP)</Data></Cell><Cell><Data ss:Type="Number">${revenues.revenueAfterRefunds || 0}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Expenses After Refunds (EGP)</Data></Cell><Cell><Data ss:Type="Number">${revenues.expensesAfterRefunds || 0}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Net Item Profit (EGP)</Data></Cell><Cell><Data ss:Type="Number">${summary.totalProfit || 0}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Discounts (EGP)</Data></Cell><Cell><Data ss:Type="Number">${revenues.discounts || 0}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Expenses Before Refunds (EGP)</Data></Cell><Cell><Data ss:Type="Number">${revenues.totalExpenses || 0}</Data></Cell></Row>

   <Row><Cell><Data ss:Type="String">Cash on Hand (Manual)</Data></Cell><Cell><Data ss:Type="Number">${cashflow.cash || 0}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Vodafone Cash (Manual)</Data></Cell><Cell><Data ss:Type="Number">${cashflow.vodafoneCash || 0}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Bank Account (EGP)</Data></Cell><Cell><Data ss:Type="Number">${cashflow.bankAccount || 0}</Data></Cell></Row>
   <Row><Cell><Data ss:Type="String">Shipping Company (EGP)</Data></Cell><Cell><Data ss:Type="Number">${cashflow.shippingCompany || 0}</Data></Cell></Row>



  </Table>
 </Worksheet>

 <!-- WORKBOOK: ITEMS -->
 <Worksheet ss:Name="Items Performance">
  <Table>
   <Column ss:Width="110"/>
   <Column ss:Width="220"/>
   <Column ss:Width="90"/>
   <Column ss:Width="90"/>
   <Column ss:Width="90"/>
   <Column ss:Width="90"/>
   <Column ss:Width="90"/>
   <Column ss:Width="90"/>
   <Column ss:Width="100"/>
   <Column ss:Width="110"/>
   <Row ss:StyleID="Header">
    <Cell><Data ss:Type="String">Item Code</Data></Cell>
    <Cell><Data ss:Type="String">Item Name</Data></Cell>
    <Cell><Data ss:Type="String">Received</Data></Cell>
    <Cell><Data ss:Type="String">Dispatched</Data></Cell>
    <Cell><Data ss:Type="String">Total Sold</Data></Cell>
    <Cell><Data ss:Type="String">Refunds</Data></Cell>
    <Cell><Data ss:Type="String">Cost (EGP)</Data></Cell>
    <Cell><Data ss:Type="String">Price (EGP)</Data></Cell>
    <Cell><Data ss:Type="String">Profit (EGP)</Data></Cell>
    <Cell><Data ss:Type="String">Total Revenue (EGP)</Data></Cell>
   </Row>
   ${items
     .map(
       (item) => `
   <Row>
    ${renderCell(item.itemCode)}
    ${renderCell(item.itemName)}
    ${renderCell(item.received, 'Number')}
    ${renderCell(item.dispatched, 'Number')}
    ${renderCell(item.totalSold, 'Number')}
    ${renderCell(item.refunds, 'Number')}
    ${renderCell(item.cost, 'Number')}
    ${renderCell(item.price, 'Number')}
    ${renderCell(item.profit, 'Number')}
    ${renderCell(item.total, 'Number')}
   </Row>`
     )
     .join('')}
  </Table>
 </Worksheet>

 <!-- WORKBOOK: CLIENTS -->
 <Worksheet ss:Name="Clients Performance">
  <Table>
   <Column ss:Width="100"/>
   <Column ss:Width="180"/>
   <Column ss:Width="120"/>
   <Column ss:Width="110"/>
   <Column ss:Width="90"/>
   <Column ss:Width="110"/>
   <Column ss:Width="110"/>
   <Column ss:Width="90"/>
   <Column ss:Width="90"/>
   <Column ss:Width="90"/>
   <Row ss:StyleID="Header">
    <Cell><Data ss:Type="String">Latest Order (Cairo)</Data></Cell>
    <Cell><Data ss:Type="String">Client Code</Data></Cell>
    <Cell><Data ss:Type="String">Name</Data></Cell>
    <Cell><Data ss:Type="String">Phone</Data></Cell>
    <Cell><Data ss:Type="String">City</Data></Cell>
    <Cell><Data ss:Type="String">Total Orders</Data></Cell>
    <Cell><Data ss:Type="String">Total Spend (EGP)</Data></Cell>
    <Cell><Data ss:Type="String">Total Profit (EGP)</Data></Cell>
    <Cell><Data ss:Type="String">Refunds (EGP)</Data></Cell>
    <Cell><Data ss:Type="String">Delivered</Data></Cell>
    <Cell><Data ss:Type="String">Cancelled</Data></Cell>
   </Row>
   ${clients
     .map(
       (client) => `
   <Row>
    ${renderCell(formatOverviewDate(client.lastOrderDate))}
    ${renderCell(client.clientCode)}
    ${renderCell(client.name)}
    ${renderCell(client.number)}
    ${renderCell(client.city)}
    ${renderCell(client.totalOrders, 'Number')}
    ${renderCell(client.totalSpend, 'Number')}
    ${renderCell(client.totalProfit, 'Number')}
    ${renderCell(client.totalRefunds, 'Number')}
    ${renderCell(client.totalDelivered, 'Number')}
    ${renderCell(client.totalCancelled, 'Number')}
   </Row>`
     )
     .join('')}
  </Table>
 </Worksheet>

 <!-- WORKBOOK: ORDERS -->
 <Worksheet ss:Name="Orders">
  <Table>
   <Column ss:Width="110"/>
   <Column ss:Width="90"/>
   <Column ss:Width="150"/>
   <Column ss:Width="80"/>
   <Column ss:Width="110"/>
   <Column ss:Width="100"/>
   <Column ss:Width="100"/>
   <Row ss:StyleID="Header">
    <Cell><Data ss:Type="String">Order Date (Cairo)</Data></Cell>
    <Cell><Data ss:Type="String">Order No</Data></Cell>
    <Cell><Data ss:Type="String">Source</Data></Cell>
    <Cell><Data ss:Type="String">Client</Data></Cell>
    <Cell><Data ss:Type="String">Quantity</Data></Cell>
    <Cell><Data ss:Type="String">Total Price (EGP)</Data></Cell>
    <Cell><Data ss:Type="String">Profit (EGP)</Data></Cell>
    <Cell><Data ss:Type="String">Status</Data></Cell>
   </Row>
   ${orders
     .map(
       (order) => `
   <Row>
    ${renderCell(formatOverviewDate(order.createdAt))}
    ${renderCell(order.orderNo)}
    ${renderCell(order.source)}
    ${renderCell(order.clientName)}
    ${renderCell(order.quantity, 'Number')}
    ${renderCell(order.totalPrice, 'Number')}
    ${renderCell(order.profit, 'Number')}
    ${renderCell(order.status)}
   </Row>`
     )
     .join('')}
  </Table>
 </Worksheet>

 <!-- WORKBOOK: EXPENSES -->
 <Worksheet ss:Name="Expenses">
  <Table>
   <Column ss:Width="110"/>
   <Column ss:Width="160"/>
   <Column ss:Width="120"/>
   <Column ss:Width="180"/>
   <Row ss:StyleID="Header">
    <Cell><Data ss:Type="String">Date</Data></Cell>
    <Cell><Data ss:Type="String">Category</Data></Cell>
    <Cell><Data ss:Type="String">Amount (EGP)</Data></Cell>
    <Cell><Data ss:Type="String">Note / Title</Data></Cell>
   </Row>
   ${expenses
     .map(
       (exp) => `
   <Row>
    ${renderCell(exp.date || '')}
    ${renderCell(exp.category || '')}
    ${renderCell(exp.cost || 0, 'Number')}
    ${renderCell(exp.title || exp.note || '')}
   </Row>`
     )
     .join('')}
  </Table>
 </Worksheet>
</Workbook>`;

  return xml;
}

export function exportBusinessOverviewToExcel(data) {
  const xml = businessOverviewXml(data);
  const dateStr = new Date().toISOString().slice(0, 10);
  const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Business_Overview_${dateStr}.xls`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/* ─── 8. VALIDATION UTILITIES ───────────────────────────────────── */
/**
 * Validates Egyptian mobile phone numbers (010, 011, 012, 015 with 11 digits)
 * Handles optional +20, 0020, or 20 prefixes.
 */
export function validateEgyptianPhone(phone) {
  if (!phone || typeof phone !== 'string') {
    return {
      isValid: false,
      normalized: '',
      message: 'Phone number is required.',
    };
  }

  const cleaned = phone.trim().replace(/[\s\-\(\)]/g, '');
  const egRegex = /^(?:\+?20|0020|20)?0?(1[0125][0-9]{8})$/;
  const match = cleaned.match(egRegex);

  if (!match) {
    return {
      isValid: false,
      normalized: cleaned,
      message: 'Invalid Egyptian phone number. Must be 11 digits starting with 010, 011, 012, or 015.',
    };
  }

  return {
    isValid: true,
    normalized: `0${match[1]}`,
    message: '',
  };
}

/**
 * Validates a manual order payload including client info and items.
 */
export function validateManualOrderPayload(data = {}) {
  const { client = {}, items = [] } = data;

  // Validate client name
  if (!client.name || typeof client.name !== 'string' || client.name.trim().length < 2) {
    return { isValid: false, error: 'Client name must be at least 2 characters.' };
  }

  // Validate phone number
  const phoneValidation = validateEgyptianPhone(client.phone);
  if (!phoneValidation.isValid) {
    return { isValid: false, error: phoneValidation.message };
  }

  // Validate address
  if (!client.address || typeof client.address !== 'string' || client.address.trim().length < 3) {
    return { isValid: false, error: 'Detailed delivery address is required.' };
  }

  // Validate city
  if (!client.city || typeof client.city !== 'string' || client.city.trim().length < 2) {
    return { isValid: false, error: 'Delivery city is required.' };
  }

  // Validate items
  if (!Array.isArray(items) || items.length === 0) {
    return { isValid: false, error: 'Order must contain at least one item.' };
  }

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it.title || typeof it.title !== 'string' || it.title.trim().length === 0) {
      return { isValid: false, error: `Item #${i + 1} must have a valid title.` };
    }
    const qty = Number(it.qty);
    if (!Number.isInteger(qty) || qty < 1) {
      return { isValid: false, error: `Item "${it.title}" must have a quantity of at least 1.` };
    }
    const price = Number(it.price);
    if (isNaN(price) || price < 0) {
      return { isValid: false, error: `Item "${it.title}" must have a valid non-negative price.` };
    }
  }

  return {
    isValid: true,
    normalizedPhone: phoneValidation.normalized,
  };
}
