import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  formatRupiah,
  type ApplicantDetail,
  type FinanceRecapSummary,
  type PaymentsOverviewItem,
  type PaymentTransactionLike,
  type SchoolSettingsData,
  type UniformItemSummary,
} from './api.ts';
import {
  computeApplicantFinance,
  formatTransactionAllocationSummary,
  resolveFeeConfig,
  resolveTransactionAllocations,
} from './finance.ts';
import { loadLogoDataUrlForPdf } from './logoAsset.ts';
import {
  getJsPdfImageFormat,
  loadImageDimensions,
  resolveActiveSignatureAssets,
} from './signatureAssets.ts';

function formatLongDateId(date = new Date()): string {
  return date.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function resolveParentDisplayName(applicant: ApplicantDetail): string {
  const father = applicant.parent?.fatherName?.trim();
  const mother = applicant.parent?.motherName?.trim();
  const guardian = applicant.parent?.guardianName?.trim();
  return guardian || father || mother || 'Orang Tua/Wali Murid';
}

function resolveTreasurerIdentity(settings: SchoolSettingsData | null): {
  name: string;
  niy: string | null;
} {
  const name = settings?.treasurerName?.trim() || 'Bendahara Sekolah';
  const rawNiy = settings?.treasurerNiy?.trim();
  const niy = rawNiy && rawNiy !== '-' ? rawNiy : null;
  return { name, niy };
}

function resolveSecretaryIdentity(settings: SchoolSettingsData | null): {
  name: string;
  niy: string | null;
} {
  const name = settings?.committeeHeadName?.trim() || 'Sekretaris Sekolah';
  const rawNiy = settings?.secretaryNiy?.trim();
  const niy = rawNiy && rawNiy !== '-' ? rawNiy : null;
  return { name, niy };
}

function drawPdfHeader(
  doc: jsPDF,
  title: string,
  subtitle: string,
  settings: SchoolSettingsData | null,
  logoPng: string | null,
  pageWidth = 210,
) {
  const schoolName = settings?.schoolName || 'SMP Xaverius Metro';
  doc.setFillColor(16, 42, 86);
  doc.rect(0, 0, pageWidth, 24, 'F');

  let textStartX = 14;
  if (logoPng) {
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(14, 4, 16, 16, 2, 2, 'F');
    doc.addImage(logoPng, 'PNG', 15, 5, 14, 14);
    textStartX = 34;
  }

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text(schoolName.toUpperCase(), textStartX, 10.5);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `${settings?.address || 'Jl. Jenderal Sudirman No. 12, Metro Pusat, Kota Metro'} · Telp: ${settings?.phone || '(0725) 41234'}`,
    textStartX,
    17.5,
  );

  doc.setTextColor(16, 42, 86);
  doc.setFontSize(11.5);
  doc.setFont('helvetica', 'bold');
  doc.text(title, 14, 33);
  doc.setTextColor(71, 85, 105);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(subtitle, 14, 38.5);
}

async function drawProportionalSigAsset(
  doc: jsPDF,
  dataUrl: string | null | undefined,
  centerX: number,
  topY: number,
  maxW: number,
  maxH: number,
) {
  if (!dataUrl) return;
  const dims = await loadImageDimensions(dataUrl);
  let drawW = maxW;
  let drawH = maxH;
  if (dims && dims.width > 0 && dims.height > 0) {
    const ratio = Math.min(maxW / dims.width, maxH / dims.height);
    drawW = dims.width * ratio;
    drawH = dims.height * ratio;
  }
  try {
    doc.addImage(
      dataUrl,
      getJsPdfImageFormat(dataUrl),
      centerX - drawW / 2,
      topY + (maxH - drawH) / 2,
      drawW,
      drawH,
    );
  } catch {
    // Skip malformed image silently
  }
}

async function drawParentAndTreasurerSignatures(
  doc: jsPDF,
  startY: number,
  settings: SchoolSettingsData | null,
  parentName: string,
  rightX = 132,
  leftLabel = 'Orang Tua/Wali Murid',
  options?: {
    manualBlankLeftSignature?: boolean;
    treasurerNameOverride?: string | null;
    treasurerNiyOverride?: string | null;
  },
) {
  const treasurer = resolveTreasurerIdentity(settings);
  const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
  const sigName = options?.treasurerNameOverride?.trim() || treasurer.name;
  const sigNiy =
    options?.treasurerNameOverride !== undefined
      ? (options.treasurerNiyOverride?.trim() && options.treasurerNiyOverride.trim() !== '-'
          ? options.treasurerNiyOverride.trim()
          : null)
      : treasurer.niy;
  const printDate = formatLongDateId();

  let y = startY;
  if (y > 240) {
    doc.addPage();
    y = 24;
  }

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text('Mengetahui,', 14, y);
  doc.text(`Metro, ${printDate}`, rightX, y);
  doc.text(leftLabel, 14, y + 5);
  doc.text('Bendahara Sekolah', rightX, y + 5);

  if (activeSig.officialStampData) {
    await drawProportionalSigAsset(doc, activeSig.officialStampData, rightX + 4, y + 6, 18, 18);
  }
  if (activeSig.treasurerSignatureData) {
    await drawProportionalSigAsset(doc, activeSig.treasurerSignatureData, rightX + 18, y + 7, 34, 15);
  }

  if (options?.manualBlankLeftSignature) {
    doc.setFont('helvetica', 'normal');
    doc.text('(........................................)', 14, y + 25);
  } else {
    doc.setFont('helvetica', 'bold');
    doc.text(parentName || 'Orang Tua/Wali Murid', 14, y + 25);
  }

  doc.setFont('helvetica', 'bold');
  doc.text(sigName, rightX, y + 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  if (sigNiy) {
    doc.text(`NIY. ${sigNiy}`, rightX, y + 30);
  }
}

async function drawPrincipalAndSecretarySignatures(
  doc: jsPDF,
  startY: number,
  settings: SchoolSettingsData | null,
  rightX = 132,
) {
  const schoolName = settings?.schoolName || 'SMP Xaverius Metro';
  const secretary = resolveSecretaryIdentity(settings);
  const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
  const printDate = formatLongDateId();

  let y = startY;
  if (y > 240) {
    doc.addPage();
    y = 24;
  }

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text('Mengetahui,', 14, y);
  doc.text(`Metro, ${printDate}`, rightX, y);
  doc.text(`Kepala ${schoolName}`, 14, y + 5);
  doc.text('Sekretaris Sekolah', rightX, y + 5);

  if (activeSig.officialStampData) {
    await drawProportionalSigAsset(doc, activeSig.officialStampData, 18, y + 6, 18, 18);
  }
  if (activeSig.principalSignatureData) {
    await drawProportionalSigAsset(doc, activeSig.principalSignatureData, 32, y + 7, 34, 15);
  }
  if (activeSig.secretaryStampData) {
    await drawProportionalSigAsset(doc, activeSig.secretaryStampData, rightX + 4, y + 6, 18, 18);
  }
  if (activeSig.secretarySignatureData) {
    await drawProportionalSigAsset(doc, activeSig.secretarySignatureData, rightX + 18, y + 7, 34, 15);
  }

  doc.setFont('helvetica', 'bold');
  doc.text(settings?.principalName || 'Kepala SMP Xaverius Metro', 14, y + 25);
  doc.text(secretary.name, rightX, y + 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  if (
    settings?.principalNip &&
    settings.principalNip.trim() &&
    settings.principalNip.trim() !== '-'
  ) {
    doc.text(`NIY. ${settings.principalNip.trim()}`, 14, y + 30);
  }
  if (secretary.niy) {
    doc.text(`NIY. ${secretary.niy}`, rightX, y + 30);
  }
}

async function drawPrincipalAndTreasurerSignatures(
  doc: jsPDF,
  startY: number,
  settings: SchoolSettingsData | null,
  rightX = 132,
) {
  const schoolName = settings?.schoolName || 'SMP Xaverius Metro';
  const treasurer = resolveTreasurerIdentity(settings);
  const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
  const printDate = formatLongDateId();

  let y = startY;
  if (y > 240) {
    doc.addPage();
    y = 24;
  }

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text('Mengetahui,', 14, y);
  doc.text(`Metro, ${printDate}`, rightX, y);
  doc.text(`Kepala ${schoolName}`, 14, y + 5);
  doc.text('Bendahara Sekolah', rightX, y + 5);

  if (activeSig.officialStampData) {
    await drawProportionalSigAsset(doc, activeSig.officialStampData, 18, y + 6, 18, 18);
  }
  if (activeSig.principalSignatureData) {
    await drawProportionalSigAsset(doc, activeSig.principalSignatureData, 32, y + 7, 34, 15);
  }
  if (activeSig.treasurerSignatureData) {
    await drawProportionalSigAsset(doc, activeSig.treasurerSignatureData, rightX + 18, y + 7, 34, 15);
  }

  doc.setFont('helvetica', 'bold');
  doc.text(settings?.principalName || 'Kepala SMP Xaverius Metro', 14, y + 25);
  doc.text(treasurer.name, rightX, y + 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  if (
    settings?.principalNip &&
    settings.principalNip.trim() &&
    settings.principalNip.trim() !== '-'
  ) {
    doc.text(`NIY. ${settings.principalNip.trim()}`, 14, y + 30);
  }
  if (treasurer.niy) {
    doc.text(`NIY. ${treasurer.niy}`, rightX, y + 30);
  }
}

void drawPrincipalAndSecretarySignatures;

export async function downloadApplicantPaymentPdf(
  applicant: ApplicantDetail,
  settings: SchoolSettingsData | null,
  options?: { isSimulation?: boolean },
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const logoPng = await loadLogoDataUrlForPdf(settings?.logoData);
  const feeConfig = resolveFeeConfig(settings?.feeConfig);
  const finance =
    applicant.finance ||
    computeApplicantFinance(
      applicant,
      applicant.paymentRecord || null,
      applicant.paymentTransactions || [],
      feeConfig,
    );

  const simPrefix = options?.isSimulation ? '[SIMULASI] ' : '';

  drawPdfHeader(
    doc,
    `${simPrefix}RINCIAN BIAYA PENDIDIKAN & PEMBELIAN SERAGAM SPMB`,
    `No. Pendaftaran: ${applicant.registrationNumber}  |  Tahun Ajaran: ${applicant.academicYear?.code || '-'}  |  Status: ${finance.printPaymentStatus}${options?.isSimulation ? '  |  MODE UJI COBA' : ''}`,
    settings,
    logoPng,
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text(`Nama Calon Murid : ${applicant.fullName}`, 14, 46);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Asal Sekolah : ${applicant.originSchoolName}  ·  Jalur : ${applicant.registrationPath}  ·  Orang Tua/Wali : ${resolveParentDisplayName(applicant)}`,
    14,
    51,
  );

  const sectionA = finance.lineItems.filter((li) => li.section === 'A');
  const sectionB = finance.lineItems.filter((li) => li.section === 'B');
  const sectionC = finance.lineItems.filter((li) => li.section === 'C');

  const toRow = (li: (typeof finance.lineItems)[number]): [string, string, string, string, string, string] => [
    String(li.no),
    li.name,
    li.detail,
    formatRupiah(li.totalBill),
    formatRupiah(li.paidAmount),
    formatRupiah(li.unpaidAmount),
  ];

  const tableBody: Array<[string, string, string, string, string, string]> = [
    ['', 'A. BIAYA PENDIDIKAN', '', '', '', ''],
    ...sectionA.map(toRow),
    ['', 'B. BIAYA LAINNYA', '', '', '', ''],
    ...sectionB.map(toRow),
    ['', 'C. PEMBELIAN SERAGAM SEKOLAH', '', '', '', ''],
    ...sectionC.map(toRow),
  ];

  autoTable(doc, {
    startY: 55,
    head: [
      [
        'No.',
        'Komponen Biaya / Jenis Pembayaran',
        'Rincian / Keterangan',
        'Total Tagihan',
        'Sudah Dibayar',
        'Belum Dibayar (Sisa)',
      ],
    ],
    body: tableBody,
    styles: { fontSize: 7.2, cellPadding: 1.6, lineColor: [226, 232, 240], lineWidth: 0.1 },
    headStyles: { fillColor: [16, 42, 86], textColor: 255, fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: 48 },
      2: { cellWidth: 50 },
      3: { cellWidth: 25, halign: 'right', fontStyle: 'bold' },
      4: { cellWidth: 25, halign: 'right', textColor: [21, 128, 61] },
      5: { cellWidth: 25, halign: 'right', textColor: [185, 28, 28], fontStyle: 'bold' },
    },
    didParseCell(data) {
      const rawRow = Array.isArray(data.row.raw) ? data.row.raw : [];
      const titleText = String(rawRow[1] ?? '');
      if (
        titleText.startsWith('A. ') ||
        titleText.startsWith('B. ') ||
        titleText.startsWith('C. ')
      ) {
        data.cell.styles.fillColor = [219, 234, 254];
        data.cell.styles.textColor = [16, 42, 86];
        data.cell.styles.fontStyle = 'bold';
      }
    },
  });

  let y =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 150) + 5;

  autoTable(doc, {
    startY: y,
    body: [
      ['TOTAL KESELURUHAN TAGIHAN', formatRupiah(finance.totalBill)],
      ['TOTAL SUDAH DIBAYAR', formatRupiah(finance.totalPaid)],
      ['TOTAL SISA PEMBAYARAN / TUNGGAKAN', formatRupiah(finance.remainingDue)],
      ['STATUS PEMBAYARAN', finance.printPaymentStatus],
    ],
    theme: 'grid',
    styles: { fontSize: 8.2, cellPadding: 2.1 },
    columnStyles: {
      0: { cellWidth: 122, fontStyle: 'bold', textColor: [16, 42, 86], fillColor: [248, 250, 252] },
      1: { cellWidth: 60, halign: 'right', fontStyle: 'bold', textColor: [16, 42, 86] },
    },
  });

  y =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 30) + 5;

  const txs = applicant.paymentTransactions || [];
  if (txs.length > 0 || finance.initialPaidConfirmed > 0) {
    const txRows: Array<[string, string, string, string, string, string]> = [];
    if (finance.initialPaidConfirmed > 0) {
      txRows.push([
        'AWAL',
        applicant.initialPaymentDate || applicant.registrationDate,
        applicant.initialPaymentMethod || 'Pembayaran Awal',
        applicant.initialPaymentReceiptNumber
          ? `Pembayaran Awal (${applicant.initialPaymentReceiptNumber})`
          : 'Pembayaran Awal Terkonfirmasi',
        formatRupiah(finance.initialPaidConfirmed),
        'TERKONFIRMASI',
      ]);
    }
    for (const tx of txs) {
      const trxNo = tx.transactionNumber || (tx.id ? `TRX-${String(tx.id).padStart(4, '0')}` : '-');
      const allocSummary = formatTransactionAllocationSummary(tx);
      const detailText = [
        allocSummary,
        tx.receiptNumber ? `Ref: ${tx.receiptNumber}` : '',
        tx.notes || '',
      ]
        .filter(Boolean)
        .join(' · ');
      txRows.push([
        trxNo,
        tx.paymentDate,
        tx.paymentMethod,
        detailText || 'Pembayaran / Angsuran SPMB',
        formatRupiah(tx.amount),
        tx.status === 'TERKONFIRMASI' ? 'TERKONFIRMASI' : 'MENUNGGU',
      ]);
    }
    autoTable(doc, {
      startY: y,
      head: [['No. Transaksi', 'Tanggal', 'Metode', 'Alokasi Komponen & Keterangan', 'Nominal', 'Status']],
      body: txRows,
      styles: { fontSize: 7, cellPadding: 1.5 },
      headStyles: { fillColor: [37, 99, 235], textColor: 255 },
      columnStyles: {
        0: { cellWidth: 28 },
        1: { cellWidth: 20 },
        2: { cellWidth: 26 },
        4: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
        5: { cellWidth: 24, halign: 'center' },
      },
    });
    y =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 20) +
      8;
  } else {
    y += 5;
  }

  await drawParentAndTreasurerSignatures(
    doc,
    y,
    settings,
    resolveParentDisplayName(applicant),
    132,
    'Orang Tua/Wali Murid',
    { manualBlankLeftSignature: true },
  );

  doc.save(
    `${options?.isSimulation ? 'SIMULASI_' : ''}Rincian_Biaya_${applicant.registrationNumber}_${applicant.fullName}.pdf`,
  );
}

export async function downloadApplicantUniformPdf(
  applicant: ApplicantDetail,
  settings: SchoolSettingsData | null,
  options?: { isSimulation?: boolean },
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const logoPng = await loadLogoDataUrlForPdf(settings?.logoData);
  const feeConfig = resolveFeeConfig(settings?.feeConfig);
  const finance =
    applicant.finance ||
    computeApplicantFinance(
      applicant,
      applicant.paymentRecord || null,
      applicant.paymentTransactions || [],
      feeConfig,
    );

  const simPrefix = options?.isSimulation ? '[SIMULASI] ' : '';

  drawPdfHeader(
    doc,
    `${simPrefix}RINCIAN PEMBELIAN SERAGAM SEKOLAH SPMB`,
    `No. Pendaftaran: ${applicant.registrationNumber}  |  Tahun Ajaran: ${applicant.academicYear?.code || '-'}  |  Status: ${finance.printPaymentStatus}`,
    settings,
    logoPng,
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text(`Nama Calon Murid : ${applicant.fullName}`, 14, 46);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Asal Sekolah : ${applicant.originSchoolName}  ·  Jalur : ${applicant.registrationPath}  ·  Orang Tua/Wali : ${resolveParentDisplayName(applicant)}`,
    14,
    51,
  );

  autoTable(doc, {
    startY: 56,
    head: [
      [
        'No.',
        'Jenis Seragam',
        'Jumlah',
        'Harga Satuan',
        'Total Harga',
        'Sudah Dibayar',
        'Sisa Pembayaran',
      ],
    ],
    body: [
      ...finance.uniforms.map((u, idx) => [
        String(idx + 1),
        u.fullName,
        `${u.qty} ${u.unit}`,
        formatRupiah(u.unitPrice),
        formatRupiah(u.total),
        formatRupiah(u.paidAmount),
        formatRupiah(u.unpaidAmount),
      ]),
      [
        '',
        'TOTAL PEMBELIAN SERAGAM',
        `${finance.uniformTotalQty} item`,
        '-',
        formatRupiah(finance.uniformTotal),
        formatRupiah(finance.uniformPaid),
        formatRupiah(finance.uniformRemainingDue),
      ],
    ],
    styles: { fontSize: 8, cellPadding: 2.3 },
    headStyles: { fillColor: [16, 42, 86], textColor: 255 },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 52 },
      2: { cellWidth: 20, halign: 'center' },
      3: { cellWidth: 25, halign: 'right' },
      4: { cellWidth: 25, halign: 'right', fontStyle: 'bold' },
      5: { cellWidth: 25, halign: 'right', textColor: [21, 128, 61] },
      6: { cellWidth: 25, halign: 'right', textColor: [185, 28, 28], fontStyle: 'bold' },
    },
    didParseCell(data) {
      if (data.row.index === finance.uniforms.length) {
        data.cell.styles.fillColor = [219, 234, 254];
        data.cell.styles.textColor = [16, 42, 86];
        data.cell.styles.fontStyle = 'bold';
      }
    },
  });

  let y =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 125) + 6;

  autoTable(doc, {
    startY: y,
    body: [
      ['TOTAL TAGIHAN SERAGAM', formatRupiah(finance.uniformTotal)],
      ['SERAGAM SUDAH DIBAYAR', formatRupiah(finance.uniformPaid)],
      ['SISA PEMBAYARAN SERAGAM', formatRupiah(finance.uniformRemainingDue)],
      ['TOTAL TAGIHAN KESELURUHAN SPMB', formatRupiah(finance.totalBill)],
      ['TOTAL SUDAH DIBAYAR KESELURUHAN', formatRupiah(finance.totalPaid)],
      ['STATUS PEMBAYARAN', finance.printPaymentStatus],
    ],
    theme: 'grid',
    styles: { fontSize: 8.3, cellPadding: 2.1 },
    columnStyles: {
      0: { cellWidth: 122, fontStyle: 'bold', textColor: [16, 42, 86], fillColor: [248, 250, 252] },
      1: { cellWidth: 60, halign: 'right', fontStyle: 'bold', textColor: [16, 42, 86] },
    },
  });

  y =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 32) + 10;

  await drawParentAndTreasurerSignatures(
    doc,
    y,
    settings,
    resolveParentDisplayName(applicant),
  );

  doc.save(`Seragam_${applicant.registrationNumber}_${applicant.fullName}.pdf`);
}

export async function downloadPaymentsOverviewPdf(
  items: PaymentsOverviewItem[],
  summary: FinanceRecapSummary | undefined,
  yearCode: string,
  settings: SchoolSettingsData | null,
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const logoPng = await loadLogoDataUrlForPdf(settings?.logoData);

  drawPdfHeader(
    doc,
    'REKAPITULASI PEMBAYARAN & SERAGAM CALON MURID SPMB',
    `Tahun Ajaran: ${yearCode}  |  Jumlah Peserta: ${items.length}  |  Dicetak: ${formatLongDateId()}`,
    settings,
    logoPng,
    297,
  );

  autoTable(doc, {
    startY: 44,
    head: [
      [
        'No.',
        'No. Pendaftaran',
        'Nama Calon Murid',
        'Total SPP',
        'UPP',
        'Biaya Lainnya',
        'Seragam',
        'Total Tagihan',
        'Sudah Dibayar',
        'Belum Dibayar',
        'Status',
      ],
    ],
    body: items.map((item, idx) => [
      String(idx + 1),
      item.registrationNumber,
      item.fullName,
      formatRupiah(item.finance.sppTotal),
      formatRupiah(item.finance.uppAmount),
      formatRupiah(item.finance.otherFeesTotal),
      formatRupiah(item.finance.uniformTotal),
      formatRupiah(item.finance.totalBill),
      formatRupiah(item.finance.totalPaid),
      formatRupiah(item.finance.remainingDue),
      item.finance.printPaymentStatus,
    ]),
    styles: { fontSize: 7.4, cellPadding: 2 },
    headStyles: { fillColor: [16, 42, 86], textColor: 255 },
    alternateRowStyles: { fillColor: [244, 247, 252] },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right', fontStyle: 'bold' },
      8: { halign: 'right', textColor: [21, 128, 61] },
      9: { halign: 'right', textColor: [185, 28, 28], fontStyle: 'bold' },
    },
  });

  let y =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 140) + 6;

  if (summary) {
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(16, 42, 86);
    doc.text(
      `Total Tagihan: ${formatRupiah(summary.totalBillingAll)}   |   Sudah Dibayar: ${formatRupiah(summary.totalPaidConfirmed)}   |   Sisa Tunggakan: ${formatRupiah(summary.totalArrears)}`,
      14,
      y,
    );
    y += 10;
  }

  await drawPrincipalAndTreasurerSignatures(doc, y, settings, 210);
  doc.save(`Rekap_Pembayaran_SPMB_TA_${yearCode.replace('/', '-')}.pdf`);
}

export async function downloadUniformRecapPdf(
  rows: Array<
    Pick<UniformItemSummary, 'fullName' | 'unit' | 'unitPrice'> & {
      totalQty?: number;
      totalAmount?: number;
    }
  >,
  grandQty: number,
  grandAmount: number,
  yearCode: string,
  filterQuery: string,
  settings: SchoolSettingsData | null,
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const logoPng = await loadLogoDataUrlForPdf(settings?.logoData);

  drawPdfHeader(
    doc,
    'REKAPITULASI PEMBELIAN SERAGAM SPMB',
    `Tahun Ajaran: ${yearCode}${filterQuery ? `  |  Filter: ${filterQuery}` : ''}  |  Dicetak: ${formatLongDateId()}`,
    settings,
    logoPng,
  );

  autoTable(doc, {
    startY: 44,
    head: [['No.', 'Jenis Seragam', 'Jumlah Dibeli', 'Harga Satuan', 'Total Nominal']],
    body: [
      ...rows.map((r, idx) => [
        String(idx + 1),
        r.fullName,
        `${r.totalQty ?? 0} ${r.unit}`,
        formatRupiah(r.unitPrice),
        formatRupiah(r.totalAmount ?? 0),
      ]),
      ['', 'TOTAL KESELURUHAN SERAGAM', `${grandQty} item`, '-', formatRupiah(grandAmount)],
    ],
    styles: { fontSize: 9, cellPadding: 2.6 },
    headStyles: { fillColor: [16, 42, 86], textColor: 255 },
    columnStyles: {
      0: { cellWidth: 12, halign: 'center' },
      2: { halign: 'center' },
      3: { halign: 'right' },
      4: { halign: 'right', fontStyle: 'bold' },
    },
    didParseCell(data) {
      if (data.row.index === rows.length) {
        data.cell.styles.fillColor = [219, 234, 254];
        data.cell.styles.textColor = [16, 42, 86];
        data.cell.styles.fontStyle = 'bold';
      }
    },
  });

  const y =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120) + 10;
  await drawPrincipalAndTreasurerSignatures(doc, y, settings, 132);

  doc.save(`Rekap_Pembelian_Seragam_TA_${yearCode.replace('/', '-')}.pdf`);
}

export async function downloadPaymentReceiptPdf(
  applicant: ApplicantDetail,
  settings: SchoolSettingsData | null,
  tx?: PaymentTransactionLike | null,
  options?: { isSimulation?: boolean },
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const logoPng = await loadLogoDataUrlForPdf(settings?.logoData);
  const feeConfig = resolveFeeConfig(settings?.feeConfig);
  const finance =
    applicant.finance ||
    computeApplicantFinance(
      applicant,
      applicant.paymentRecord || null,
      applicant.paymentTransactions || [],
      feeConfig,
    );
  const treasurer = resolveTreasurerIdentity(settings);
  const isSim = Boolean(options?.isSimulation || tx?.isSimulation);

  const trxNo =
    tx?.transactionNumber ||
    (tx?.id ? `TRX-${String(tx.id).padStart(4, '0')}` : `TRX-${applicant.registrationNumber}`);
  const receiptNo =
    tx?.receiptNumber ||
    applicant.initialPaymentReceiptNumber ||
    `KWT-${applicant.registrationNumber}`;
  const payDate =
    tx?.paymentDate ||
    applicant.initialPaymentDate ||
    new Date().toISOString().slice(0, 10);
  const payMethod =
    tx?.paymentMethod || applicant.initialPaymentMethod || 'Tunai di Sekolah';
  const payAmount = tx ? tx.amount : finance.totalPaid;
  const rawTxVerifier = tx?.verifierName?.trim() || '';
  const hasValidTxVerifier =
    Boolean(rawTxVerifier) && !/thomas\s*anggian/i.test(rawTxVerifier);
  const rawInitialVerifier = applicant.initialPaymentVerifierName?.trim() || '';
  const hasValidInitialVerifier =
    !tx && Boolean(rawInitialVerifier) && !/thomas\s*anggian/i.test(rawInitialVerifier);

  const verifier = hasValidTxVerifier
    ? rawTxVerifier
    : hasValidInitialVerifier
      ? rawInitialVerifier
      : treasurer.name;
  const verifierNiy = hasValidTxVerifier
    ? (tx?.verifierNiy?.trim() && tx.verifierNiy.trim() !== '-' ? tx.verifierNiy.trim() : null)
    : hasValidInitialVerifier
      ? null
      : treasurer.niy;
  const verifierDisplay = verifierNiy ? `${verifier} (NIY. ${verifierNiy})` : verifier;

  drawPdfHeader(
    doc,
    `${isSim ? '[SIMULASI] ' : ''}KUITANSI RESMI PEMBAYARAN SPMB`,
    `No. Transaksi: ${trxNo}  |  Nomor Kuitansi: ${receiptNo}  |  Tanggal: ${payDate}${isSim ? '  |  DATA UJI COBA' : ''}`,
    settings,
    logoPng,
  );

  doc.setDrawColor(16, 42, 86);
  doc.setLineWidth(0.4);
  doc.roundedRect(14, 44, 182, 64, 3, 3);

  const lines: Array<[string, string]> = [
    ['Telah Terima Dari', `${applicant.fullName} (Orang Tua/Wali: ${resolveParentDisplayName(applicant)})`],
    ['Nomor Pendaftaran', `${applicant.registrationNumber} · Tahun Ajaran ${applicant.academicYear?.code || '-'}`],
    ['Asal Sekolah', applicant.originSchoolName],
    ['Metode Pembayaran', `${payMethod} · Status: ${tx ? tx.status : finance.printPaymentStatus}`],
    ['Keterangan', tx?.notes || 'Pembayaran Biaya Pendidikan / Biaya Lainnya / Seragam SPMB'],
    ['Petugas Penerima', verifierDisplay],
  ];

  let y = 51;
  doc.setFontSize(8.8);
  for (const [label, val] of lines) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text(label, 19, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const wrapped = doc.splitTextToSize(`: ${val}`, 120);
    doc.text(wrapped, 72, y);
    y += Math.max(5.8, wrapped.length * 4.3);
  }

  // Component Allocation Table inside Receipt
  const txAllocations = tx ? resolveTransactionAllocations(tx) : [];
  const lineItemByKey = new Map(finance.lineItems.map((li) => [li.componentKey, li]));
  const allocationRows: Array<[string, string, string, string]> =
    txAllocations.length > 0
      ? txAllocations.map((alloc, idx) => {
          const li = lineItemByKey.get(alloc.componentKey);
          return [
            String(idx + 1),
            alloc.componentName,
            li ? `Sisa akhir: ${formatRupiah(li.unpaidAmount)} (${li.status})` : '-',
            formatRupiah(alloc.amount),
          ];
        })
      : tx
        ? [
            [
              '1',
              formatTransactionAllocationSummary(tx),
              tx.notes || 'Alokasi pembayaran SPMB',
              formatRupiah(tx.amount),
            ],
          ]
        : finance.lineItems
            .filter((li) => li.paidAmount > 0)
            .map((li, idx) => [
              String(idx + 1),
              li.name,
              `Tagihan ${formatRupiah(li.totalBill)} · Sisa ${formatRupiah(li.unpaidAmount)} (${li.status})`,
              formatRupiah(li.paidAmount),
            ]);

  let currentY = 113;
  if (allocationRows.length > 0) {
    autoTable(doc, {
      startY: currentY,
      head: [['No.', 'Komponen Pembayaran', 'Keterangan / Status Komponen', 'Nominal Dibayar']],
      body: allocationRows,
      styles: { fontSize: 7.8, cellPadding: 2 },
      headStyles: { fillColor: [16, 42, 86], textColor: 255 },
      columnStyles: {
        0: { cellWidth: 10, halign: 'center' },
        1: { cellWidth: 62, fontStyle: 'bold' },
        3: { cellWidth: 34, halign: 'right', fontStyle: 'bold' },
      },
    });
    currentY =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 150) +
      5;
  }

  if (currentY > 225) {
    doc.addPage();
    currentY = 24;
  }

  doc.setFillColor(219, 234, 254);
  doc.roundedRect(14, currentY, 182, 22, 2.5, 2.5, 'F');
  doc.setTextColor(16, 42, 86);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text('JUMLAH PEMBAYARAN DITERIMA:', 20, currentY + 9);
  doc.setFontSize(14);
  doc.text(formatRupiah(payAmount), 190, currentY + 11, { align: 'right' });
  doc.setFontSize(8.3);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Total Tagihan: ${formatRupiah(finance.totalBill)}  ·  Sudah Dibayar: ${formatRupiah(finance.totalPaid)}  ·  Sisa Tunggakan: ${formatRupiah(finance.remainingDue)}`,
    20,
    currentY + 17.5,
  );

  await drawParentAndTreasurerSignatures(
    doc,
    currentY + 32,
    settings,
    resolveParentDisplayName(applicant),
    132,
    'Orang Tua/Wali Murid',
    {
      treasurerNameOverride: treasurer.name,
      treasurerNiyOverride: treasurer.niy,
    },
  );

  doc.save(
    `${isSim ? 'SIMULASI_' : ''}Kuitansi_${trxNo}_${applicant.fullName}.pdf`,
  );
}
