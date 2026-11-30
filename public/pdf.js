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
    inv = { ...inv, items: (inv.items || []).filter((i) => i.item_type !== 'interno') };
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
    const showRnc = inv.show_rnc !== 0;
    const info = [showRnc && s.company_rnc && 'RNC: ' + s.company_rnc, s.company_phone && 'Tel: ' + s.company_phone, s.company_email, s.company_address].filter(Boolean);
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
    [showRnc && inv.client_rnc && 'RNC/Cédula: ' + inv.client_rnc, inv.client_phone, inv.client_address].filter(Boolean)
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

    const H = doc.internal.pageSize.getHeight();
    const block = (label, text, size) => {
      doc.setFontSize(size); const lines = doc.splitTextToSize(text, W - 72);
      const h = 14 + lines.length * size * 1.25 + 14;
      if (y + h > H - 60) { doc.addPage(); y = 50; }
      doc.setTextColor(...gray); doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.text(label, 36, y);
      doc.setTextColor(...dark); doc.setFont('helvetica', 'normal'); doc.setFontSize(size);
      doc.text(lines, 36, y + 14, { lineHeightFactor: 1.25 }); y += h;
    };
    if (inv.notes) block('NOTAS', inv.notes, 10);
    if (s.warranty_text) block('GARANTÍA', s.warranty_text.replace(/^Garantía SEGEMAT:\s*/i, ''), 8.5);
    doc.setDrawColor(...gold); doc.setLineWidth(2); doc.line(36, H - 50, W - 36, H - 50);
    doc.setTextColor(...gray); doc.setFontSize(9); doc.setFont('helvetica', 'normal');
    doc.text(s.invoice_footer || 'Gracias por preferirnos.', W / 2, H - 32, { align: 'center' });
    return doc;
  }

  // Imagen de la factura (PNG) para que se vea directo en el chat de WhatsApp
  async function buildImage(inv, s, opts = {}) {
    inv = { ...inv, items: (inv.items || []).filter((i) => i.item_type !== 'interno') };
    const W = 1080, P = 56, scale = opts.scale || 1;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    if (!ctx.roundRect) ctx.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); };
    const font = (w, px) => `${w} ${px}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
    const wrap = (text, max, f) => {
      ctx.font = f; const out = []; let line = '';
      for (const word of String(text).split(/\s+/)) {
        const t = line ? line + ' ' + word : word;
        if (ctx.measureText(t).width > max && line) { out.push(line); line = word; } else line = t;
      }
      if (line) out.push(line); return out.length ? out : [''];
    };
    // Medir alto
    const rowsH = inv.items.map((it) => wrap(it.description, 560, font(400, 30)).length * 38 + 28);
    const notes = inv.notes ? wrap(inv.notes, W - P * 2, font(400, 26)) : [];
    const warr = s.warranty_text ? wrap(s.warranty_text.replace(/^Garantía SEGEMAT:\s*/i, ''), W - P * 2, font(400, 22)) : [];
    const H = 260 + 210 + 64 + rowsH.reduce((a, b) => a + b, 0) + 60 + 48 * (1 + (inv.discount > 0) + (inv.tax > 0)) + 90 + (notes.length ? 50 + notes.length * 34 : 0) + (warr.length ? 50 + warr.length * 29 : 0) + 110;
    c.width = W * scale; c.height = H * scale; ctx.scale(scale, scale);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    // Encabezado
    ctx.fillStyle = '#141416'; ctx.fillRect(0, 0, W, 260);
    try {
      const im = new Image(); im.src = await logo(); await im.decode();
      ctx.drawImage(im, P, 40, 180, 180);
    } catch (e) {}
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#f0c24b'; ctx.font = font(700, 40); ctx.fillText(s.company_name || 'SEGEMAT S.R.L.', P + 205, 100);
    ctx.fillStyle = '#dcdad2'; ctx.font = font(400, 24);
    [inv.show_rnc !== 0 && s.company_rnc && 'RNC: ' + s.company_rnc, s.company_phone && 'Tel: ' + s.company_phone, s.company_email].filter(Boolean).slice(0, 3)
      .forEach((t, i) => ctx.fillText(String(t), P + 205, 140 + i * 32));
    ctx.textAlign = 'right';
    ctx.fillStyle = '#f0c24b'; ctx.font = font(700, 44); ctx.fillText(inv.kind === 'cotizacion' ? 'COTIZACIÓN' : 'FACTURA', W - P, 100);
    ctx.fillStyle = '#ffffff'; ctx.font = font(700, 30); ctx.fillText(inv.number, W - P, 145);
    ctx.fillStyle = '#dcdad2'; ctx.font = font(400, 24); ctx.fillText('Fecha: ' + dateFmt(inv.date), W - P, 185);
    if (inv.due_date) ctx.fillText((inv.kind === 'cotizacion' ? 'Válida hasta: ' : 'Vence: ') + dateFmt(inv.due_date), W - P, 217);
    ctx.textAlign = 'left';
    // Cliente
    let y = 320;
    ctx.fillStyle = '#6e6e69'; ctx.font = font(700, 22); ctx.fillText('CLIENTE', P, y);
    ctx.fillStyle = '#141416'; ctx.font = font(700, 36); ctx.fillText(inv.client_name || 'Cliente general', P, y + 46);
    ctx.fillStyle = '#6e6e69'; ctx.font = font(400, 24);
    [inv.show_rnc !== 0 && inv.client_rnc && 'RNC/Cédula: ' + inv.client_rnc, inv.client_phone, inv.client_address].filter(Boolean).slice(0, 3)
      .forEach((t, i) => ctx.fillText(String(t).slice(0, 60), P, y + 84 + i * 32));
    if (inv.kind === 'factura') {
      const st = inv.status === 'cobrada' ? 'PAGADA' : inv.status === 'anulada' ? 'ANULADA' : 'PENDIENTE DE PAGO';
      const col = inv.status === 'cobrada' ? '#1f9d55' : inv.status === 'anulada' ? '#c8321e' : '#c88c00';
      ctx.font = font(700, 26); const tw = ctx.measureText(st).width + 44;
      ctx.strokeStyle = col; ctx.lineWidth = 4; ctx.beginPath(); ctx.roundRect(W - P - tw, y - 30, tw, 56, 14); ctx.stroke();
      ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.fillText(st, W - P - tw / 2, y + 7); ctx.textAlign = 'left';
    }
    // Tabla
    y = 470;
    ctx.fillStyle = '#141416'; ctx.fillRect(P, y, W - P * 2, 64);
    ctx.fillStyle = '#f0c24b'; ctx.font = font(700, 26);
    ctx.fillText('Descripción', P + 20, y + 42); ctx.textAlign = 'right';
    ctx.fillText('Cant.', P + 700, y + 42); ctx.fillText('Importe', W - P - 20, y + 42); ctx.textAlign = 'left';
    y += 64;
    inv.items.forEach((it, i) => {
      const lines = wrap(it.description, 560, font(400, 30));
      const h = rowsH[i];
      if (i % 2) { ctx.fillStyle = '#f7f5f0'; ctx.fillRect(P, y, W - P * 2, h); }
      ctx.fillStyle = '#141416'; ctx.font = font(400, 30);
      lines.forEach((l, k) => ctx.fillText(l, P + 20, y + 44 + k * 38));
      ctx.textAlign = 'right'; ctx.fillText(String(+it.qty), P + 700, y + 44);
      ctx.font = font(600, 30); ctx.fillText(money(it.qty * it.unit_price), W - P - 20, y + 44); ctx.textAlign = 'left';
      y += h;
    });
    ctx.fillStyle = '#e6e3da'; ctx.fillRect(P, y, W - P * 2, 2);
    // Totales
    y += 60;
    const rows = [['Subtotal', money(inv.subtotal)]];
    if (inv.discount > 0) rows.push(['Descuento', '- ' + money(inv.discount)]);
    if (inv.tax > 0) rows.push([`ITBIS (${+inv.tax_rate}%)`, money(inv.tax)]);
    rows.forEach(([a, b]) => {
      ctx.fillStyle = '#6e6e69'; ctx.font = font(400, 28); ctx.fillText(a, W - P - 470, y);
      ctx.fillStyle = '#141416'; ctx.textAlign = 'right'; ctx.fillText(b, W - P - 20, y); ctx.textAlign = 'left'; y += 48;
    });
    ctx.fillStyle = '#c9961e'; ctx.beginPath(); ctx.roundRect(W - P - 500, y - 20, 500, 76, 16); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.font = font(700, 34); ctx.fillText('TOTAL', W - P - 470, y + 30);
    ctx.textAlign = 'right'; ctx.fillText(money(inv.total), W - P - 26, y + 30); ctx.textAlign = 'left';
    y += 110;
    if (notes.length) {
      ctx.fillStyle = '#6e6e69'; ctx.font = font(700, 22); ctx.fillText('NOTAS', P, y);
      ctx.fillStyle = '#141416'; ctx.font = font(400, 26); notes.forEach((l, k) => ctx.fillText(l, P, y + 38 + k * 34));
      y += 50 + notes.length * 34;
    }
    if (warr.length) {
      ctx.fillStyle = '#6e6e69'; ctx.font = font(700, 22); ctx.fillText('GARANTÍA', P, y);
      ctx.fillStyle = '#3a3a3c'; ctx.font = font(400, 22); warr.forEach((l, k) => ctx.fillText(l, P, y + 34 + k * 29));
      y += 50 + warr.length * 29;
    }
    ctx.fillStyle = '#c9961e'; ctx.fillRect(P, H - 90, W - P * 2, 4);
    ctx.fillStyle = '#6e6e69'; ctx.font = font(400, 24); ctx.textAlign = 'center';
    ctx.fillText(s.invoice_footer || 'Gracias por preferirnos.', W / 2, H - 45); ctx.textAlign = 'left';
    return new Promise((r) => c.toBlob(r, 'image/png'));
  }

  // Ticket para impresora térmica (58 mm = 384 puntos, 80 mm = 576 puntos), en blanco y negro
  async function buildTicket(inv, s, mm = 58) {
    inv = { ...inv, items: (inv.items || []).filter((i) => i.item_type !== 'interno') };
    const W = mm >= 80 ? 576 : 384, P = 8, k = W / 384;
    const c = document.createElement('canvas'); const ctx = c.getContext('2d');
    const font = (w, px) => `${w} ${Math.round(px * k)}px Arial, Helvetica, sans-serif`;
    const wrap = (text, max, f) => {
      ctx.font = f; const out = []; let line = '';
      for (const word of String(text).split(/\s+/)) {
        const t = line ? line + ' ' + word : word;
        if (ctx.measureText(t).width > max && line) { out.push(line); line = word; } else line = t;
      }
      if (line) out.push(line); return out.length ? out : [''];
    };
    // Primero se arma la lista de cosas a dibujar, luego se mide y se dibuja
    const ops = []; let y = 0;
    const text = (t, { w = 400, px = 20, align = 'left', gap = 6 } = {}) => {
      wrap(t, W - P * 2, font(w, px)).forEach((l) => { y += px * k * 1.15; ops.push({ t: l, w, px, align, y }); }); y += gap;
    };
    const pair = (a, b, { w = 400, px = 20 } = {}) => { y += px * k * 1.2; ops.push({ pair: [a, b], w, px, y }); y += 4; };
    const line = () => { y += 8; ops.push({ line: true, y }); y += 8; };
    let img = null;
    try { img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = '/icons/logo-600.jpg'; }); } catch (e) {}
    const logoH = img ? 110 * k : 0; if (img) { ops.push({ img: true, y }); y += logoH + 6; }
    text(s.company_name || 'SEGEMAT S.R.L.', { w: 700, px: 24, align: 'center', gap: 2 });
    [inv.show_rnc !== 0 && s.company_rnc && 'RNC: ' + s.company_rnc, s.company_phone && 'Tel: ' + s.company_phone, s.company_address].filter(Boolean).forEach((t) => text(String(t), { px: 17, align: 'center', gap: 0 }));
    line();
    text(`${inv.kind === 'cotizacion' ? 'COTIZACIÓN' : 'FACTURA'} ${inv.number}`, { w: 700, px: 22, align: 'center', gap: 2 });
    text('Fecha: ' + dateFmt(inv.date), { px: 18, align: 'center', gap: 2 });
    if (inv.kind === 'factura') text(inv.status === 'cobrada' ? 'PAGADA' : inv.status === 'anulada' ? 'ANULADA' : 'PENDIENTE DE PAGO', { w: 700, px: 18, align: 'center', gap: 2 });
    text('Cliente: ' + (inv.client_name || 'Cliente general'), { px: 18, gap: 0 });
    if (inv.client_rnc && inv.show_rnc !== 0) text('RNC/Cédula: ' + inv.client_rnc, { px: 17, gap: 0 });
    line();
    inv.items.forEach((it) => {
      text(it.description, { w: 700, px: 19, gap: 0 });
      pair(`  ${+it.qty} x ${money(it.unit_price)}`, money(it.qty * it.unit_price), { px: 18 });
    });
    line();
    pair('Subtotal', money(inv.subtotal), { px: 19 });
    if (inv.discount > 0) pair('Descuento', '- ' + money(inv.discount), { px: 19 });
    if (inv.tax > 0) pair(`ITBIS (${+inv.tax_rate}%)`, money(inv.tax), { px: 19 });
    pair('TOTAL', money(inv.total), { w: 700, px: 26 });
    line();
    if (inv.notes) text('Notas: ' + inv.notes, { px: 17 });
    if (s.warranty_text) text(s.warranty_text, { px: 15 });
    text(s.invoice_footer || 'Gracias por preferirnos.', { w: 700, px: 18, align: 'center' });
    y += 30;
    c.width = W; c.height = Math.ceil(y);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, c.height); ctx.fillStyle = '#000'; ctx.textBaseline = 'alphabetic';
    for (const o of ops) {
      if (o.img) { ctx.filter = 'grayscale(1) invert(1) contrast(1.3)'; ctx.drawImage(img, (W - logoH) / 2, o.y, logoH, logoH); ctx.filter = 'none'; continue; }
      if (o.line) { ctx.fillRect(P, o.y, W - P * 2, 2); continue; }
      ctx.font = font(o.w, o.px);
      if (o.pair) { ctx.textAlign = 'left'; ctx.fillText(o.pair[0], P, o.y); ctx.textAlign = 'right'; ctx.fillText(o.pair[1], W - P, o.y); ctx.textAlign = 'left'; continue; }
      ctx.textAlign = o.align; ctx.fillText(o.t, o.align === 'center' ? W / 2 : P, o.y); ctx.textAlign = 'left';
    }
    return new Promise((r) => c.toBlob(r, 'image/png'));
  }

  const fileName = (inv) => `${inv.number}${inv.client_name ? ' - ' + inv.client_name.replace(/[\\/:*?"<>|]/g, '') : ''}.pdf`;

  window.SEGEMAT_PDF = {
    async download(inv, s) { (await build(inv, s)).save(fileName(inv)); },
    async file(inv, s) {
      const blob = (await build(inv, s)).output('blob');
      return new File([blob], fileName(inv), { type: 'application/pdf' });
    },
    async ticket(inv, s, mm = 58) {
      const blob = await buildTicket(inv, s, mm);
      return new File([blob], fileName(inv).replace(/\.pdf$/, ` (ticket ${mm}mm).png`), { type: 'image/png' });
    },
    async image(inv, s, opts) {
      const blob = await buildImage(inv, s, opts);
      return new File([blob], fileName(inv).replace(/\.pdf$/, '.png'), { type: 'image/png' });
    },
    money, dateFmt,
  };
})();
