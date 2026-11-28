// Generación de PDF de facturas y cotizaciones (compartido por la app y la página pública)
(function () {
  const JSPDF = '/vendor/jspdf.umd.min.js';
  const AUTOTABLE = '/vendor/jspdf.plugin.autotable.min.js';

  const loadScript = (src) => new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) return res();
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('No se pudo cargar ' + src));
    document.head.appendChild(s);
  });

  let logoData = null;
  async function logo() {
    if (logoData) return logoData;
    const blob = await (await fetch('/icons/logo-600.jpg')).blob();
    logoData = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
    return logoData;
  }

  const money = (n) => 'RD$ ' + Number(n || 0).toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dateFmt = (d) => d ? new Date(d + 'T12:00:00').toLocaleDateString('es-DO', { day: '2-digit', month: 'short', year: 'numeric' }) : '';

  async function build(inv, s) {
    await loadScript(JSPDF);
    await loadScript(AUTOTABLE);
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'letter' });
    const W = doc.internal.pageSize.getWidth();
    const gold = [201, 150, 30], dark = [20, 20, 22], gray = [110, 110, 105];

    // Encabezado negro con logo
    doc.setFillColor(...dark); doc.rect(0, 0, W, 110, 'F');
    try { doc.addImage(await logo(), 'JPEG', 36, 14, 82, 82); } catch (e) {}
    doc.setTextColor(240, 194, 75); doc.setFont('helvetica', 'bold'); doc.setFontSize(18);
    doc.text(s.company_name || 'SEGEMAT S.R.L.', 130, 44);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(220, 218, 210);
    const info = [s.company_rnc && 'RNC: ' + s.company_rnc, s.company_phone && 'Tel: ' + s.company_phone, s.company_email, s.company_address].filter(Boolean);
    info.forEach((t, i) => doc.text(String(t), 130, 60 + i * 12));

    const title = inv.kind === 'cotizacion' ? 'COTIZACIÓN' : 'FACTURA';
    doc.setTextColor(240, 194, 75); doc.setFont('helvetica', 'bold'); doc.setFontSize(20);
    doc.text(title, W - 36, 44, { align: 'right' });
    doc.setFontSize(11); doc.setTextColor(255, 255, 255);
    doc.text(inv.number, W - 36, 62, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(220, 218, 210);
    doc.text('Fecha: ' + dateFmt(inv.date), W - 36, 78, { align: 'right' });
    if (inv.due_date) doc.text((inv.kind === 'cotizacion' ? 'Válida hasta: ' : 'Vence: ') + dateFmt(inv.due_date), W - 36, 90, { align: 'right' });

    // Cliente y estado
    let y = 140;
    doc.setTextColor(...gray); doc.setFontSize(8); doc.text('CLIENTE', 36, y);
    doc.setTextColor(...dark); doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
    doc.text(inv.client_name || 'Cliente general', 36, y + 16);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...gray);
    [inv.client_rnc && 'RNC/Cédula: ' + inv.client_rnc, inv.client_phone, inv.client_address].filter(Boolean)
      .forEach((t, i) => doc.text(String(t), 36, y + 30 + i * 12));

    if (inv.kind === 'factura') {
      const st = inv.status === 'cobrada' ? 'PAGADA' : inv.status === 'anulada' ? 'ANULADA' : 'PENDIENTE DE PAGO';
      const col = inv.status === 'cobrada' ? [31, 157, 85] : inv.status === 'anulada' ? [200, 50, 30] : [200, 140, 0];
      doc.setDrawColor(...col); doc.setTextColor(...col); doc.setLineWidth(1.2); doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
      const tw = doc.getTextWidth(st) + 20;
      doc.roundedRect(W - 36 - tw, y + 2, tw, 22, 6, 6, 'S');
      doc.text(st, W - 36 - tw / 2, y + 17, { align: 'center' });
    }

    // Tabla de líneas
    doc.autoTable({
      startY: y + 70,
      head: [['Descripción', 'Cant.', 'Precio', 'Importe']],
      body: inv.items.map((it) => [it.description, String(+it.qty), money(it.unit_price), money(it.qty * it.unit_price)]),
      theme: 'plain',
      styles: { font: 'helvetica', fontSize: 10, cellPadding: 7, textColor: dark },
      headStyles: { fillColor: dark, textColor: [240, 194, 75], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [247, 245, 240] },
      columnStyles: { 1: { halign: 'center', cellWidth: 50 }, 2: { halign: 'right', cellWidth: 100 }, 3: { halign: 'right', cellWidth: 110 } },
      margin: { left: 36, right: 36 },
    });

    // Totales
    y = doc.lastAutoTable.finalY + 18;
    const rows = [['Subtotal', money(inv.subtotal)]];
    if (inv.discount > 0) rows.push(['Descuento', '- ' + money(inv.discount)]);
    if (inv.tax > 0) rows.push([`ITBIS (${+inv.tax_rate}%)`, money(inv.tax)]);
    doc.setFontSize(10);
    rows.forEach(([a, b]) => {
      doc.setTextColor(...gray); doc.setFont('helvetica', 'normal'); doc.text(a, W - 170, y);
      doc.setTextColor(...dark); doc.text(b, W - 36, y, { align: 'right' }); y += 16;
    });
    doc.setFillColor(...gold); doc.roundedRect(W - 236, y - 4, 200, 30, 6, 6, 'F');
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
    doc.text('TOTAL', W - 224, y + 15); doc.text(money(inv.total), W - 46, y + 15, { align: 'right' });
    y += 50;

    if (inv.notes) {
      doc.setTextColor(...gray); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.text('NOTAS', 36, y);
      doc.setTextColor(...dark); doc.setFontSize(10);
      doc.text(doc.splitTextToSize(inv.notes, W - 72), 36, y + 14);
    }
    const H = doc.internal.pageSize.getHeight();
    doc.setDrawColor(...gold); doc.setLineWidth(2); doc.line(36, H - 50, W - 36, H - 50);
    doc.setTextColor(...gray); doc.setFontSize(9); doc.setFont('helvetica', 'normal');
    doc.text(s.invoice_footer || 'Gracias por preferirnos.', W / 2, H - 32, { align: 'center' });
    return doc;
  }

  const fileName = (inv) => `${inv.number}${inv.client_name ? ' - ' + inv.client_name.replace(/[\\/:*?"<>|]/g, '') : ''}.pdf`;

  window.SEGEMAT_PDF = {
    async download(inv, s) { (await build(inv, s)).save(fileName(inv)); },
    async file(inv, s) {
      const blob = (await build(inv, s)).output('blob');
      return new File([blob], fileName(inv), { type: 'application/pdf' });
    },
    money, dateFmt,
  };
})();
