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
import { OFFICIAL_LOGO_URL } from './logoAsset.ts';
import { resolveActiveSignatureAssets } from './signatureAssets.ts';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeLogoSrc(logoData?: string | null): string {
  const trimmed = (logoData || '').trim();
  if (trimmed.startsWith('data:image/')) {
    return trimmed;
  }
  return OFFICIAL_LOGO_URL;
}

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

function resolvePrincipalIdentity(settings: SchoolSettingsData | null): {
  name: string;
  niy: string | null;
} {
  const name = settings?.principalName?.trim() || 'Kepala SMP Xaverius Metro';
  const rawNiy = settings?.principalNip?.trim();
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

function buildBaseDocumentShell(options: {
  title: string;
  orientation: 'portrait' | 'landscape';
  settings: SchoolSettingsData | null;
  docTitle: string;
  docSubtitle: string;
  bodyHtml: string;
}): string {
  const schoolName = options.settings?.schoolName || 'SMP Xaverius Metro';
  const address =
    options.settings?.address || 'Jl. Jenderal Sudirman No. 12, Metro Pusat, Kota Metro';
  const phone = options.settings?.phone || '(0725) 41234';
  const email = options.settings?.email || 'spmb@smpxaveriusmetro.sch.id';
  const logoSrc = safeLogoSrc(options.settings?.logoData);

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(options.title)}</title>
  <style>
    @page {
      size: A4 ${options.orientation};
      margin: 11mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    body {
      margin: 0;
      padding: 14px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0F172A;
      background: #FFFFFF;
      font-size: 11px;
      line-height: 1.42;
    }
    @media print {
      body {
        padding: 0;
      }
    }
    .letterhead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      background: #102A56;
      color: #FFFFFF;
      padding: 12px 16px;
      border-radius: 8px;
      margin-bottom: 14px;
    }
    .letterhead-left {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .logo-box {
      width: 48px;
      height: 48px;
      border-radius: 8px;
      background: #FFFFFF;
      padding: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .logo-box img {
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    .school-title {
      font-size: 15px;
      font-weight: 800;
      letter-spacing: 0.02em;
      margin: 0;
    }
    .school-meta {
      font-size: 9.5px;
      color: #DBEAFE;
      margin: 2px 0 0;
    }
    .doc-heading {
      border-bottom: 2px solid #102A56;
      padding-bottom: 6px;
      margin-bottom: 10px;
    }
    .doc-heading h1 {
      margin: 0;
      font-size: 13.5px;
      font-weight: 800;
      color: #102A56;
      letter-spacing: 0.02em;
    }
    .doc-heading p {
      margin: 2px 0 0;
      font-size: 10px;
      color: #475569;
    }
    .identity-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 5px 16px;
      background: #F8FAFC;
      border: 1px solid #CBD5E1;
      border-radius: 6px;
      padding: 9px 12px;
      margin-bottom: 12px;
      font-size: 10.5px;
    }
    .identity-row {
      display: flex;
      gap: 6px;
    }
    .identity-label {
      color: #475569;
      min-width: 112px;
      font-weight: 600;
    }
    .identity-val {
      color: #0F172A;
      font-weight: 700;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
      font-size: 10px;
    }
    th, td {
      border: 1px solid #CBD5E1;
      padding: 5px 7px;
      vertical-align: middle;
    }
    thead th {
      background: #102A56;
      color: #FFFFFF;
      font-weight: 700;
      text-align: left;
    }
    .section-row td {
      background: #DBEAFE;
      color: #102A56;
      font-weight: 800;
      font-size: 10px;
    }
    .total-row td {
      background: #EFF6FF;
      color: #102A56;
      font-weight: 800;
    }
    .num {
      text-align: right;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .center {
      text-align: center;
    }
    .paid-cell {
      color: #15803D;
      font-weight: 600;
    }
    .unpaid-cell {
      color: #B91C1C;
      font-weight: 700;
    }
    .summary-box {
      border: 1.5px solid #102A56;
      border-radius: 6px;
      overflow: hidden;
      margin-bottom: 12px;
      page-break-inside: avoid;
    }
    .summary-box table {
      margin-bottom: 0;
    }
    .summary-box td {
      border-color: #E2E8F0;
      padding: 6px 10px;
      font-size: 10.5px;
    }
    .summary-label {
      font-weight: 800;
      color: #102A56;
      background: #F8FAFC;
      width: 65%;
    }
    .summary-val {
      text-align: right;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-weight: 800;
      color: #102A56;
    }
    .status-badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 4px;
      font-weight: 800;
      font-size: 10px;
    }
    .status-lunas {
      background: #DCFCE7;
      color: #166534;
    }
    .status-belum-lunas {
      background: #FEF3C7;
      color: #92400E;
    }
    .status-belum-bayar {
      background: #FEE2E2;
      color: #991B1B;
    }
    .sub-heading {
      margin: 10px 0 5px;
      font-size: 10.5px;
      font-weight: 800;
      color: #102A56;
    }
    .signatures {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 32px;
      margin-top: 18px;
      page-break-inside: avoid;
      font-size: 10.5px;
    }
    .sig-col {
      padding: 0 8px;
    }
    .sig-col-right {
      padding-left: 36px;
    }
    .sig-col p {
      margin: 0;
    }
    .sig-role {
      font-weight: 700;
      color: #102A56;
    }
    .sig-space {
      position: relative;
      height: 58px;
      display: flex;
      align-items: center;
      justify-content: flex-start;
      margin: 4px 0;
    }
    .sig-img {
      max-height: 52px;
      max-width: 145px;
      object-fit: contain;
      position: relative;
      z-index: 2;
    }
    .sig-stamp-img {
      position: absolute;
      left: -10px;
      top: -4px;
      width: 64px;
      height: 64px;
      object-fit: contain;
      opacity: 0.85;
      mix-blend-mode: multiply;
      pointer-events: none;
      z-index: 1;
    }
    .sig-name {
      font-weight: 800;
      text-decoration: underline;
      color: #0F172A;
    }
    .sig-manual-line {
      font-weight: 600;
      color: #0F172A;
      letter-spacing: 0.02em;
    }
    .sig-niy {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 9.5px;
      color: #334155;
      margin-top: 2px;
    }
  </style>
</head>
<body>
  <div class="letterhead">
    <div class="letterhead-left">
      <div class="logo-box">
        <img src="${escapeHtml(logoSrc)}" alt="Logo ${escapeHtml(schoolName)}" />
      </div>
      <div>
        <p class="school-title">${escapeHtml(schoolName.toUpperCase())}</p>
        <p class="school-meta">${escapeHtml(address)} · Telp: ${escapeHtml(phone)} · Email: ${escapeHtml(email)}</p>
      </div>
    </div>
  </div>
  <div class="doc-heading">
    <h1>${escapeHtml(options.docTitle)}</h1>
    <p>${escapeHtml(options.docSubtitle)}</p>
  </div>
  ${options.bodyHtml}
</body>
</html>`;
}

function buildStatusBadgeClass(status: string): string {
  if (status === 'LUNAS') return 'status-badge status-lunas';
  if (status === 'BELUM LUNAS') return 'status-badge status-belum-lunas';
  return 'status-badge status-belum-bayar';
}

function buildSigSpaceHtml(
  sigData: string | null,
  stampData: string | null,
  sigAlt: string,
  stampAlt = 'Stempel Resmi',
): string {
  return `
    <div class="sig-space">
      ${stampData ? `<img src="${escapeHtml(stampData)}" alt="${escapeHtml(stampAlt)}" class="sig-stamp-img" />` : ''}
      ${sigData ? `<img src="${escapeHtml(sigData)}" alt="${escapeHtml(sigAlt)}" class="sig-img" />` : ''}
    </div>
  `;
}

function buildPaymentBreakdownSignatureHtml(settings: SchoolSettingsData | null): string {
  const treasurer = resolveTreasurerIdentity(settings);
  const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
  const printDate = formatLongDateId();
  return `
    <div class="signatures">
      <div class="sig-col">
        <p>Mengetahui,</p>
        <p class="sig-role">Orang Tua/Wali Murid</p>
        <div class="sig-space"></div>
        <p class="sig-manual-line">(........................................)</p>
      </div>
      <div class="sig-col sig-col-right">
        <p>Metro, ${escapeHtml(printDate)}</p>
        <p class="sig-role">Bendahara Sekolah</p>
        ${buildSigSpaceHtml(
          activeSig.treasurerSignatureData,
          activeSig.officialStampData,
          'Tanda tangan Bendahara Sekolah',
          'Stempel Sekolah',
        )}
        <p class="sig-name">${escapeHtml(treasurer.name)}</p>
        ${treasurer.niy ? `<p class="sig-niy">NIY. ${escapeHtml(treasurer.niy)}</p>` : ''}
      </div>
    </div>
  `;
}

function buildParentTreasurerSignatureHtml(
  parentName: string,
  settings: SchoolSettingsData | null,
  overrides?: { treasurerName?: string | null; treasurerNiy?: string | null },
): string {
  const treasurer = resolveTreasurerIdentity(settings);
  const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
  const sigName = overrides?.treasurerName?.trim() || treasurer.name;
  const sigNiy =
    overrides?.treasurerName !== undefined
      ? (overrides.treasurerNiy?.trim() && overrides.treasurerNiy.trim() !== '-'
          ? overrides.treasurerNiy.trim()
          : null)
      : treasurer.niy;
  const printDate = formatLongDateId();
  return `
    <div class="signatures">
      <div class="sig-col">
        <p>Mengetahui,</p>
        <p class="sig-role">Orang Tua/Wali Murid</p>
        <div class="sig-space"></div>
        <p class="sig-name">${escapeHtml(parentName || 'Orang Tua/Wali Murid')}</p>
      </div>
      <div class="sig-col sig-col-right">
        <p>Metro, ${escapeHtml(printDate)}</p>
        <p class="sig-role">Bendahara Sekolah</p>
        ${buildSigSpaceHtml(
          activeSig.treasurerSignatureData,
          activeSig.officialStampData,
          'Tanda tangan Bendahara Sekolah',
          'Stempel Sekolah',
        )}
        <p class="sig-name">${escapeHtml(sigName)}</p>
        ${sigNiy ? `<p class="sig-niy">NIY. ${escapeHtml(sigNiy)}</p>` : ''}
      </div>
    </div>
  `;
}

function buildPrincipalSecretarySignatureHtml(settings: SchoolSettingsData | null): string {
  const schoolName = settings?.schoolName || 'SMP Xaverius Metro';
  const principal = resolvePrincipalIdentity(settings);
  const secretary = resolveSecretaryIdentity(settings);
  const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
  const printDate = formatLongDateId();
  return `
    <div class="signatures">
      <div class="sig-col">
        <p>Mengetahui,</p>
        <p class="sig-role">Kepala ${escapeHtml(schoolName)}</p>
        ${buildSigSpaceHtml(
          activeSig.principalSignatureData,
          activeSig.officialStampData,
          'Tanda tangan Kepala Sekolah',
          `Stempel ${schoolName}`,
        )}
        <p class="sig-name">${escapeHtml(principal.name)}</p>
        ${principal.niy ? `<p class="sig-niy">NIY. ${escapeHtml(principal.niy)}</p>` : ''}
      </div>
      <div class="sig-col sig-col-right">
        <p>Metro, ${escapeHtml(printDate)}</p>
        <p class="sig-role">Sekretaris Sekolah</p>
        ${buildSigSpaceHtml(
          activeSig.secretarySignatureData,
          activeSig.secretaryStampData,
          'Tanda tangan Sekretaris Sekolah',
          'Stempel Sekretaris',
        )}
        <p class="sig-name">${escapeHtml(secretary.name)}</p>
        ${secretary.niy ? `<p class="sig-niy">NIY. ${escapeHtml(secretary.niy)}</p>` : ''}
      </div>
    </div>
  `;
}

function buildPrincipalTreasurerSignatureHtml(settings: SchoolSettingsData | null): string {
  const schoolName = settings?.schoolName || 'SMP Xaverius Metro';
  const principal = resolvePrincipalIdentity(settings);
  const treasurer = resolveTreasurerIdentity(settings);
  const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
  const printDate = formatLongDateId();
  return `
    <div class="signatures">
      <div class="sig-col">
        <p>Mengetahui,</p>
        <p class="sig-role">Kepala ${escapeHtml(schoolName)}</p>
        ${buildSigSpaceHtml(
          activeSig.principalSignatureData,
          activeSig.officialStampData,
          'Tanda tangan Kepala Sekolah',
          `Stempel ${schoolName}`,
        )}
        <p class="sig-name">${escapeHtml(principal.name)}</p>
        ${principal.niy ? `<p class="sig-niy">NIY. ${escapeHtml(principal.niy)}</p>` : ''}
      </div>
      <div class="sig-col sig-col-right">
        <p>Metro, ${escapeHtml(printDate)}</p>
        <p class="sig-role">Bendahara Sekolah</p>
        ${buildSigSpaceHtml(
          activeSig.treasurerSignatureData,
          null,
          'Tanda tangan Bendahara Sekolah',
        )}
        <p class="sig-name">${escapeHtml(treasurer.name)}</p>
        ${treasurer.niy ? `<p class="sig-niy">NIY. ${escapeHtml(treasurer.niy)}</p>` : ''}
      </div>
    </div>
  `;
}

export function buildApplicantPaymentPrintHtml(
  applicant: ApplicantDetail,
  settings: SchoolSettingsData | null,
  options?: { isSimulation?: boolean },
): string {
  const feeConfig = resolveFeeConfig(settings?.feeConfig);
  const finance =
    applicant.finance ||
    computeApplicantFinance(
      applicant,
      applicant.paymentRecord || null,
      applicant.paymentTransactions || [],
      feeConfig,
    );
  const parentName = resolveParentDisplayName(applicant);
  const isSim = Boolean(options?.isSimulation);

  const sectionA = finance.lineItems.filter((li) => li.section === 'A');
  const sectionB = finance.lineItems.filter((li) => li.section === 'B');
  const sectionC = finance.lineItems.filter((li) => li.section === 'C');

  const renderRows = (items: typeof finance.lineItems) =>
    items
      .map(
        (li) => `
      <tr>
        <td class="center">${li.no}</td>
        <td><strong>${escapeHtml(li.name)}</strong></td>
        <td>${escapeHtml(li.detail)}</td>
        <td class="num"><strong>${escapeHtml(formatRupiah(li.totalBill))}</strong></td>
        <td class="num paid-cell">${escapeHtml(formatRupiah(li.paidAmount))}</td>
        <td class="num unpaid-cell">${escapeHtml(formatRupiah(li.unpaidAmount))}</td>
      </tr>
    `,
      )
      .join('');

  const txs = applicant.paymentTransactions || [];
  const txRowsHtml: string[] = [];
  if (finance.initialPaidConfirmed > 0) {
    txRowsHtml.push(`
      <tr>
        <td style="font-family: ui-monospace, monospace;">AWAL</td>
        <td>${escapeHtml(applicant.initialPaymentDate || applicant.registrationDate)}</td>
        <td>${escapeHtml(applicant.initialPaymentMethod || 'Pembayaran Awal')}</td>
        <td>${escapeHtml(
          applicant.initialPaymentReceiptNumber
            ? `Pembayaran Awal (${applicant.initialPaymentReceiptNumber})`
            : 'Pembayaran Awal Terkonfirmasi',
        )}</td>
        <td class="num"><strong>${escapeHtml(formatRupiah(finance.initialPaidConfirmed))}</strong></td>
        <td class="center">TERKONFIRMASI</td>
      </tr>
    `);
  }
  for (const tx of txs) {
    const trxNo = tx.transactionNumber || (tx.id ? `TRX-${String(tx.id).padStart(4, '0')}` : '-');
    const allocSummary = formatTransactionAllocationSummary(tx);
    const notesStr = [allocSummary, tx.receiptNumber ? `Ref: ${tx.receiptNumber}` : '', tx.notes || '']
      .filter(Boolean)
      .join(' · ');
    txRowsHtml.push(`
      <tr>
        <td style="font-family: ui-monospace, monospace;">${escapeHtml(trxNo)}</td>
        <td>${escapeHtml(tx.paymentDate)}</td>
        <td>${escapeHtml(tx.paymentMethod)}</td>
        <td>${escapeHtml(notesStr || 'Pembayaran / Angsuran SPMB')}</td>
        <td class="num"><strong>${escapeHtml(formatRupiah(tx.amount))}</strong></td>
        <td class="center">${escapeHtml(tx.status === 'TERKONFIRMASI' ? 'TERKONFIRMASI' : 'MENUNGGU')}</td>
      </tr>
    `);
  }

  const simBanner = isSim
    ? `<div style="background:#FEF3C7;border:1.5px dashed #D97706;color:#92400E;padding:8px 12px;border-radius:6px;font-weight:800;text-align:center;margin-bottom:10px;font-size:10.5px;">MODE UJI COBA / SIMULASI PEMBAYARAN — DOKUMEN INI BUKAN BUKTI TRANSAKSI RESMI</div>`
    : '';

  const bodyHtml = `
    ${simBanner}
    <div class="identity-grid">
      <div class="identity-row"><span class="identity-label">No. Pendaftaran</span><span class="identity-val">: ${escapeHtml(applicant.registrationNumber)}</span></div>
      <div class="identity-row"><span class="identity-label">Tahun Ajaran</span><span class="identity-val">: ${escapeHtml(applicant.academicYear?.code || '-')}</span></div>
      <div class="identity-row"><span class="identity-label">Nama Calon Murid</span><span class="identity-val">: ${escapeHtml(applicant.fullName)}</span></div>
      <div class="identity-row"><span class="identity-label">Asal Sekolah</span><span class="identity-val">: ${escapeHtml(applicant.originSchoolName)}</span></div>
      <div class="identity-row"><span class="identity-label">Orang Tua / Wali</span><span class="identity-val">: ${escapeHtml(parentName)}</span></div>
      <div class="identity-row"><span class="identity-label">Jalur Pendaftaran</span><span class="identity-val">: ${escapeHtml(applicant.registrationPath)}</span></div>
    </div>

    <table>
      <thead>
        <tr>
          <th class="center" style="width: 32px;">No.</th>
          <th>Komponen Biaya / Jenis Pembayaran</th>
          <th>Rincian / Keterangan</th>
          <th style="text-align: right; width: 102px;">Total Tagihan</th>
          <th style="text-align: right; width: 102px;">Sudah Dibayar</th>
          <th style="text-align: right; width: 112px;">Belum Dibayar (Sisa Tagihan)</th>
        </tr>
      </thead>
      <tbody>
        <tr class="section-row"><td colspan="6">A. BIAYA PENDIDIKAN</td></tr>
        ${renderRows(sectionA)}
        <tr class="section-row"><td colspan="6">B. BIAYA LAINNYA</td></tr>
        ${renderRows(sectionB)}
        <tr class="section-row"><td colspan="6">C. PEMBELIAN SERAGAM SEKOLAH</td></tr>
        ${renderRows(sectionC)}
      </tbody>
    </table>

    <div class="summary-box">
      <table>
        <tbody>
          <tr>
            <td class="summary-label">TOTAL KESELURUHAN TAGIHAN</td>
            <td class="summary-val">${escapeHtml(formatRupiah(finance.totalBill))}</td>
          </tr>
          <tr>
            <td class="summary-label">TOTAL SUDAH DIBAYAR</td>
            <td class="summary-val paid-cell">${escapeHtml(formatRupiah(finance.totalPaid))}</td>
          </tr>
          <tr>
            <td class="summary-label">TOTAL SISA PEMBAYARAN / TUNGGAKAN</td>
            <td class="summary-val unpaid-cell">${escapeHtml(formatRupiah(finance.remainingDue))}</td>
          </tr>
          <tr>
            <td class="summary-label">STATUS PEMBAYARAN</td>
            <td class="summary-val"><span class="${buildStatusBadgeClass(finance.printPaymentStatus)}">${escapeHtml(finance.printPaymentStatus)}</span></td>
          </tr>
        </tbody>
      </table>
    </div>

    ${
      txRowsHtml.length > 0
        ? `
      <p class="sub-heading">Riwayat Pembayaran Tercatat</p>
      <table>
        <thead>
          <tr>
            <th style="width: 110px;">No. Transaksi</th>
            <th style="width: 74px;">Tanggal</th>
            <th style="width: 96px;">Metode</th>
            <th>Alokasi Komponen & Keterangan</th>
            <th style="text-align: right; width: 92px;">Nominal</th>
            <th class="center" style="width: 86px;">Status</th>
          </tr>
        </thead>
        <tbody>
          ${txRowsHtml.join('')}
        </tbody>
      </table>
    `
        : ''
    }

    ${buildPaymentBreakdownSignatureHtml(settings)}
  `;

  return buildBaseDocumentShell({
    title: `${isSim ? '[SIMULASI] ' : ''}Rincian Biaya Pendidikan & Seragam - ${applicant.fullName}`,
    orientation: 'portrait',
    settings,
    docTitle: `${isSim ? '[SIMULASI] ' : ''}RINCIAN BIAYA PENDIDIKAN & PEMBELIAN SERAGAM SPMB`,
    docSubtitle: `No. Pendaftaran: ${applicant.registrationNumber}  ·  Tahun Ajaran: ${applicant.academicYear?.code || '-'}  ·  Tanggal Cetak: ${formatLongDateId()}`,
    bodyHtml,
  });
}

export function buildApplicantUniformPrintHtml(
  applicant: ApplicantDetail,
  settings: SchoolSettingsData | null,
  options?: { isSimulation?: boolean },
): string {
  const feeConfig = resolveFeeConfig(settings?.feeConfig);
  const finance =
    applicant.finance ||
    computeApplicantFinance(
      applicant,
      applicant.paymentRecord || null,
      applicant.paymentTransactions || [],
      feeConfig,
    );
  const parentName = resolveParentDisplayName(applicant);
  const isSim = Boolean(options?.isSimulation);

  const uniformRowsHtml = finance.uniforms
    .map(
      (u, idx) => `
      <tr>
        <td class="center">${idx + 1}</td>
        <td><strong>${escapeHtml(u.fullName)}</strong></td>
        <td class="center">${u.qty} ${escapeHtml(u.unit)}</td>
        <td class="num">${escapeHtml(formatRupiah(u.unitPrice))}</td>
        <td class="num"><strong>${escapeHtml(formatRupiah(u.total))}</strong></td>
        <td class="num paid-cell">${escapeHtml(formatRupiah(u.paidAmount))}</td>
        <td class="num unpaid-cell">${escapeHtml(formatRupiah(u.unpaidAmount))}</td>
      </tr>
    `,
    )
    .join('');

  const simBanner = isSim
    ? `<div style="background:#FEF3C7;border:1.5px dashed #D97706;color:#92400E;padding:8px 12px;border-radius:6px;font-weight:800;text-align:center;margin-bottom:10px;font-size:10.5px;">MODE UJI COBA / SIMULASI PEMBAYARAN SERAGAM</div>`
    : '';

  const bodyHtml = `
    ${simBanner}
    <div class="identity-grid">
      <div class="identity-row"><span class="identity-label">No. Pendaftaran</span><span class="identity-val">: ${escapeHtml(applicant.registrationNumber)}</span></div>
      <div class="identity-row"><span class="identity-label">Tahun Ajaran</span><span class="identity-val">: ${escapeHtml(applicant.academicYear?.code || '-')}</span></div>
      <div class="identity-row"><span class="identity-label">Nama Calon Murid</span><span class="identity-val">: ${escapeHtml(applicant.fullName)}</span></div>
      <div class="identity-row"><span class="identity-label">Asal Sekolah</span><span class="identity-val">: ${escapeHtml(applicant.originSchoolName)}</span></div>
      <div class="identity-row"><span class="identity-label">Orang Tua / Wali</span><span class="identity-val">: ${escapeHtml(parentName)}</span></div>
      <div class="identity-row"><span class="identity-label">Jalur Pendaftaran</span><span class="identity-val">: ${escapeHtml(applicant.registrationPath)}</span></div>
    </div>

    <table>
      <thead>
        <tr>
          <th class="center" style="width: 32px;">No.</th>
          <th>Jenis Seragam Sekolah</th>
          <th class="center" style="width: 72px;">Jumlah</th>
          <th style="text-align: right; width: 95px;">Harga Satuan</th>
          <th style="text-align: right; width: 98px;">Total Harga</th>
          <th style="text-align: right; width: 98px;">Sudah Dibayar</th>
          <th style="text-align: right; width: 104px;">Belum Dibayar</th>
        </tr>
      </thead>
      <tbody>
        ${uniformRowsHtml}
        <tr class="total-row">
          <td colspan="2">TOTAL PEMBELIAN SERAGAM</td>
          <td class="center">${finance.uniformTotalQty} item</td>
          <td class="num">-</td>
          <td class="num">${escapeHtml(formatRupiah(finance.uniformTotal))}</td>
          <td class="num paid-cell">${escapeHtml(formatRupiah(finance.uniformPaid))}</td>
          <td class="num unpaid-cell">${escapeHtml(formatRupiah(finance.uniformRemainingDue))}</td>
        </tr>
      </tbody>
    </table>

    <div class="summary-box">
      <table>
        <tbody>
          <tr>
            <td class="summary-label">TOTAL TAGIHAN SERAGAM</td>
            <td class="summary-val">${escapeHtml(formatRupiah(finance.uniformTotal))}</td>
          </tr>
          <tr>
            <td class="summary-label">SERAGAM SUDAH DIBAYAR</td>
            <td class="summary-val paid-cell">${escapeHtml(formatRupiah(finance.uniformPaid))}</td>
          </tr>
          <tr>
            <td class="summary-label">SISA PEMBAYARAN SERAGAM</td>
            <td class="summary-val unpaid-cell">${escapeHtml(formatRupiah(finance.uniformRemainingDue))}</td>
          </tr>
          <tr>
            <td class="summary-label">TOTAL KESELURUHAN TAGIHAN SPMB</td>
            <td class="summary-val">${escapeHtml(formatRupiah(finance.totalBill))}</td>
          </tr>
          <tr>
            <td class="summary-label">TOTAL SUDAH DIBAYAR KESELURUHAN</td>
            <td class="summary-val paid-cell">${escapeHtml(formatRupiah(finance.totalPaid))}</td>
          </tr>
          <tr>
            <td class="summary-label">STATUS PEMBAYARAN</td>
            <td class="summary-val"><span class="${buildStatusBadgeClass(finance.printPaymentStatus)}">${escapeHtml(finance.printPaymentStatus)}</span></td>
          </tr>
        </tbody>
      </table>
    </div>

    ${buildParentTreasurerSignatureHtml(parentName, settings)}
  `;

  return buildBaseDocumentShell({
    title: `${isSim ? '[SIMULASI] ' : ''}Pembelian Seragam Sekolah - ${applicant.fullName}`,
    orientation: 'portrait',
    settings,
    docTitle: `${isSim ? '[SIMULASI] ' : ''}RINCIAN PEMBELIAN SERAGAM SEKOLAH SPMB`,
    docSubtitle: `No. Pendaftaran: ${applicant.registrationNumber}  ·  Tahun Ajaran: ${applicant.academicYear?.code || '-'}  ·  Tanggal Cetak: ${formatLongDateId()}`,
    bodyHtml,
  });
}

export function buildPaymentReceiptPrintHtml(
  applicant: ApplicantDetail,
  settings: SchoolSettingsData | null,
  tx?: PaymentTransactionLike | null,
  options?: { isSimulation?: boolean },
): string {
  const feeConfig = resolveFeeConfig(settings?.feeConfig);
  const finance =
    applicant.finance ||
    computeApplicantFinance(
      applicant,
      applicant.paymentRecord || null,
      applicant.paymentTransactions || [],
      feeConfig,
    );
  const parentName = resolveParentDisplayName(applicant);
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

  const lineItemByKey = new Map(finance.lineItems.map((li) => [li.componentKey, li]));
  const txAllocations = tx ? resolveTransactionAllocations(tx) : [];
  const allocRowsHtml =
    txAllocations.length > 0
      ? txAllocations
          .map((alloc, idx) => {
            const li = lineItemByKey.get(alloc.componentKey);
            return `
            <tr>
              <td class="center">${idx + 1}</td>
              <td><strong>${escapeHtml(alloc.componentName)}</strong></td>
              <td>${
                li
                  ? `Tagihan ${escapeHtml(formatRupiah(li.totalBill))} · Sisa ${escapeHtml(formatRupiah(li.unpaidAmount))} (${escapeHtml(li.status)})`
                  : '-'
              }</td>
              <td class="num"><strong>${escapeHtml(formatRupiah(alloc.amount))}</strong></td>
            </tr>
          `;
          })
          .join('')
      : tx
        ? `
          <tr>
            <td class="center">1</td>
            <td><strong>${escapeHtml(formatTransactionAllocationSummary(tx))}</strong></td>
            <td>${escapeHtml(tx.notes || 'Alokasi pembayaran SPMB')}</td>
            <td class="num"><strong>${escapeHtml(formatRupiah(tx.amount))}</strong></td>
          </tr>
        `
        : finance.lineItems
            .filter((li) => li.paidAmount > 0)
            .map(
              (li, idx) => `
              <tr>
                <td class="center">${idx + 1}</td>
                <td><strong>${escapeHtml(li.name)}</strong></td>
                <td>Tagihan ${escapeHtml(formatRupiah(li.totalBill))} · Sisa ${escapeHtml(formatRupiah(li.unpaidAmount))} (${escapeHtml(li.status)})</td>
                <td class="num"><strong>${escapeHtml(formatRupiah(li.paidAmount))}</strong></td>
              </tr>
            `,
            )
            .join('');

  const simBanner = isSim
    ? `<div style="background:#FEF3C7;border:1.5px dashed #D97706;color:#92400E;padding:8px 12px;border-radius:6px;font-weight:800;text-align:center;margin-bottom:10px;font-size:10.5px;">SIMULASI / MODE UJI COBA — BUKAN KUITANSI PEMBAYARAN RESMI</div>`
    : '';

  const bodyHtml = `
    ${simBanner}
    <div class="identity-grid">
      <div class="identity-row"><span class="identity-label">No. Transaksi</span><span class="identity-val">: ${escapeHtml(trxNo)}</span></div>
      <div class="identity-row"><span class="identity-label">No. Kuitansi / Ref</span><span class="identity-val">: ${escapeHtml(receiptNo)}</span></div>
      <div class="identity-row"><span class="identity-label">Telah Terima Dari</span><span class="identity-val">: ${escapeHtml(applicant.fullName)} (${escapeHtml(parentName)})</span></div>
      <div class="identity-row"><span class="identity-label">No. Pendaftaran</span><span class="identity-val">: ${escapeHtml(applicant.registrationNumber)} · TA ${escapeHtml(applicant.academicYear?.code || '-')}</span></div>
      <div class="identity-row"><span class="identity-label">Tanggal Pembayaran</span><span class="identity-val">: ${escapeHtml(payDate)}</span></div>
      <div class="identity-row"><span class="identity-label">Metode & Status</span><span class="identity-val">: ${escapeHtml(payMethod)} (${escapeHtml(tx ? tx.status : finance.printPaymentStatus)})</span></div>
      <div class="identity-row"><span class="identity-label">Petugas Penerima</span><span class="identity-val">: ${escapeHtml(verifierDisplay)}</span></div>
      <div class="identity-row"><span class="identity-label">Keterangan</span><span class="identity-val">: ${escapeHtml(tx?.notes || 'Pembayaran SPMB')}</span></div>
    </div>

    ${
      allocRowsHtml
        ? `
      <p class="sub-heading">Rincian Alokasi Komponen Pembayaran</p>
      <table>
        <thead>
          <tr>
            <th class="center" style="width: 32px;">No.</th>
            <th>Komponen Biaya</th>
            <th>Keterangan / Status Tagihan Komponen</th>
            <th style="text-align: right; width: 120px;">Nominal Dibayarkan</th>
          </tr>
        </thead>
        <tbody>
          ${allocRowsHtml}
          <tr class="total-row">
            <td colspan="3">TOTAL DITERIMA PADA TRANSAKSI INI</td>
            <td class="num">${escapeHtml(formatRupiah(payAmount))}</td>
          </tr>
        </tbody>
      </table>
    `
        : ''
    }

    <div class="summary-box">
      <table>
        <tbody>
          <tr>
            <td class="summary-label">JUMLAH PEMBAYARAN DITERIMA</td>
            <td class="summary-val">${escapeHtml(formatRupiah(payAmount))}</td>
          </tr>
          <tr>
            <td class="summary-label">TOTAL KESELURUHAN TAGIHAN PESERTA</td>
            <td class="summary-val">${escapeHtml(formatRupiah(finance.totalBill))}</td>
          </tr>
          <tr>
            <td class="summary-label">TOTAL SUDAH DIBAYAR S.D. SAAT INI</td>
            <td class="summary-val paid-cell">${escapeHtml(formatRupiah(finance.totalPaid))}</td>
          </tr>
          <tr>
            <td class="summary-label">SISA TAGIHAN / TUNGGAKAN</td>
            <td class="summary-val unpaid-cell">${escapeHtml(formatRupiah(finance.remainingDue))}</td>
          </tr>
        </tbody>
      </table>
    </div>

    ${buildParentTreasurerSignatureHtml(parentName, settings, {
      treasurerName: treasurer.name,
      treasurerNiy: treasurer.niy,
    })}
  `;

  return buildBaseDocumentShell({
    title: `${isSim ? '[SIMULASI] ' : ''}Kuitansi Pembayaran ${trxNo} - ${applicant.fullName}`,
    orientation: 'portrait',
    settings,
    docTitle: `${isSim ? '[SIMULASI] ' : ''}KUITANSI RESMI PEMBAYARAN SPMB`,
    docSubtitle: `No. Transaksi: ${trxNo}  ·  No. Kuitansi: ${receiptNo}  ·  Tanggal Cetak: ${formatLongDateId()}`,
    bodyHtml,
  });
}

export function buildPaymentsRecapPrintHtml(
  items: PaymentsOverviewItem[],
  summary: FinanceRecapSummary | undefined,
  yearCode: string,
  settings: SchoolSettingsData | null,
): string {
  const rowsHtml = items
    .map(
      (item, idx) => `
      <tr>
        <td class="center">${idx + 1}</td>
        <td style="font-family: ui-monospace, monospace;">${escapeHtml(item.registrationNumber)}</td>
        <td><strong>${escapeHtml(item.fullName)}</strong><br/><span style="color:#64748B;font-size:9px;">${escapeHtml(item.originSchoolName)}</span></td>
        <td class="num">${escapeHtml(formatRupiah(item.finance.sppTotal))}</td>
        <td class="num">${escapeHtml(formatRupiah(item.finance.uppAmount))}</td>
        <td class="num">${escapeHtml(formatRupiah(item.finance.otherFeesTotal))}</td>
        <td class="num">${escapeHtml(formatRupiah(item.finance.uniformTotal))}</td>
        <td class="num"><strong>${escapeHtml(formatRupiah(item.finance.totalBill))}</strong></td>
        <td class="num paid-cell">${escapeHtml(formatRupiah(item.finance.totalPaid))}</td>
        <td class="num unpaid-cell">${escapeHtml(formatRupiah(item.finance.remainingDue))}</td>
        <td class="center"><span class="${buildStatusBadgeClass(item.finance.printPaymentStatus)}">${escapeHtml(item.finance.printPaymentStatus)}</span></td>
      </tr>
    `,
    )
    .join('');

  const filteredBill = items.reduce((s, x) => s + x.finance.totalBill, 0);
  const filteredPaid = items.reduce((s, x) => s + x.finance.totalPaid, 0);
  const filteredDue = items.reduce((s, x) => s + x.finance.remainingDue, 0);

  const bodyHtml = `
    <table>
      <thead>
        <tr>
          <th class="center" style="width: 28px;">No.</th>
          <th style="width: 96px;">No. Daftar</th>
          <th>Nama Calon Murid</th>
          <th style="text-align: right;">SPP</th>
          <th style="text-align: right;">UPP</th>
          <th style="text-align: right;">Biaya Lain</th>
          <th style="text-align: right;">Seragam</th>
          <th style="text-align: right;">Total Tagihan</th>
          <th style="text-align: right;">Sudah Dibayar</th>
          <th style="text-align: right;">Belum Dibayar</th>
          <th class="center">Status</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
        <tr class="total-row">
          <td colspan="7">TOTAL (${items.length} CALON MURID)</td>
          <td class="num">${escapeHtml(formatRupiah(filteredBill))}</td>
          <td class="num paid-cell">${escapeHtml(formatRupiah(filteredPaid))}</td>
          <td class="num unpaid-cell">${escapeHtml(formatRupiah(filteredDue))}</td>
          <td class="center">-</td>
        </tr>
      </tbody>
    </table>

    ${
      summary
        ? `
      <div class="summary-box">
        <table>
          <tbody>
            <tr>
              <td class="summary-label">TOTAL TAGIHAN TAHUN AJARAN ${escapeHtml(yearCode)}</td>
              <td class="summary-val">${escapeHtml(formatRupiah(summary.totalBillingAll))}</td>
            </tr>
            <tr>
              <td class="summary-label">TOTAL UANG SUDAH DITERIMA (TERKONFIRMASI)</td>
              <td class="summary-val paid-cell">${escapeHtml(formatRupiah(summary.totalPaidConfirmed))}</td>
            </tr>
            <tr>
              <td class="summary-label">TOTAL SISA PEMBAYARAN / TUNGGAKAN</td>
              <td class="summary-val unpaid-cell">${escapeHtml(formatRupiah(summary.totalArrears))}</td>
            </tr>
          </tbody>
        </table>
      </div>
    `
        : ''
    }

    ${buildPrincipalTreasurerSignatureHtml(settings)}
  `;

  return buildBaseDocumentShell({
    title: `Rekap Pembayaran & Seragam SPMB TA ${yearCode}`,
    orientation: 'landscape',
    settings,
    docTitle: 'REKAPITULASI PEMBAYARAN & PEMBELIAN SERAGAM SPMB',
    docSubtitle: `Tahun Ajaran: ${yearCode}  ·  Jumlah Data: ${items.length} Calon Murid  ·  Tanggal Cetak: ${formatLongDateId()}`,
    bodyHtml,
  });
}

export function buildUniformRecapPrintHtml(
  rows: Array<
    Pick<UniformItemSummary, 'fullName' | 'unit' | 'unitPrice'> & {
      totalQty: number;
      totalAmount: number;
    }
  >,
  grandQty: number,
  grandAmount: number,
  yearCode: string,
  filterQuery: string,
  settings: SchoolSettingsData | null,
): string {
  const rowsHtml = rows
    .map(
      (r, idx) => `
      <tr>
        <td class="center">${idx + 1}</td>
        <td><strong>${escapeHtml(r.fullName)}</strong></td>
        <td class="center">${r.totalQty} ${escapeHtml(r.unit)}</td>
        <td class="num">${escapeHtml(formatRupiah(r.unitPrice))}</td>
        <td class="num"><strong>${escapeHtml(formatRupiah(r.totalAmount))}</strong></td>
      </tr>
    `,
    )
    .join('');

  const bodyHtml = `
    <table>
      <thead>
        <tr>
          <th class="center" style="width: 34px;">No.</th>
          <th>Jenis Seragam Sekolah</th>
          <th class="center" style="width: 100px;">Jumlah Dibeli</th>
          <th style="text-align: right; width: 120px;">Harga Satuan</th>
          <th style="text-align: right; width: 130px;">Total Nominal</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
        <tr class="total-row">
          <td colspan="2">TOTAL KESELURUHAN SERAGAM</td>
          <td class="center">${grandQty} item</td>
          <td class="num">-</td>
          <td class="num">${escapeHtml(formatRupiah(grandAmount))}</td>
        </tr>
      </tbody>
    </table>

    ${buildPrincipalTreasurerSignatureHtml(settings)}
  `;

  return buildBaseDocumentShell({
    title: `Rekapitulasi Pembelian Seragam SPMB TA ${yearCode}`,
    orientation: 'portrait',
    settings,
    docTitle: 'REKAPITULASI PEMBELIAN SERAGAM SEKOLAH SPMB',
    docSubtitle: `Tahun Ajaran: ${yearCode}${filterQuery ? `  ·  Filter: ${filterQuery}` : ''}  ·  Tanggal Cetak: ${formatLongDateId()}`,
    bodyHtml,
  });
}

export async function triggerIframePrint(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      setTimeout(() => {
        iframe.remove();
      }, 500);
    };

    iframe.onload = async () => {
      try {
        const win = iframe.contentWindow;
        const doc = iframe.contentDocument;
        if (!win || !doc) {
          cleanup();
          reject(new Error('Gagal menyiapkan dokumen cetak.'));
          return;
        }
        const images = Array.from(doc.images || []);
        await Promise.all(
          images.map(
            (img) =>
              img.complete
                ? Promise.resolve()
                : new Promise<void>((res) => {
                    img.onload = () => res();
                    img.onerror = () => res();
                  }),
          ),
        );
        win.addEventListener('afterprint', cleanup, { once: true });
        setTimeout(() => {
          try {
            win.focus();
            win.print();
            resolve();
          } catch (err) {
            cleanup();
            reject(err);
          }
        }, 120);
        setTimeout(cleanup, 60000);
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  });
}
