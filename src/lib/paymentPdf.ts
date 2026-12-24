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
  type ComputedApplicantFinance,
} from './finance.ts';
import type { PaymentDriveDocKind } from './googleWorkspaceTypes.ts';
import { loadLogoDataUrlForPdf } from './logoAsset.ts';
import {
  computeStampPdfPlacement,
  getJsPdfImageFormat,
  loadImageDimensions,
  prepareImageForSharpRender,
  resolveActiveSignatureAssets,
  resolveEffectivePrincipalStamp,
  resolveEffectiveSecretaryStamp,
  resolveEffectiveTreasurerStamp,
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
  opacity = 1,
  mode: 'signature' | 'stamp' = 'signature',
) {
  if (!dataUrl) return;
  const renderUrl = (await prepareImageForSharpRender(dataUrl, mode)) || dataUrl;
  const dims = await loadImageDimensions(renderUrl);
  let drawW = maxW;
  let drawH = maxH;
  if (dims && dims.width > 0 && dims.height > 0) {
    const ratio = Math.min(maxW / dims.width, maxH / dims.height);
    drawW = dims.width * ratio;
    drawH = dims.height * ratio;
  }
  try {
    const docAny = doc as unknown as {
      GState?: new (opts: { opacity?: number }) => unknown;
      setGState?: (state: unknown) => void;
      saveGraphicsState?: () => void;
      restoreGraphicsState?: () => void;
    };
    const applyOpacity =
      opacity < 0.985 &&
      typeof docAny.GState === 'function' &&
      typeof docAny.setGState === 'function' &&
      typeof docAny.saveGraphicsState === 'function' &&
      typeof docAny.restoreGraphicsState === 'function';
    if (applyOpacity) {
      docAny.saveGraphicsState!();
      docAny.setGState!(new docAny.GState!({ opacity }));
    }
    doc.addImage(
      renderUrl,
      getJsPdfImageFormat(renderUrl),
      centerX - drawW / 2,
      topY + (maxH - drawH) / 2,
      drawW,
      drawH,
      undefined,
      'NONE',
    );
    if (applyOpacity) {
      docAny.restoreGraphicsState!();
    }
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
    leftX?: number;
    allowOfficialStamp?: boolean;
    underlineNames?: boolean;
  },
) {
  const treasurer = resolveTreasurerIdentity(settings);
  const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
  const leftX = options?.leftX ?? 14;
  const allowStamp = options?.allowOfficialStamp !== false;
  const sigName = options?.treasurerNameOverride?.trim() || treasurer.name;
  const sigNiy =
    options?.treasurerNameOverride !== undefined
      ? (options.treasurerNiyOverride?.trim() && options.treasurerNiyOverride.trim() !== '-'
          ? options.treasurerNiyOverride.trim()
          : null)
      : treasurer.niy;
  const printDate = formatLongDateId();

  let y = startY;
  if (y > 236) {
    doc.addPage();
    y = 20;
  }

  const treasurerStampData = allowStamp
    ? resolveEffectiveTreasurerStamp(settings?.signatureAssets)
    : null;
  const rawStampPlacement = treasurerStampData
    ? computeStampPdfPlacement(activeSig.officialStampConfig, rightX, y + 5.5)
    : null;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const safeStampTopY = rawStampPlacement ? Math.max(y + 5.5, rawStampPlacement.topY) : y + 5.5;
  const safeStampCenterX = rawStampPlacement
    ? Math.max(
        11 + rawStampPlacement.sizeMm / 2,
        Math.min(rawStampPlacement.centerX, pageWidth - 11 - rawStampPlacement.sizeMm / 2),
      )
    : rightX;
  const sigZoneBottomY = rawStampPlacement
    ? Math.max(y + 25.5, safeStampTopY + rawStampPlacement.sizeMm + 2)
    : y + 25.5;

  let drawY = y;
  if (sigZoneBottomY + 12 > pageHeight - 14) {
    doc.addPage();
    drawY = 20;
  }
  const yShift = drawY - y;

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text('Mengetahui,', leftX, drawY);
  doc.text(`Metro, ${printDate}`, rightX, drawY);
  doc.setTextColor(16, 42, 86);
  doc.setFont('helvetica', 'bold');
  doc.text(leftLabel, leftX, drawY + 4.5);
  doc.text('Bendahara Sekolah', rightX, drawY + 4.5);

  if (rawStampPlacement && treasurerStampData) {
    await drawProportionalSigAsset(
      doc,
      treasurerStampData,
      safeStampCenterX,
      safeStampTopY + yShift,
      rawStampPlacement.sizeMm,
      rawStampPlacement.sizeMm,
      rawStampPlacement.opacity,
      'stamp',
    );
  }
  if (activeSig.treasurerSignatureData) {
    const sigCenterX =
      activeSig.officialStampConfig.positionPreset === 'LEFT_OVERLAP' && treasurerStampData
        ? rightX + 24
        : rightX + 20;
    await drawProportionalSigAsset(
      doc,
      activeSig.treasurerSignatureData,
      sigCenterX,
      drawY + 6,
      46,
      19,
      1,
      'signature',
    );
  }

  const nameY = Math.max(drawY + 27, sigZoneBottomY + yShift + 2.5);
  doc.setTextColor(15, 23, 42);
  if (options?.manualBlankLeftSignature) {
    doc.setFont('helvetica', 'normal');
    doc.text('(........................................)', leftX, nameY);
  } else {
    doc.setFont('helvetica', 'bold');
    const pText = parentName || 'Orang Tua/Wali Murid';
    doc.text(pText, leftX, nameY);
    if (options?.underlineNames) {
      const pW = doc.getTextWidth(pText);
      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.25);
      doc.line(leftX, nameY + 0.8, leftX + pW, nameY + 0.8);
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.text(sigName, rightX, nameY);
  if (options?.underlineNames) {
    const sW = doc.getTextWidth(sigName);
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.25);
    doc.line(rightX, nameY + 0.8, rightX + sW, nameY + 0.8);
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  if (sigNiy) {
    doc.text(`NIY. ${sigNiy}`, rightX, nameY + 4.8);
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

  const principalStampData = resolveEffectivePrincipalStamp(settings?.signatureAssets);
  const secretaryStampData = resolveEffectiveSecretaryStamp(settings?.signatureAssets);
  if (principalStampData) {
    const stampPlacement = computeStampPdfPlacement(
      activeSig.officialStampConfig,
      14,
      y + 6,
    );
    await drawProportionalSigAsset(
      doc,
      principalStampData,
      stampPlacement.centerX,
      stampPlacement.topY,
      stampPlacement.sizeMm,
      stampPlacement.sizeMm,
      stampPlacement.opacity,
      'stamp',
    );
  }
  if (activeSig.principalSignatureData) {
    await drawProportionalSigAsset(doc, activeSig.principalSignatureData, 32, y + 7, 36, 16, 1, 'signature');
  }
  if (secretaryStampData) {
    await drawProportionalSigAsset(doc, secretaryStampData, rightX + 4, y + 6, 20, 20, 0.96, 'stamp');
  }
  if (activeSig.secretarySignatureData) {
    await drawProportionalSigAsset(doc, activeSig.secretarySignatureData, rightX + 18, y + 7, 36, 16, 1, 'signature');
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

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  let y = startY;
  if (y > pageHeight - 44) {
    doc.addPage();
    y = 22;
  }

  const treasurerStampData = resolveEffectiveTreasurerStamp(settings?.signatureAssets);
  const rawStampPlacement = treasurerStampData
    ? computeStampPdfPlacement(activeSig.officialStampConfig, rightX, y + 6)
    : null;
  const safeStampTopY = rawStampPlacement ? Math.max(y + 6, rawStampPlacement.topY) : y + 6;
  const safeStampCenterX = rawStampPlacement
    ? Math.max(
        11 + rawStampPlacement.sizeMm / 2,
        Math.min(rawStampPlacement.centerX, pageWidth - 11 - rawStampPlacement.sizeMm / 2),
      )
    : rightX;
  const sigZoneBottomY = rawStampPlacement
    ? Math.max(y + 26, safeStampTopY + rawStampPlacement.sizeMm + 2)
    : y + 26;

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text('Mengetahui,', 14, y);
  doc.text(`Metro, ${printDate}`, rightX, y);
  doc.text(`Kepala ${schoolName}`, 14, y + 5);
  doc.text('Bendahara Sekolah', rightX, y + 5);

  if (activeSig.principalSignatureData) {
    await drawProportionalSigAsset(doc, activeSig.principalSignatureData, 32, y + 7, 36, 16, 1, 'signature');
  }
  if (rawStampPlacement && treasurerStampData) {
    await drawProportionalSigAsset(
      doc,
      treasurerStampData,
      safeStampCenterX,
      safeStampTopY,
      rawStampPlacement.sizeMm,
      rawStampPlacement.sizeMm,
      rawStampPlacement.opacity,
      'stamp',
    );
  }
  if (activeSig.treasurerSignatureData) {
    const sigCenterX =
      activeSig.officialStampConfig.positionPreset === 'LEFT_OVERLAP' && treasurerStampData
        ? rightX + 24
        : rightX + 20;
    await drawProportionalSigAsset(
      doc,
      activeSig.treasurerSignatureData,
      sigCenterX,
      y + 6.5,
      46,
      19,
      1,
      'signature',
    );
  }

  const nameY = Math.max(y + 27, sigZoneBottomY + 2.5);
  doc.setFont('helvetica', 'bold');
  doc.text(settings?.principalName || 'Kepala SMP Xaverius Metro', 14, nameY);
  doc.text(treasurer.name, rightX, nameY);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  if (
    settings?.principalNip &&
    settings.principalNip.trim() &&
    settings.principalNip.trim() !== '-'
  ) {
    doc.text(`NIY. ${settings.principalNip.trim()}`, 14, nameY + 5);
  }
  if (treasurer.niy) {
    doc.text(`NIY. ${treasurer.niy}`, rightX, nameY + 5);
  }
}

void drawPrincipalAndSecretarySignatures;

export async function buildApplicantPaymentPdfDoc(
  applicant: ApplicantDetail,
  settings: SchoolSettingsData | null,
  options?: { isSimulation?: boolean; scope?: 'ALL' | 'EDUCATION_ONLY' },
): Promise<{ doc: jsPDF; fileName: string; finance: ComputedApplicantFinance }> {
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

  const isSim = Boolean(options?.isSimulation);
  const scope = options?.scope === 'EDUCATION_ONLY' ? 'EDUCATION_ONLY' : 'ALL';
  const simPrefix = isSim ? '[SIMULASI] ' : '';
  const marginX = 11;
  const contentW = 188; // 210mm - 2 * 11mm
  const schoolName = settings?.schoolName || 'SMP Xaverius Metro';
  const address =
    settings?.address || 'Jl. Jenderal Sudirman No. 12, Metro Pusat, Kota Metro';
  const phone = settings?.phone || '(0725) 41234';
  const email = settings?.email || 'spmb@smpxaveriusmetro.sch.id';
  const parentName = resolveParentDisplayName(applicant);

  // 1. Letterhead (matches Cetak Dokumen rounded navy box at 11mm margins)
  let y = 11;
  doc.setFillColor(16, 42, 86);
  doc.roundedRect(marginX, y, contentW, 18.5, 2.2, 2.2, 'F');

  let textStartX = marginX + 4.5;
  if (logoPng) {
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(marginX + 4, y + 2.75, 13, 13, 2, 2, 'F');
    doc.addImage(logoPng, 'PNG', marginX + 5, y + 3.75, 11, 11);
    textStartX = marginX + 20.5;
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(schoolName.toUpperCase(), textStartX, y + 8.5);
  doc.setTextColor(219, 234, 254);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.text(
    `${address} · Telp: ${phone} · Email: ${email}`,
    textStartX,
    y + 13.8,
  );
  y += 22.5;

  // 2. Document Title & Subtitle + 2px bottom border (matches .doc-heading)
  doc.setTextColor(16, 42, 86);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(
    scope === 'EDUCATION_ONLY'
      ? `${simPrefix}RINCIAN BIAYA PENDIDIKAN & DANA SISWA SPMB`
      : `${simPrefix}RINCIAN BIAYA PENDIDIKAN & PEMBELIAN SERAGAM SPMB`,
    marginX,
    y,
  );
  y += 4;
  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.text(
    `No. Pendaftaran: ${applicant.registrationNumber}  ·  Tahun Ajaran: ${applicant.academicYear?.code || '-'}  ·  Tanggal Cetak: ${formatLongDateId()}${isSim ? '  ·  MODE UJI COBA' : ''}`,
    marginX,
    y,
  );
  y += 2;
  doc.setDrawColor(16, 42, 86);
  doc.setLineWidth(0.55);
  doc.line(marginX, y, marginX + contentW, y);
  y += 3.5;

  // 3. Simulation Notice Banner (only when isSimulation)
  if (isSim) {
    doc.setFillColor(254, 243, 199);
    doc.setDrawColor(217, 119, 6);
    doc.setLineWidth(0.35);
    doc.roundedRect(marginX, y, contentW, 7.5, 1.5, 1.5, 'FD');
    doc.setTextColor(146, 64, 14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.text(
      'MODE UJI COBA / SIMULASI PEMBAYARAN — DOKUMEN INI BUKAN BUKTI TRANSAKSI RESMI',
      marginX + contentW / 2,
      y + 4.9,
      { align: 'center' },
    );
    y += 10.5;
  }

  // 4. Two-column Bordered Identity Grid (matches .identity-grid)
  const idRows: Array<[[string, string], [string, string]]> = [
    [
      ['No. Pendaftaran', applicant.registrationNumber],
      ['Tahun Ajaran', applicant.academicYear?.code || '-'],
    ],
    [
      ['Nama Calon Murid', applicant.fullName],
      ['Asal Sekolah', applicant.originSchoolName || '-'],
    ],
    [
      ['Orang Tua / Wali', parentName],
      ['Jalur Pendaftaran', applicant.registrationPath || '-'],
    ],
  ];
  const gridHeight = 16.5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.28);
  doc.roundedRect(marginX, y, contentW, gridHeight, 1.6, 1.6, 'FD');

  idRows.forEach((pair, rIdx) => {
    const rowY = y + 4.5 + rIdx * 4.8;
    const drawPair = (item: [string, string], colX: number, maxValW: number) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(71, 85, 105);
      doc.text(item[0], colX, rowY);
      doc.setTextColor(15, 23, 42);
      const valText = `: ${item[1]}`;
      const clipped = doc.splitTextToSize(valText, maxValW)[0] || valText;
      doc.text(clipped, colX + 30, rowY);
    };
    drawPair(pair[0], marginX + 3.5, 58);
    drawPair(pair[1], marginX + 97, 58);
  });
  y += gridHeight + 3.5;

  // 5. Breakdown Table (6 columns spanning exact 188mm width with colSpan=6 section headers)
  const sectionA = finance.lineItems.filter((li) => li.section === 'A');
  const sectionB = finance.lineItems.filter((li) => li.section === 'B');
  const sectionC = finance.lineItems.filter((li) => li.section === 'C');

  const toRow = (
    li: (typeof finance.lineItems)[number],
  ): [string, string, string, string, string, string] => [
    String(li.no),
    li.name,
    li.detail,
    formatRupiah(li.totalBill),
    formatRupiah(li.paidAmount),
    formatRupiah(li.unpaidAmount),
  ];

  const makeSectionHeaderRow = (label: string) => [
    {
      content: label,
      colSpan: 6,
      styles: {
        fillColor: [219, 234, 254] as [number, number, number],
        textColor: [16, 42, 86] as [number, number, number],
        fontStyle: 'bold' as const,
        halign: 'left' as const,
        fontSize: 7.4,
      },
    },
  ];

  const tableBody = [
    makeSectionHeaderRow('A. RINCIAN BIAYA PENDIDIKAN (SPP, KOMPUTER & UPP)'),
    ...sectionA.map(toRow),
    makeSectionHeaderRow('B. DANA SISWA'),
    ...sectionB.map(toRow),
    ...(scope === 'ALL'
      ? [makeSectionHeaderRow('C. PEMBELIAN SERAGAM SEKOLAH'), ...sectionC.map(toRow)]
      : []),
  ];

  autoTable(doc, {
    startY: y,
    margin: { top: 11, left: marginX, right: marginX, bottom: 16 },
    head: [
      [
        'No.',
        'Komponen Biaya / Jenis Pembayaran',
        'Rincian / Keterangan',
        'Total Tagihan',
        'Sudah Dibayar',
        'Belum Dibayar (Sisa Tagihan)',
      ],
    ],
    body: tableBody,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.2,
      cellPadding: { top: 1.5, right: 2, bottom: 1.5, left: 2 },
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      textColor: [15, 23, 42],
    },
    headStyles: {
      fillColor: [16, 42, 86],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.3,
    },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: 50, fontStyle: 'bold' },
      2: { cellWidth: 51 },
      3: { cellWidth: 26, halign: 'right', fontStyle: 'bold' },
      4: { cellWidth: 26, halign: 'right', textColor: [21, 128, 61], fontStyle: 'bold' },
      5: { cellWidth: 26, halign: 'right', textColor: [185, 28, 28], fontStyle: 'bold' },
    },
  });

  y =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 150) + 4;
  if (y > 246) {
    doc.addPage();
    y = 14;
  }

  const eduOnlyTotal = finance.educationTotal + finance.otherFeesTotal;
  const eduOnlyPaid = [...sectionA, ...sectionB].reduce((s, li) => s + li.paidAmount, 0);
  const eduOnlyRemaining = Math.max(0, eduOnlyTotal - eduOnlyPaid);
  const eduOnlyStatus: 'LUNAS' | 'BELUM LUNAS' | 'BELUM ADA PEMBAYARAN' =
    eduOnlyTotal > 0 && eduOnlyRemaining <= 0
      ? 'LUNAS'
      : eduOnlyPaid > 0
        ? 'BELUM LUNAS'
        : 'BELUM ADA PEMBAYARAN';

  const summaryTotalBill = scope === 'EDUCATION_ONLY' ? eduOnlyTotal : finance.totalBill;
  const summaryTotalPaid = scope === 'EDUCATION_ONLY' ? eduOnlyPaid : finance.totalPaid;
  const summaryRemainingDue = scope === 'EDUCATION_ONLY' ? eduOnlyRemaining : finance.remainingDue;
  const summaryStatus = scope === 'EDUCATION_ONLY' ? eduOnlyStatus : finance.printPaymentStatus;

  // 6. Summary Box (bordered #102A56 box matching .summary-box with colored status pill)
  const summaryStartY = y;
  autoTable(doc, {
    startY: summaryStartY,
    margin: { top: 11, left: marginX, right: marginX, bottom: 16 },
    body: [
      [
        scope === 'EDUCATION_ONLY'
          ? 'TOTAL BIAYA PENDIDIKAN & DANA SISWA'
          : 'TOTAL KESELURUHAN TAGIHAN',
        formatRupiah(summaryTotalBill),
      ],
      ['TOTAL SUDAH DIBAYAR', formatRupiah(summaryTotalPaid)],
      ['TOTAL SISA PEMBAYARAN / TUNGGAKAN', formatRupiah(summaryRemainingDue)],
      ['STATUS PEMBAYARAN', summaryStatus],
    ],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.8,
      cellPadding: { top: 1.8, right: 3, bottom: 1.8, left: 3 },
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: {
        cellWidth: 122,
        fontStyle: 'bold',
        textColor: [16, 42, 86],
        fillColor: [248, 250, 252],
      },
      1: {
        cellWidth: 66,
        halign: 'right',
        fontStyle: 'bold',
        textColor: [16, 42, 86],
        fillColor: [255, 255, 255],
      },
    },
    didParseCell(data) {
      if (data.column.index === 1) {
        if (data.row.index === 1) {
          data.cell.styles.textColor = [21, 128, 61];
        } else if (data.row.index === 2) {
          data.cell.styles.textColor = [185, 28, 28];
        } else if (data.row.index === 3) {
          data.cell.styles.textColor = [255, 255, 255]; // painted cleanly as badge pill in didDrawCell
        }
      }
    },
    didDrawCell(data) {
      if (data.row.index === 3 && data.column.index === 1) {
        const status = summaryStatus;
        const badgeBg: [number, number, number] =
          status === 'LUNAS'
            ? [220, 252, 231]
            : status === 'BELUM LUNAS'
              ? [254, 243, 199]
              : [254, 226, 226];
        const badgeFg: [number, number, number] =
          status === 'LUNAS'
            ? [22, 101, 52]
            : status === 'BELUM LUNAS'
              ? [146, 64, 14]
              : [153, 27, 27];
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.4);
        const textW = doc.getTextWidth(status);
        const pillW = textW + 6;
        const pillH = 4.6;
        const pillX = data.cell.x + data.cell.width - 3 - pillW;
        const pillY = data.cell.y + (data.cell.height - pillH) / 2;
        doc.setFillColor(...badgeBg);
        doc.roundedRect(pillX, pillY, pillW, pillH, 1, 1, 'F');
        doc.setTextColor(...badgeFg);
        doc.text(status, pillX + pillW / 2, pillY + 3.3, { align: 'center' });
      }
    },
  });

  const summaryEndY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 28;
  doc.setDrawColor(16, 42, 86);
  doc.setLineWidth(0.42);
  doc.roundedRect(marginX, summaryStartY, contentW, summaryEndY - summaryStartY, 1.4, 1.4);
  y = summaryEndY + 4.5;

  // 7. Payment Transaction History Table (matching .sub-heading & dark header)
  const txs = applicant.paymentTransactions || [];
  if (txs.length > 0 || finance.initialPaidConfirmed > 0) {
    if (y > 246) {
      doc.addPage();
      y = 14;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(16, 42, 86);
    doc.text('Riwayat Pembayaran Tercatat', marginX, y);
    y += 2;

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
      const trxNo =
        tx.transactionNumber || (tx.id ? `TRX-${String(tx.id).padStart(4, '0')}` : '-');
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
      margin: { top: 11, left: marginX, right: marginX, bottom: 16 },
      head: [
        [
          'No. Transaksi',
          'Tanggal',
          'Metode',
          'Alokasi Komponen & Keterangan',
          'Nominal',
          'Status',
        ],
      ],
      body: txRows,
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 7,
        cellPadding: { top: 1.5, right: 2, bottom: 1.5, left: 2 },
        lineColor: [203, 213, 225],
        lineWidth: 0.2,
      },
      headStyles: { fillColor: [16, 42, 86], textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 28 },
        1: { cellWidth: 21 },
        2: { cellWidth: 25 },
        3: { cellWidth: 64 },
        4: { cellWidth: 26, halign: 'right', fontStyle: 'bold' },
        5: { cellWidth: 24, halign: 'center' },
      },
    });
    y =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 20) +
      6.5;
  } else {
    y += 3;
  }

  // 8. 2-Column Signature Block with Configured School Stamp (suppressed in Simulation)
  await drawParentAndTreasurerSignatures(
    doc,
    y,
    settings,
    parentName,
    114,
    'Orang Tua/Wali Murid',
    {
      manualBlankLeftSignature: true,
      leftX: marginX + 2,
      allowOfficialStamp: !isSim,
      underlineNames: true,
    },
  );

  // 9. Consistent Page Footer & Numbering ("Halaman X dari Y")
  const totalPages = doc.getNumberOfPages();
  const printedLabel = `${schoolName} · SPMB TA ${applicant.academicYear?.code || '-'} · ${applicant.registrationNumber}`;
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(marginX, 283.5, marginX + contentW, 283.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(printedLabel, marginX, 287.5);
    doc.text(`Halaman ${p} dari ${totalPages}`, marginX + contentW, 287.5, {
      align: 'right',
    });
  }

  const fileName =
    scope === 'EDUCATION_ONLY'
      ? `${isSim ? 'SIMULASI_' : ''}Rincian_Biaya_Pendidikan_${applicant.registrationNumber}_${applicant.fullName}.pdf`
      : `${isSim ? 'SIMULASI_' : ''}Rincian_Biaya_${applicant.registrationNumber}_${applicant.fullName}.pdf`;
  return { doc, fileName, finance };
}

export async function downloadApplicantPaymentPdf(
  applicant: ApplicantDetail,
  settings: SchoolSettingsData | null,
  options?: { isSimulation?: boolean; scope?: 'ALL' | 'EDUCATION_ONLY' },
) {
  const { doc, fileName } = await buildApplicantPaymentPdfDoc(applicant, settings, options);
  doc.save(fileName);
}

export async function buildApplicantUniformPdfDoc(
  applicant: ApplicantDetail,
  settings: SchoolSettingsData | null,
  options?: { isSimulation?: boolean },
): Promise<{ doc: jsPDF; fileName: string; finance: ComputedApplicantFinance }> {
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
    132,
    'Orang Tua/Wali Murid',
    { allowOfficialStamp: !options?.isSimulation },
  );

  const fileName = `${options?.isSimulation ? 'SIMULASI_' : ''}Seragam_${applicant.registrationNumber}_${applicant.fullName}.pdf`;
  return { doc, fileName, finance };
}

export async function downloadApplicantUniformPdf(
  applicant: ApplicantDetail,
  settings: SchoolSettingsData | null,
  options?: { isSimulation?: boolean },
) {
  const { doc, fileName } = await buildApplicantUniformPdfDoc(applicant, settings, options);
  doc.save(fileName);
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
        'Dana Siswa',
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

export async function buildPaymentReceiptPdfDoc(
  applicant: ApplicantDetail,
  settings: SchoolSettingsData | null,
  tx?: PaymentTransactionLike | null,
  options?: { isSimulation?: boolean },
): Promise<{ doc: jsPDF; fileName: string; finance: ComputedApplicantFinance }> {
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
    ['Keterangan', tx?.notes || 'Pembayaran Biaya Pendidikan / Dana Siswa / Seragam SPMB'],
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
      allowOfficialStamp: !isSim,
    },
  );

  const fileName = `${isSim ? 'SIMULASI_' : ''}Kuitansi_${trxNo}_${applicant.fullName}.pdf`;
  return { doc, fileName, finance };
}

export async function downloadPaymentReceiptPdf(
  applicant: ApplicantDetail,
  settings: SchoolSettingsData | null,
  tx?: PaymentTransactionLike | null,
  options?: { isSimulation?: boolean },
) {
  const { doc, fileName } = await buildPaymentReceiptPdfDoc(applicant, settings, tx, options);
  doc.save(fileName);
}

export async function generatePaymentPdfAssetForDrive(
  applicant: ApplicantDetail,
  settings: SchoolSettingsData | null,
  docKind: Exclude<PaymentDriveDocKind, 'BUKTI_BAYAR_AWAL'>,
  tx?: PaymentTransactionLike | null,
): Promise<{
  base64Data: string;
  fileName: string;
  documentDate: string;
  billingSnapshotSummary: Record<string, unknown>;
}> {
  let built: { doc: jsPDF; fileName: string; finance: ComputedApplicantFinance };
  if (docKind === 'RINCIAN_BIAYA_PENDIDIKAN') {
    built = await buildApplicantPaymentPdfDoc(applicant, settings, {
      isSimulation: false,
      scope: 'EDUCATION_ONLY',
    });
  } else if (docKind === 'RINCIAN_BIAYA_SERAGAM') {
    built = await buildApplicantUniformPdfDoc(applicant, settings, {
      isSimulation: false,
    });
  } else if (docKind === 'KUITANSI_PEMBAYARAN') {
    built = await buildPaymentReceiptPdfDoc(applicant, settings, tx, {
      isSimulation: false,
    });
  } else {
    built = await buildApplicantPaymentPdfDoc(applicant, settings, {
      isSimulation: false,
      scope: 'ALL',
    });
  }

  const dataUri = built.doc.output('datauristring');
  const base64Data = dataUri.includes(',') ? dataUri.split(',')[1] : dataUri;
  const documentDate = new Date().toISOString().slice(0, 10);

  return {
    base64Data,
    fileName: built.fileName,
    documentDate,
    billingSnapshotSummary: {
      docKind,
      educationTotal: built.finance.educationTotal,
      otherFeesTotal: built.finance.otherFeesTotal,
      uniformTotal: built.finance.uniformTotal,
      totalBill: built.finance.totalBill,
      totalPaid: built.finance.totalPaid,
      remainingDue: built.finance.remainingDue,
      printPaymentStatus: built.finance.printPaymentStatus,
    },
  };
}
