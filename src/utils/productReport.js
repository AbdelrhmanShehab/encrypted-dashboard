export function productReportXml(rows, period = 'All time', salesMode = 'delivered') {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[char]));
  const cell = (value, type = 'String') => `<Cell><Data ss:Type="${type}">${escape(value)}</Data></Cell>`;
  const totals = rows.reduce((sum, row) => { for (const key of ['views', 'clicks', 'cartAdds', 'units', 'orderCount', 'revenue']) sum[key] += row[key] || 0; return sum; }, { views: 0, clicks: 0, cartAdds: 0, units: 0, orderCount: 0, revenue: 0 });
  const keys = ['id', 'title', 'category', 'views', 'clicks', 'cartAdds', 'units', 'orderCount', 'revenue'];
  const labels = ['Product ID', 'Product', 'Category', 'Views', 'Clicks', 'Cart additions', salesMode === 'active' ? 'Active-order units (net of returns)' : 'Delivered units (net of returns)', 'Orders containing product', 'Product revenue after discounts (EGP)'];
  return `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Product statistics"><Table><Row>${cell('Period: ' + period)}</Row><Row>${cell((salesMode === 'active' ? 'Sales include pending, confirmed, shipped and delivered orders.' : 'Sales use delivered orders.') + ' Returned units and shipping are excluded. Order discounts are allocated across remaining items. Engagement is recorded events, not unique visitors. Product order counts must not be summed as unique orders.')}</Row><Row>${labels.map(label => cell(label)).join('')}</Row>${rows.map(row => `<Row>${keys.map((key, index) => cell(index > 2 ? Number(row[key]) || 0 : row[key], index > 2 ? 'Number' : 'String')).join('')}</Row>`).join('')}<Row>${cell('TOTAL')}${cell('')}${cell('')}${['views', 'clicks', 'cartAdds', 'units'].map(key => cell(totals[key], 'Number')).join('')}${cell('Not additive')}${cell(Math.round(totals.revenue * 100) / 100, 'Number')}</Row></Table></Worksheet></Workbook>`;
}

export function downloadProductReport(rows, period, salesMode = 'delivered') {
  const blob = new Blob([productReportXml(rows, period, salesMode)], { type: 'application/vnd.ms-excel;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = `Product_statistics_${new Date().toISOString().slice(0, 10)}.xls`;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
