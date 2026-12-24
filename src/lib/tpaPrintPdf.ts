import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { SchoolSettingsData } from './api.ts';
import { loadLogoDataUrlForPdf, OFFICIAL_LOGO_URL } from './logoAsset.ts';
import {
  computeStampHtmlStyle,
  computeStampPdfPlacement,
  getJsPdfImageFormat,
  loadImageDimensions,
  prepareImageForSharpRender,
  resolveActiveSignatureAssets,
  resolveEffectivePrincipalStamp,
  resolveEffectiveSecretaryStamp,
  resolveEffectiveTreasurerStamp,
} from './signatureAssets.ts';
import {
  BERITA_ACARA_ATTENDEES_INTRO,
  BERITA_ACARA_CLOSING_TEXT,
  buildBeritaAcaraOpeningParagraphs,
  decodeBeritaAcaraNotes,
  normalizeBeritaAcaraMeta,
  type BeritaAcaraSavedMeta,
} from './beritaAcara.ts';
import {
  computeAnnouncementSnapshotWithRanks,
  formatTpaAnnouncementTypeLabel,
  formatTpaResultLabel,
  type TpaAnnouncementItem,
  type TpaAnnouncementSnapshotItem,
  type TpaAnnouncementSortMode,
  type TpaAnnouncementType,
  type TpaDocumentType,
  type TpaParticipantRow,
  type TpaSummaryStats,
} from './tpa.ts';
import { formatRegistrationWaveLabel } from './constants.ts';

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

const INDONESIAN_DAYS = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
];

const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function parseLocalDate(dateInput?: string | Date | null): Date {
  if (dateInput instanceof Date && !Number.isNaN(dateInput.getTime())) {
    return dateInput;
  }
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dateInput.trim())) {
    const [y, m, d] = dateInput.trim().slice(0, 10).split('-').map(Number);
    const parsed = new Date(y, m - 1, d);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

export function formatIndonesianDateParts(dateInput?: string | Date | null): {
  dayName: string;
  dayNum: string;
  monthName: string;
  yearNum: string;
  fullDate: string;
} {
  const date = parseLocalDate(dateInput);
  const dayName = INDONESIAN_DAYS[date.getDay()] || 'Senin';
  const dayNum = String(date.getDate());
  const monthName = INDONESIAN_MONTHS[date.getMonth()] || 'Januari';
  const yearNum = String(date.getFullYear());
  return {
    dayName,
    dayNum,
    monthName,
    yearNum,
    fullDate: `${dayNum} ${monthName} ${yearNum}`,
  };
}

export function formatIndonesianDate(dateInput?: string | Date | null): string {
  return formatIndonesianDateParts(dateInput).fullDate;
}

function resolvePrincipal(
  settings: SchoolSettingsData | null,
  overrideName?: string | null,
  overrideNip?: string | null,
): { name: string; nip: string | null } {
  const name =
    overrideName?.trim() ||
    settings?.principalName?.trim() ||
    'Kepala SMP Xaverius Metro';
  const rawNip =
    overrideName !== undefined ? overrideNip?.trim() : settings?.principalNip?.trim();
  const nip = rawNip && rawNip !== '-' ? rawNip : null;
  return { name, nip };
}

function resolveSecretary(settings: SchoolSettingsData | null): {
  name: string;
  niy: string | null;
} {
  const name = settings?.committeeHeadName?.trim() || 'Sekretaris Sekolah';
  const rawNiy = settings?.secretaryNiy?.trim();
  const niy = rawNiy && rawNiy !== '-' ? rawNiy : null;
  return { name, niy };
}

function resolveTreasurer(settings: SchoolSettingsData | null): {
  name: string;
  niy: string | null;
} {
  const name = settings?.treasurerName?.trim() || 'Bendahara Sekolah';
  const rawNiy = settings?.treasurerNiy?.trim();
  const niy = rawNiy && rawNiy !== '-' ? rawNiy : null;
  return { name, niy };
}

function formatInterviewScheduleText(item: TpaAnnouncementSnapshotItem): string | null {
  const parts: string[] = [];
  if (item.interviewDate && item.interviewDate.trim()) {
    parts.push(formatIndonesianDate(item.interviewDate.trim()));
  }
  if (item.interviewTime && item.interviewTime.trim()) {
    parts.push(`Pukul ${item.interviewTime.trim()}`);
  }
  if (parts.length === 0 && !item.interviewNotes?.trim()) {
    return null;
  }
  const main = parts.join(' · ') || item.interviewStatus || 'Dijadwalkan';
  return item.interviewNotes?.trim() ? `${main} (${item.interviewNotes.trim()})` : main;
}

function buildOfficialLetterheadHtml(settings: SchoolSettingsData | null): string {
  const schoolName = settings?.schoolName || 'SMP Xaverius Metro';
  const address =
    settings?.address || 'Jl. Jenderal Sudirman No. 12, Metro Pusat, Kota Metro, Lampung';
  const phone = settings?.phone || '(0725) 41234';
  const email = settings?.email || 'spmb@smpxaveriusmetro.sch.id';
  const logoSrc = safeLogoSrc(settings?.logoData);

  return `
    <div class="letterhead">
      <div class="letterhead-left">
        <div class="logo-box">
          <img src="${escapeHtml(logoSrc)}" alt="Logo ${escapeHtml(schoolName)}" />
        </div>
        <div>
          <p class="school-title">${escapeHtml(schoolName.toUpperCase())}</p>
          <p class="school-meta">${escapeHtml(address)}</p>
          <p class="school-meta">Telp: ${escapeHtml(phone)} · Email: ${escapeHtml(email)}</p>
        </div>
      </div>
    </div>
  `;
}

function buildTpaDocumentShell(
  title: string,
  settings: SchoolSettingsData | null,
  bodyHtml: string,
): string {
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm 14mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    body {
      margin: 0;
      padding: 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0F172A;
      background: #FFFFFF;
      font-size: 11px;
      line-height: 1.48;
    }
    @media print {
      body { padding: 0; }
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
      width: 52px;
      height: 52px;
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
      font-size: 16px;
      font-weight: 800;
      letter-spacing: 0.03em;
      margin: 0;
    }
    .school-meta {
      font-size: 9.5px;
      color: #DBEAFE;
      margin: 2px 0 0;
    }
    .official-title-block {
      text-align: center;
      border-bottom: 2px solid #102A56;
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    .official-title-block h1 {
      margin: 0;
      font-size: 14px;
      font-weight: 800;
      color: #102A56;
      letter-spacing: 0.03em;
    }
    .official-title-block h2 {
      margin: 2px 0 0;
      font-size: 12px;
      font-weight: 700;
      color: #1E3A8A;
    }
    .official-title-block p.year-line {
      margin: 2px 0 0;
      font-size: 11px;
      font-weight: 700;
      color: #334155;
    }
    .official-title-block p.nomor-line {
      margin: 6px 0 0;
      font-size: 10.5px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-weight: 700;
      color: #0F172A;
    }
    .intro-text {
      margin: 0 0 12px;
      text-align: justify;
      font-size: 11px;
      color: #1E293B;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
      margin-bottom: 12px;
    }
    .kpi-box {
      border: 1px solid #CBD5E1;
      border-radius: 6px;
      background: #F8FAFC;
      padding: 6px 9px;
    }
    .kpi-box span {
      display: block;
      font-size: 9px;
      color: #64748B;
      font-weight: 600;
    }
    .kpi-box strong {
      font-size: 12px;
      color: #102A56;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      font-size: 10.5px;
    }
    th, td {
      border: 1px solid #CBD5E1;
      padding: 6px 8px;
      vertical-align: middle;
    }
    thead th {
      background: #102A56;
      color: #FFFFFF;
      font-weight: 700;
      text-align: left;
    }
    tbody tr:nth-child(even) {
      background: #F8FAFC;
    }
    .center { text-align: center; }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-variant-numeric: tabular-nums;
    }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 9.5px;
      font-weight: 800;
      letter-spacing: 0.02em;
    }
    .badge-diterima {
      background: #DCFCE7;
      color: #166534;
    }
    .badge-belum-diterima {
      background: #FEE2E2;
      color: #991B1B;
    }
    .badge-belum-diinput {
      background: #F1F5F9;
      color: #475569;
    }
    .notes-box {
      border: 1px solid #CBD5E1;
      background: #F8FAFC;
      border-radius: 6px;
      padding: 8px 10px;
      font-size: 10px;
      color: #334155;
      margin-bottom: 14px;
    }
    .sig-right-wrapper {
      display: flex;
      justify-content: flex-end;
      margin-top: 22px;
      page-break-inside: avoid;
    }
    .sig-right-box {
      min-width: 240px;
      font-size: 11px;
    }
    .sig-right-box p {
      margin: 0;
    }
    .sig-role {
      font-weight: 700;
      color: #102A56;
      margin-top: 2px;
    }
    .sig-space {
      position: relative;
      height: 64px;
      display: flex;
      align-items: center;
      justify-content: flex-start;
      margin: 4px 0;
    }
    .sig-img {
      max-height: 62px;
      max-width: 175px;
      object-fit: contain;
      mix-blend-mode: multiply;
      position: relative;
      z-index: 2;
    }
    .sig-stamp-img {
      position: absolute;
      left: -12px;
      top: -4px;
      width: 84px;
      height: 84px;
      aspect-ratio: 1 / 1;
      object-fit: contain;
      opacity: 0.96;
      mix-blend-mode: multiply;
      pointer-events: none;
      z-index: 1;
    }
    .sig-name {
      font-weight: 800;
      text-decoration: underline;
      color: #0F172A;
    }
    .sig-niy {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 10px;
      color: #334155;
      margin-top: 2px;
    }
    .identity-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      font-size: 11px;
    }
    .identity-table td {
      border: 1px solid #CBD5E1;
      padding: 7px 10px;
      vertical-align: top;
    }
    .identity-label {
      width: 34%;
      background: #F8FAFC;
      font-weight: 700;
      color: #102A56;
    }
    .decision-box {
      border-radius: 8px;
      padding: 12px 16px;
      text-align: center;
      margin: 14px 0;
      border: 1.5px solid #CBD5E1;
    }
    .decision-box-diterima {
      background: #ECFDF5;
      border-color: #10B981;
      color: #065F46;
    }
    .decision-box-belum {
      background: #FEF2F2;
      border-color: #EF4444;
      color: #991B1B;
    }
    .decision-box-pending {
      background: #F8FAFC;
      border-color: #94A3B8;
      color: #334155;
    }
    .decision-caption {
      margin: 0;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }
    .decision-status {
      margin: 4px 0 0;
      font-size: 18px;
      font-weight: 900;
      letter-spacing: 0.04em;
    }
    .page-break {
      page-break-after: always;
      break-after: page;
      margin-bottom: 24px;
    }
    .ba-list {
      margin: 4px 0 12px;
      padding-left: 20px;
      font-size: 11px;
      color: #1E293B;
    }
    .ba-list li {
      margin-bottom: 4px;
      text-align: justify;
    }
    .ba-signatures {
      margin-top: 22px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .ba-sig-grid-2 {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 24px;
    }
    .ba-sig-grid-3 {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
    }
    .ba-sig-col {
      text-align: center;
      font-size: 11px;
    }
    .ba-sig-col p {
      margin: 0;
    }
    .ba-sig-space {
      position: relative;
      height: 68px;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 4px 0;
    }
    .ba-sig-img {
      max-height: 62px;
      max-width: 175px;
      object-fit: contain;
      mix-blend-mode: multiply;
      position: relative;
      z-index: 2;
    }
    .ba-stamp-img {
      position: absolute;
      left: 8%;
      top: -6px;
      width: 84px;
      height: 84px;
      aspect-ratio: 1 / 1;
      object-fit: contain;
      opacity: 0.96;
      mix-blend-mode: multiply;
      pointer-events: none;
      z-index: 1;
    }
  </style>
</head>
<body>
  ${settings ? buildOfficialLetterheadHtml(settings) : ''}
  ${bodyHtml}
</body>
</html>`;
}

function badgeClassForTpaStatus(status: string): string {
  if (status === 'DITERIMA') return 'badge badge-diterima';
  if (status === 'BELUM DITERIMA') return 'badge badge-belum-diterima';
  return 'badge badge-belum-diinput';
}

function buildPrincipalSignatureBlockHtml(
  schoolName: string,
  principal: { name: string; nip: string | null },
  formattedDate: string,
  settings: SchoolSettingsData | null,
): string {
  const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
  const principalStampSrc = resolveEffectivePrincipalStamp(settings?.signatureAssets);
  const s = principalStampSrc ? computeStampHtmlStyle(activeSig.officialStampConfig) : null;
  const spaceHeightPx = s ? s.spaceHeightPx : 72;
  const stampStyleAttr = s
    ? ` style="left:${s.leftPx}px;top:${s.topPx}px;width:${s.sizePx}px;height:${s.sizePx}px;opacity:${s.opacity};"`
    : '';
  const sigStyleAttr =
    s && s.sigOffsetLeftPx > 0 ? ` style="margin-left:${s.sigOffsetLeftPx}px;"` : '';
  return `
    <div class="sig-right-wrapper">
      <div class="sig-right-box">
        <p>Metro, ${escapeHtml(formattedDate)}</p>
        <p class="sig-role">Kepala ${escapeHtml(schoolName)}</p>
        <div class="sig-space" style="height:${spaceHeightPx}px;">
          ${
            principalStampSrc
              ? `<img src="${escapeHtml(principalStampSrc)}" alt="Stempel ${escapeHtml(schoolName)}" class="sig-stamp-img"${stampStyleAttr} />`
              : ''
          }
          ${
            activeSig.principalSignatureData
              ? `<img src="${escapeHtml(activeSig.principalSignatureData)}" alt="Tanda tangan Kepala Sekolah" class="sig-img"${sigStyleAttr} />`
              : ''
          }
        </div>
        <p class="sig-name">${escapeHtml(principal.name)}</p>
        ${principal.nip ? `<p class="sig-niy">NIY. ${escapeHtml(principal.nip)}</p>` : ''}
      </div>
    </div>
  `;
}

export function buildTpaRecapPrintHtml(
  items: TpaParticipantRow[],
  summary: TpaSummaryStats,
  passingScore: number,
  yearCode: string,
  settings: SchoolSettingsData | null,
  waveLabel?: string,
): string {
  const principal = resolvePrincipal(settings);
  const schoolName = settings?.schoolName || 'SMP Xaverius Metro';
  const normalizedWaveLabel = waveLabel?.trim() || 'Semua Gelombang';
  const rowsHtml = items
    .map(
      (item, idx) => `
      <tr>
        <td class="center mono">${idx + 1}</td>
        <td class="mono">${escapeHtml(item.registrationNumber)}</td>
        <td><strong>${escapeHtml(item.fullName)}</strong><br/><span style="font-size:9px;color:#64748B;">${escapeHtml(item.originSchoolName)} · ${escapeHtml(formatRegistrationWaveLabel(item.registrationWave))}</span></td>
        <td class="center mono"><strong>${item.score !== null ? escapeHtml(item.score) : 'Belum Diinput'}</strong></td>
        <td class="center mono">${escapeHtml(passingScore)}</td>
        <td class="center"><span class="${badgeClassForTpaStatus(item.resultStatus)}">${escapeHtml(formatTpaResultLabel(item.resultStatus))}</span></td>
      </tr>
    `,
    )
    .join('');

  const bodyHtml = `
    <div class="official-title-block">
      <h1>REKAPITULASI HASIL TES POTENSI AKADEMIK (TPA)</h1>
      <h2>SPMB ${escapeHtml(schoolName.toUpperCase())}</h2>
      <p class="year-line">TAHUN AJARAN ${escapeHtml(yearCode)} · ${escapeHtml(normalizedWaveLabel.toUpperCase())}</p>
      <p class="nomor-line">Gelombang: ${escapeHtml(normalizedWaveLabel)} · Batas Nilai Kelulusan: ${escapeHtml(passingScore)} · Tanggal Cetak: ${escapeHtml(formatIndonesianDate())}</p>
    </div>

    <div class="kpi-grid">
      <div class="kpi-box"><span>Total Pendaftar</span><strong>${summary.totalApplicants}</strong></div>
      <div class="kpi-box"><span>Mengikuti TPA / Belum</span><strong>${summary.attendedCount} / ${summary.notAttendedCount}</strong></div>
      <div class="kpi-box"><span>Sudah Memiliki Nilai</span><strong>${summary.scoredCount}</strong></div>
      <div class="kpi-box"><span>DITERIMA / BELUM DITERIMA</span><strong>${summary.acceptedCount} / ${summary.notAcceptedCount}</strong></div>
      <div class="kpi-box"><span>Nilai Tertinggi / Terendah</span><strong>${summary.highestScore ?? '-'} / ${summary.lowestScore ?? '-'}</strong></div>
      <div class="kpi-box"><span>Rata-Rata Nilai TPA</span><strong>${summary.averageScore ?? '-'}</strong></div>
    </div>

    <table>
      <thead>
        <tr>
          <th class="center" style="width: 34px;">No.</th>
          <th style="width: 118px;">Nomor Pendaftaran</th>
          <th>Nama Peserta</th>
          <th class="center" style="width: 78px;">Nilai TPA</th>
          <th class="center" style="width: 78px;">Batas Nilai</th>
          <th class="center" style="width: 118px;">Hasil Seleksi</th>
        </tr>
      </thead>
      <tbody>
        ${
          rowsHtml ||
          `<tr><td colspan="6" class="center" style="padding:18px;color:#64748B;">Belum ada data peserta pada filter ini.</td></tr>`
        }
      </tbody>
    </table>

    ${buildPrincipalSignatureBlockHtml(schoolName, principal, formatIndonesianDate(), settings)}
  `;

  return buildTpaDocumentShell(`Rekapitulasi TPA TA ${yearCode}`, settings, bodyHtml);
}

export async function downloadTpaRecapPdf(
  items: TpaParticipantRow[],
  summary: TpaSummaryStats,
  passingScore: number,
  yearCode: string,
  settings: SchoolSettingsData | null,
  waveLabel?: string,
) {
  const normalizedWaveLabel = waveLabel?.trim() || 'Semua Gelombang';
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const logoPng = await loadLogoDataUrlForPdf(settings?.logoData);
  const schoolName = settings?.schoolName || 'SMP Xaverius Metro';
  const principal = resolvePrincipal(settings);

  doc.setFillColor(16, 42, 86);
  doc.rect(0, 0, 210, 25, 'F');
  let textStartX = 14;
  if (logoPng) {
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(14, 4, 17, 17, 2, 2, 'F');
    doc.addImage(logoPng, 'PNG', 15, 5, 15, 15);
    textStartX = 35;
  }
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(schoolName.toUpperCase(), textStartX, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `${settings?.address || 'Jl. Jenderal Sudirman No. 12, Metro Pusat, Kota Metro'} · Telp: ${settings?.phone || '(0725) 41234'}`,
    textStartX,
    18,
  );

  doc.setTextColor(16, 42, 86);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(`REKAPITULASI NILAI TES POTENSI AKADEMIK (TPA) — TA ${yearCode}`, 14, 34);
  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `Gelombang: ${normalizedWaveLabel} | Total: ${summary.totalApplicants} | Mengikuti: ${summary.attendedCount} | Diterima: ${summary.acceptedCount} | Belum Diterima: ${summary.notAcceptedCount} | Batas Nilai: ${passingScore} | Rata-rata: ${summary.averageScore ?? '-'}`,
    14,
    39.5,
  );

  autoTable(doc, {
    startY: 44,
    head: [['No.', 'Nomor Pendaftaran', 'Nama Peserta', 'Nilai TPA', 'Batas Nilai', 'Hasil Seleksi']],
    body: items.map((item, idx) => [
      String(idx + 1),
      item.registrationNumber,
      item.fullName,
      item.score !== null ? String(item.score) : 'Belum Diinput',
      String(passingScore),
      formatTpaResultLabel(item.resultStatus),
    ]),
    styles: { fontSize: 8.5, cellPadding: 2.3 },
    headStyles: { fillColor: [16, 42, 86], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { cellWidth: 11, halign: 'center' },
      1: { cellWidth: 36 },
      3: { cellWidth: 22, halign: 'center', fontStyle: 'bold' },
      4: { cellWidth: 22, halign: 'center' },
      5: { cellWidth: 34, halign: 'center', fontStyle: 'bold' },
    },
  });

  let y =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120) + 12;
  if (y > 240) {
    doc.addPage();
    y = 24;
  }

  const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Metro, ${formatIndonesianDate()}`, 130, y);
  doc.setFont('helvetica', 'bold');
  doc.text(`Kepala ${schoolName}`, 130, y + 5);
  const principalStampData = resolveEffectivePrincipalStamp(settings?.signatureAssets);
  let recapPrincipalNameY = y + 28;
  if (principalStampData) {
    const stampPlacement = computeStampPdfPlacement(
      activeSig.officialStampConfig,
      130,
      y + 6,
    );
    recapPrincipalNameY = Math.max(recapPrincipalNameY, stampPlacement.topY + stampPlacement.sizeMm + 2.5);
    await addProportionalSigImage(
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
    await addProportionalSigImage(doc, activeSig.principalSignatureData, 148, y + 8, 36, 16);
  }
  doc.text(principal.name, 130, recapPrincipalNameY);
  if (principal.nip) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(`NIY. ${principal.nip}`, 130, recapPrincipalNameY + 5);
  }

  const waveSlug = normalizedWaveLabel.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  doc.save(`Rekap_Nilai_TPA_TA_${yearCode.replaceAll('/', '-')}_${waveSlug}.pdf`);
}

export function downloadTpaRecapExcel(
  items: TpaParticipantRow[],
  passingScore: number,
  yearCode: string,
  waveLabel?: string,
) {
  const normalizedWaveLabel = waveLabel?.trim() || 'Semua Gelombang';
  const rows = items.map((item, idx) => ({
    No: idx + 1,
    'Nomor Pendaftaran': item.registrationNumber,
    'Nama Peserta': item.fullName,
    'Asal Sekolah': item.originSchoolName,
    'Tahun Ajaran': item.academicYearCode,
    Gelombang: formatRegistrationWaveLabel(item.registrationWave),
    'Status TPA': item.hasAttended ? 'Sudah Mengikuti' : 'Belum Mengikuti',
    'Nilai TPA': item.score !== null ? item.score : 'Belum Diinput',
    'Batas Kelulusan': passingScore,
    'Hasil Seleksi': formatTpaResultLabel(item.resultStatus),
    Keterangan: item.manualOverrideReason || item.notes || '-',
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Rekapitulasi TPA');
  const waveSlug = normalizedWaveLabel.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  XLSX.writeFile(workbook, `Rekap_Nilai_TPA_TA_${yearCode.replaceAll('/', '-')}_${waveSlug}.xlsx`);
}

function resolveAnnouncementIntroText(
  announcementType: TpaAnnouncementType,
  yearCode: string,
  schoolName: string,
): string {
  if (announcementType === 'DITERIMA') {
    return `Berdasarkan hasil pelaksanaan Tes Potensi Akademik (TPA) Seleksi Penerimaan Murid Baru (SPMB) ${schoolName} Tahun Ajaran ${yearCode}, bersama ini diumumkan daftar peserta yang dinyatakan DITERIMA sebagai calon murid baru sebagai berikut:`;
  }
  if (announcementType === 'BELUM_DITERIMA') {
    return `Berdasarkan hasil pelaksanaan Tes Potensi Akademik (TPA) Seleksi Penerimaan Murid Baru (SPMB) ${schoolName} Tahun Ajaran ${yearCode}, bersama ini disampaikan daftar peserta dengan status BELUM DITERIMA sebagai berikut:`;
  }
  return `Berdasarkan hasil pelaksanaan Tes Potensi Akademik (TPA) Seleksi Penerimaan Murid Baru (SPMB) ${schoolName} Tahun Ajaran ${yearCode}, bersama ini diumumkan hasil seleksi peserta Tes Potensi Akademik sebagai berikut:`;
}

export interface PrintableAnnouncementData {
  announcementNumber: string;
  announcementDate: string;
  academicYearCode: string;
  announcementType: TpaAnnouncementType;
  documentType?: TpaDocumentType;
  showScores?: boolean;
  sortMode?: TpaAnnouncementSortMode;
  passingScoreSnapshot: number;
  principalName?: string | null;
  principalNip?: string | null;
  notes?: string | null;
  beritaAcaraMeta?: BeritaAcaraSavedMeta | null;
  snapshotItems: TpaAnnouncementSnapshotItem[];
}

function resolveDocumentType(
  announcement: PrintableAnnouncementData | TpaAnnouncementItem,
): TpaDocumentType {
  if (
    announcement.documentType === 'INDIVIDUAL' ||
    announcement.documentType === 'KOLEKTIF' ||
    announcement.documentType === 'BERITA_ACARA'
  ) {
    return announcement.documentType;
  }
  return announcement.snapshotItems.length === 1 ? 'INDIVIDUAL' : 'KOLEKTIF';
}

function formatBirthPlaceDate(item: TpaAnnouncementSnapshotItem): string | null {
  const place = item.birthPlace?.trim();
  const dateStr = item.birthDate?.trim() ? formatIndonesianDate(item.birthDate) : '';
  if (place && dateStr) return `${place}, ${dateStr}`;
  if (place) return place;
  if (dateStr) return dateStr;
  return null;
}

function formatGenderLabel(gender?: string | null): string | null {
  const g = (gender || '').trim().toUpperCase();
  if (!g) return null;
  if (g === 'L' || g === 'LAKI-LAKI' || g === 'LAKI_LAKI') return 'Laki-laki';
  if (g === 'P' || g === 'PEREMPUAN') return 'Perempuan';
  return gender || null;
}

function decisionBoxClass(status: string): string {
  if (status === 'DITERIMA') return 'decision-box decision-box-diterima';
  if (status === 'BELUM DITERIMA') return 'decision-box decision-box-belum';
  return 'decision-box decision-box-pending';
}

function buildIndividualLetterSectionHtml(
  item: TpaAnnouncementSnapshotItem,
  announcement: PrintableAnnouncementData | TpaAnnouncementItem,
  settings: SchoolSettingsData | null,
  schoolName: string,
  principal: { name: string; nip: string | null },
  formattedDate: string,
  showScores: boolean,
): string {
  const birthInfo = formatBirthPlaceDate(item);
  const genderLabel = formatGenderLabel(item.gender);
  const statusLabel = formatTpaResultLabel(item.resultStatus);
  const interviewScheduleText = formatInterviewScheduleText(item);

  const identityRows: Array<[string, string, boolean?]> = [
    ['Nomor Pendaftaran', item.registrationNumber, true],
    ['Nama Lengkap Peserta', item.fullName, false],
    ...(item.nisn ? [['NISN', item.nisn, true] as [string, string, boolean]] : []),
    ...(birthInfo ? [['Tempat, Tanggal Lahir', birthInfo, false] as [string, string, boolean]] : []),
    ...(genderLabel ? [['Jenis Kelamin', genderLabel, false] as [string, string, boolean]] : []),
    ['Asal Sekolah', item.originSchoolName || '-', false],
    ...(item.registrationPath
      ? [['Jalur Pendaftaran', item.registrationPath, false] as [string, string, boolean]]
      : []),
    ...(item.address ? [['Alamat', item.address, false] as [string, string, boolean]] : []),
    ...(interviewScheduleText
      ? [['Jadwal Wawancara', interviewScheduleText, false] as [string, string, boolean]]
      : []),
    ...(item.rank != null
      ? [['Peringkat Hasil Seleksi', `Peringkat ${item.rank}`, true] as [string, string, boolean]]
      : []),
    ...(showScores
      ? [
          [
            'Nilai Tes Potensi Akademik (TPA)',
            item.score !== null && item.score !== undefined ? String(item.score) : 'Belum Diinput',
            true,
          ] as [string, string, boolean],
        ]
      : []),
  ];

  const rowsMarkup = identityRows
    .map(
      ([label, val, isMono]) => `
        <tr>
          <td class="identity-label">${escapeHtml(label)}</td>
          <td class="${isMono ? 'mono' : ''}"><strong>${escapeHtml(val)}</strong></td>
        </tr>
      `,
    )
    .join('');

  const notesBlock = announcement.notes?.trim()
    ? `<div class="notes-box"><strong>Catatan / Informasi Lanjutan:</strong> ${escapeHtml(announcement.notes.trim())}</div>`
    : '';

  return `
    <div class="official-title-block">
      <h1>SURAT PENGUMUMAN HASIL TES POTENSI AKADEMIK (TPA)</h1>
      <h2>SPMB ${escapeHtml(schoolName.toUpperCase())}</h2>
      <p class="year-line">TAHUN AJARAN ${escapeHtml(announcement.academicYearCode)}</p>
      <p class="nomor-line">Nomor: ${escapeHtml(announcement.announcementNumber)}</p>
    </div>

    <p class="intro-text">
      Berdasarkan hasil pelaksanaan Tes Potensi Akademik (TPA) Seleksi Penerimaan Murid Baru (SPMB)
      ${escapeHtml(schoolName)} Tahun Ajaran ${escapeHtml(announcement.academicYearCode)}, Kepala
      ${escapeHtml(schoolName)} menerangkan bahwa calon murid baru dengan identitas sebagai berikut:
    </p>

    <table class="identity-table">
      <tbody>
        ${rowsMarkup}
      </tbody>
    </table>

    <div class="${decisionBoxClass(item.resultStatus)}">
      <p class="decision-caption">Keputusan Hasil Seleksi Tes Potensi Akademik (TPA)</p>
      <p class="decision-status">${escapeHtml(statusLabel)}</p>
    </div>

    ${notesBlock}

    <p class="intro-text" style="margin-top: 8px;">
      Demikian surat pengumuman hasil Tes Potensi Akademik ini diterbitkan dengan sebenarnya untuk diketahui dan dipergunakan sebagaimana mestinya.
    </p>

    ${buildPrincipalSignatureBlockHtml(schoolName, principal, formattedDate, settings)}
  `;
}

export function buildTpaAnnouncementPrintHtml(
  announcement: PrintableAnnouncementData | TpaAnnouncementItem,
  settings: SchoolSettingsData | null,
): string {
  const schoolName = settings?.schoolName || 'SMP Xaverius Metro';
  const principal = resolvePrincipal(
    settings,
    announcement.principalName,
    announcement.principalNip,
  );
  const dateParts = formatIndonesianDateParts(announcement.announcementDate);
  const formattedDate = dateParts.fullDate;
  const showScores = announcement.showScores !== false;
  const sortMode: TpaAnnouncementSortMode = announcement.sortMode || 'RANK_ASC';
  const docType = resolveDocumentType(announcement);
  const rankedItems = computeAnnouncementSnapshotWithRanks(
    announcement.snapshotItems,
    sortMode,
  );

  // 1. INDIVIDUAL LETTER FORMAT
  if (docType === 'INDIVIDUAL' && rankedItems.length > 0) {
    if (rankedItems.length === 1) {
      const bodyHtml = buildIndividualLetterSectionHtml(
        rankedItems[0],
        announcement,
        settings,
        schoolName,
        principal,
        formattedDate,
        showScores,
      );
      return buildTpaDocumentShell(
        `Surat Pengumuman TPA ${announcement.announcementNumber}`,
        settings,
        bodyHtml,
      );
    }

    // If manually chosen with >1 participant, print each individual letter on its own page
    const combinedPages = rankedItems
      .map((item, idx) => {
        const inner = buildIndividualLetterSectionHtml(
          item,
          announcement,
          settings,
          schoolName,
          principal,
          formattedDate,
          showScores,
        );
        const cls = idx < rankedItems.length - 1 ? 'page-break' : '';
        return `<div class="${cls}">${buildOfficialLetterheadHtml(settings)}${inner}</div>`;
      })
      .join('');

    return buildTpaDocumentShell(
      `Surat Pengumuman Individual TPA ${announcement.announcementNumber}`,
      null,
      combinedPages,
    );
  }

  const colSpanCount = showScores ? 7 : 6;
  const rowsHtml = rankedItems
    .map(
      (item, idx) => `
      <tr>
        <td class="center mono">${idx + 1}</td>
        <td class="center mono"><strong>${item.rank != null ? escapeHtml(item.rank) : '-'}</strong></td>
        <td class="mono">${escapeHtml(item.registrationNumber)}</td>
        <td><strong>${escapeHtml(item.fullName)}</strong></td>
        <td>${escapeHtml(item.originSchoolName || '-')}</td>
        ${
          showScores
            ? `<td class="center mono"><strong>${item.score !== null && item.score !== undefined ? escapeHtml(item.score) : 'Belum Diinput'}</strong></td>`
            : ''
        }
        <td class="center"><span class="${badgeClassForTpaStatus(item.resultStatus)}">${escapeHtml(formatTpaResultLabel(item.resultStatus))}</span></td>
      </tr>
    `,
    )
    .join('');

  const tableHtml = `
    <table style="table-layout: fixed;">
      <thead>
        <tr>
          <th class="center" style="width: ${showScores ? '32px' : '34px'};">No.</th>
          <th class="center" style="width: ${showScores ? '56px' : '62px'};">Peringkat</th>
          <th style="width: ${showScores ? '106px' : '116px'};">Nomor Pendaftaran</th>
          <th>Nama Peserta</th>
          <th style="width: ${showScores ? '21%' : '25%'};">Asal Sekolah</th>
          ${showScores ? '<th class="center" style="width: 62px;">Nilai TPA</th>' : ''}
          <th class="center" style="width: ${showScores ? '108px' : '118px'};">Keterangan</th>
        </tr>
      </thead>
      <tbody>
        ${
          rowsHtml ||
          `<tr><td colspan="${colSpanCount}" class="center" style="padding:18px;color:#64748B;">Belum ada peserta yang dipilih.</td></tr>`
        }
      </tbody>
    </table>
  `;

  const decodedNotes = decodeBeritaAcaraNotes(announcement.notes);
  const plainNotes = decodedNotes.notes;
  const notesBlock = plainNotes
    ? `<div class="notes-box"><strong>Catatan / Informasi Lanjutan:</strong> ${escapeHtml(plainNotes)}</div>`
    : '';

  // 2. BERITA ACARA FORMAT (Mempertahankan desain, kop, warna, font, margin, dan tata letak)
  if (docType === 'BERITA_ACARA') {
    const baMeta = normalizeBeritaAcaraMeta(
      announcement.beritaAcaraMeta ?? decodedNotes.meta,
      announcement.academicYearCode,
      rankedItems.length > 0,
    );
    const cleanWave = baMeta.waveName.replace(/^gelombang\s+/i, '').trim() || 'Pertama';
    const opening = buildBeritaAcaraOpeningParagraphs({
      templateType: baMeta.templateType,
      dateInput: announcement.announcementDate,
      waveName: cleanWave,
      academicYear: announcement.academicYearCode,
    });

    const secretary = resolveSecretary(settings);
    const treasurer = resolveTreasurer(settings);
    const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
    const principalSigSrc = activeSig.principalSignatureData;
    const secretarySigSrc = activeSig.secretarySignatureData;
    const secretaryStampSrc = resolveEffectiveSecretaryStamp(settings?.signatureAssets);
    const treasurerSigSrc = activeSig.treasurerSignatureData;
    const treasurerStampSrc = resolveEffectiveTreasurerStamp(settings?.signatureAssets);
    const officialStampSrc = resolveEffectivePrincipalStamp(settings?.signatureAssets);

    const agendaBlock =
      baMeta.templateType === 'RAPAT_TES_ONLINE'
        ? `
          <ol class="ba-list">
            ${baMeta.agendaItems.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
          </ol>
          <p class="intro-text">${escapeHtml(BERITA_ACARA_ATTENDEES_INTRO)}</p>
          <ol class="ba-list">
            ${baMeta.attendeesList.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
          </ol>
        `
        : '';

    const participantSection =
      baMeta.showParticipantTable && rankedItems.length > 0 ? tableHtml : '';

    const baStampStyle = officialStampSrc
      ? computeStampHtmlStyle(activeSig.officialStampConfig)
      : null;

    const sigColsHtml = `
      <div class="ba-sig-col">
        <p>Mengetahui,</p>
        <p class="sig-role">Kepala ${escapeHtml(schoolName)}</p>
        <div class="ba-sig-space">
          ${
            officialStampSrc && baStampStyle
              ? `<img src="${escapeHtml(officialStampSrc)}" alt="Stempel ${escapeHtml(schoolName)}" class="ba-stamp-img" style="width:${baStampStyle.sizePx}px;height:${baStampStyle.sizePx}px;opacity:${baStampStyle.opacity};" />`
              : ''
          }
          ${
            principalSigSrc
              ? `<img src="${escapeHtml(principalSigSrc)}" alt="Tanda tangan Kepala Sekolah" class="ba-sig-img" />`
              : ''
          }
        </div>
        <p class="sig-name">${escapeHtml(principal.name)}</p>
        ${principal.nip ? `<p class="sig-niy">NIY. ${escapeHtml(principal.nip)}</p>` : ''}
      </div>
      ${
        baMeta.includeTreasurerSignature
          ? `
        <div class="ba-sig-col">
          <p>&nbsp;</p>
          <p class="sig-role">Bendahara Sekolah</p>
          <div class="ba-sig-space">
            ${
              treasurerStampSrc
                ? `<img src="${escapeHtml(treasurerStampSrc)}" alt="Stempel Bendahara" class="ba-stamp-img"${baStampStyle ? ` style="width:${baStampStyle.sizePx}px;height:${baStampStyle.sizePx}px;opacity:${baStampStyle.opacity};"` : ''} />`
                : ''
            }
            ${
              treasurerSigSrc
                ? `<img src="${escapeHtml(treasurerSigSrc)}" alt="Tanda tangan Bendahara" class="ba-sig-img" />`
                : ''
            }
          </div>
          <p class="sig-name">${escapeHtml(treasurer.name)}</p>
          ${treasurer.niy ? `<p class="sig-niy">NIY. ${escapeHtml(treasurer.niy)}</p>` : ''}
        </div>
      `
          : ''
      }
      <div class="ba-sig-col">
        <p>Metro, ${escapeHtml(formattedDate)}</p>
        <p class="sig-role">Sekretaris SPMB</p>
        <div class="ba-sig-space">
          ${
            secretaryStampSrc
              ? `<img src="${escapeHtml(secretaryStampSrc)}" alt="Stempel Sekretaris" class="ba-stamp-img" />`
              : ''
          }
          ${
            secretarySigSrc
              ? `<img src="${escapeHtml(secretarySigSrc)}" alt="Tanda tangan Sekretaris" class="ba-sig-img" />`
              : ''
          }
        </div>
        <p class="sig-name">${escapeHtml(secretary.name)}</p>
        ${secretary.niy ? `<p class="sig-niy">NIY. ${escapeHtml(secretary.niy)}</p>` : ''}
      </div>
    `;

    const baBodyHtml = `
      <div class="official-title-block">
        <h1>BERITA ACARA</h1>
        ${
          baMeta.templateType === 'RAPAT_TES_ONLINE'
            ? `
              <h2>RAPAT PEMBAHASAN TES SPMB ONLINE</h2>
              <p class="year-line">GELOMBANG ${escapeHtml(cleanWave.toUpperCase())} · TAHUN AJARAN ${escapeHtml(announcement.academicYearCode)}</p>
            `
            : `
              <h2>HASIL SELEKSI TES POTENSI AKADEMIK (TPA)</h2>
              <p class="year-line">SPMB ${escapeHtml(schoolName.toUpperCase())} · TAHUN AJARAN ${escapeHtml(announcement.academicYearCode)}</p>
            `
        }
        <p class="nomor-line">Nomor: ${escapeHtml(announcement.announcementNumber)}</p>
      </div>

      <p class="intro-text">${escapeHtml(opening.openingParagraph)}</p>
      ${opening.secondaryParagraph ? `<p class="intro-text">${escapeHtml(opening.secondaryParagraph)}</p>` : ''}

      ${agendaBlock}

      ${participantSection}

      ${notesBlock}

      <p class="intro-text" style="margin-top: 8px;">
        ${escapeHtml(BERITA_ACARA_CLOSING_TEXT)}
      </p>

      <div class="ba-signatures">
        <div class="${baMeta.includeTreasurerSignature ? 'ba-sig-grid-3' : 'ba-sig-grid-2'}">
          ${sigColsHtml}
        </div>
      </div>
    `;

    return buildTpaDocumentShell(
      `Berita Acara SPMB ${announcement.announcementNumber}`,
      settings,
      baBodyHtml,
    );
  }

  // 3. PENGUMUMAN KOLEKTIF FORMAT
  const intro = resolveAnnouncementIntroText(
    announcement.announcementType,
    announcement.academicYearCode,
    schoolName,
  );
  const scheduledInterviews = rankedItems
    .map((item) => ({
      item,
      scheduleText: formatInterviewScheduleText(item),
    }))
    .filter((entry): entry is { item: TpaAnnouncementSnapshotItem; scheduleText: string } =>
      Boolean(entry.scheduleText),
    );
  const interviewScheduleBlock =
    scheduledInterviews.length > 0
      ? `
        <div class="notes-box">
          <strong>Jadwal Wawancara Peserta:</strong>
          <ul style="margin: 4px 0 0; padding-left: 18px;">
            ${scheduledInterviews
              .map(
                ({ item, scheduleText }) =>
                  `<li><span class="mono">${escapeHtml(item.registrationNumber)}</span> · <strong>${escapeHtml(item.fullName)}</strong>: ${escapeHtml(scheduleText)}</li>`,
              )
              .join('')}
          </ul>
        </div>
      `
      : '';

  const bodyHtml = `
    <div class="official-title-block">
      <h1>PENGUMUMAN HASIL TES POTENSI AKADEMIK (TPA)</h1>
      <h2>SPMB ${escapeHtml(schoolName.toUpperCase())}</h2>
      <p class="year-line">TAHUN AJARAN ${escapeHtml(announcement.academicYearCode)}</p>
      <p class="nomor-line">Nomor: ${escapeHtml(announcement.announcementNumber)}</p>
    </div>

    <p class="intro-text">${escapeHtml(intro)}</p>

    ${tableHtml}

    ${interviewScheduleBlock}

    ${notesBlock}

    <p class="intro-text" style="margin-top: 8px;">
      Demikian pengumuman ini disampaikan untuk menjadi perhatian dan dilaksanakan sebagaimana mestinya.
    </p>

    ${buildPrincipalSignatureBlockHtml(schoolName, principal, formattedDate, settings)}
  `;

  return buildTpaDocumentShell(
    `Pengumuman TPA ${announcement.announcementNumber}`,
    settings,
    bodyHtml,
  );
}

function drawPdfLetterhead(
  doc: jsPDF,
  logoPng: string | null,
  schoolName: string,
  settings: SchoolSettingsData | null,
) {
  doc.setFillColor(16, 42, 86);
  doc.rect(0, 0, 210, 26, 'F');
  let textStartX = 14;
  if (logoPng) {
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(14, 4, 18, 18, 2, 2, 'F');
    doc.addImage(logoPng, 'PNG', 15, 5, 16, 16);
    textStartX = 36;
  }
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text(schoolName.toUpperCase(), textStartX, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    settings?.address || 'Jl. Jenderal Sudirman No. 12, Metro Pusat, Kota Metro, Lampung',
    textStartX,
    16.5,
  );
  doc.text(
    `Telp: ${settings?.phone || '(0725) 41234'} · Email: ${settings?.email || 'spmb@smpxaveriusmetro.sch.id'}`,
    textStartX,
    21.5,
  );
}

async function addProportionalSigImage(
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
  const drawX = centerX - drawW / 2;
  const drawY = topY + (maxH - drawH) / 2;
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
      drawX,
      drawY,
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

export async function downloadTpaAnnouncementPdf(
  announcement: PrintableAnnouncementData | TpaAnnouncementItem,
  settings: SchoolSettingsData | null,
  options?: { fileName?: string },
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const logoPng = await loadLogoDataUrlForPdf(settings?.logoData);
  const schoolName = settings?.schoolName || 'SMP Xaverius Metro';
  const principal = resolvePrincipal(
    settings,
    announcement.principalName,
    announcement.principalNip,
  );
  const dateParts = formatIndonesianDateParts(announcement.announcementDate);
  const formattedDate = dateParts.fullDate;
  const showScores = announcement.showScores !== false;
  const sortMode: TpaAnnouncementSortMode = announcement.sortMode || 'RANK_ASC';
  const docType = resolveDocumentType(announcement);
  const rankedItems = computeAnnouncementSnapshotWithRanks(
    announcement.snapshotItems,
    sortMode,
  );

  const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);

  // 1. INDIVIDUAL LETTER PDF
  if (docType === 'INDIVIDUAL' && rankedItems.length > 0) {
    for (let index = 0; index < rankedItems.length; index++) {
      const item = rankedItems[index];
      if (index > 0) {
        doc.addPage();
      }
      drawPdfLetterhead(doc, logoPng, schoolName, settings);

      doc.setTextColor(16, 42, 86);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.text('SURAT PENGUMUMAN HASIL TES POTENSI AKADEMIK (TPA)', 105, 35, { align: 'center' });
      doc.setFontSize(10.5);
      doc.text(`SPMB ${schoolName.toUpperCase()}`, 105, 40.5, { align: 'center' });
      doc.setTextColor(51, 65, 85);
      doc.setFontSize(10);
      doc.text(`TAHUN AJARAN ${announcement.academicYearCode}`, 105, 45.5, { align: 'center' });
      doc.setTextColor(15, 23, 42);
      doc.setFontSize(9.5);
      doc.text(`Nomor: ${announcement.announcementNumber}`, 105, 51, { align: 'center' });
      doc.setDrawColor(16, 42, 86);
      doc.setLineWidth(0.5);
      doc.line(14, 54, 196, 54);

      const intro = `Berdasarkan hasil pelaksanaan Tes Potensi Akademik (TPA) Seleksi Penerimaan Murid Baru (SPMB) ${schoolName} Tahun Ajaran ${announcement.academicYearCode}, Kepala ${schoolName} menerangkan bahwa calon murid baru dengan identitas sebagai berikut:`;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      const wrappedIntro = doc.splitTextToSize(intro, 182);
      doc.text(wrappedIntro, 14, 60);
      const tableStartY = 60 + wrappedIntro.length * 4.5 + 3;

      const birthInfo = formatBirthPlaceDate(item);
      const genderLabel = formatGenderLabel(item.gender);
      const interviewScheduleText = formatInterviewScheduleText(item);
      const identityBody: string[][] = [
        ['Nomor Pendaftaran', item.registrationNumber],
        ['Nama Lengkap Peserta', item.fullName],
        ...(item.nisn ? [['NISN', item.nisn]] : []),
        ...(birthInfo ? [['Tempat, Tanggal Lahir', birthInfo]] : []),
        ...(genderLabel ? [['Jenis Kelamin', genderLabel]] : []),
        ['Asal Sekolah', item.originSchoolName || '-'],
        ...(item.registrationPath ? [['Jalur Pendaftaran', item.registrationPath]] : []),
        ...(item.address ? [['Alamat', item.address]] : []),
        ...(interviewScheduleText ? [['Jadwal Wawancara', interviewScheduleText]] : []),
        ...(item.rank != null ? [['Peringkat Hasil Seleksi', `Peringkat ${item.rank}`]] : []),
        ...(showScores
          ? [
              [
                'Nilai Tes Potensi Akademik (TPA)',
                item.score !== null && item.score !== undefined
                  ? String(item.score)
                  : 'Belum Diinput',
              ],
            ]
          : []),
      ];

      autoTable(doc, {
        startY: tableStartY,
        body: identityBody,
        theme: 'grid',
        styles: { fontSize: 9, cellPadding: 2.8, valign: 'middle' },
        columnStyles: {
          0: { cellWidth: 62, fillColor: [248, 250, 252], fontStyle: 'bold', textColor: [16, 42, 86] },
          1: { cellWidth: 120, fontStyle: 'bold', textColor: [15, 23, 42] },
        },
      });

      let y =
        ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120) +
        8;

      const statusLabel = formatTpaResultLabel(item.resultStatus);
      const isAccepted = item.resultStatus === 'DITERIMA';
      const isNotAccepted = item.resultStatus === 'BELUM DITERIMA';
      doc.setFillColor(
        isAccepted ? 236 : isNotAccepted ? 254 : 248,
        isAccepted ? 253 : isNotAccepted ? 242 : 250,
        isAccepted ? 245 : isNotAccepted ? 242 : 252,
      );
      doc.setDrawColor(
        isAccepted ? 16 : isNotAccepted ? 239 : 148,
        isAccepted ? 185 : isNotAccepted ? 68 : 163,
        isAccepted ? 129 : isNotAccepted ? 68 : 184,
      );
      doc.roundedRect(14, y, 182, 18, 2, 2, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(
        isAccepted ? 6 : isNotAccepted ? 153 : 51,
        isAccepted ? 95 : isNotAccepted ? 27 : 65,
        isAccepted ? 70 : isNotAccepted ? 27 : 85,
      );
      doc.text('KEPUTUSAN HASIL SELEKSI TES POTENSI AKADEMIK (TPA)', 105, y + 6, {
        align: 'center',
      });
      doc.setFontSize(14);
      doc.text(statusLabel, 105, y + 13.5, { align: 'center' });
      y += 24;

      if (announcement.notes?.trim()) {
        const noteLines = doc.splitTextToSize(`Catatan: ${announcement.notes.trim()}`, 178);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(51, 65, 85);
        doc.text(noteLines, 14, y);
        y += noteLines.length * 4.2 + 5;
      }

      if (y > 230) {
        doc.addPage();
        y = 24;
      }

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      const closingLines = doc.splitTextToSize(
        'Demikian surat pengumuman hasil Tes Potensi Akademik ini diterbitkan dengan sebenarnya untuk diketahui dan dipergunakan sebagaimana mestinya.',
        182,
      );
      doc.text(closingLines, 14, y);
      y += closingLines.length * 4.5 + 8;

      doc.text(`Metro, ${formattedDate}`, 128, y);
      doc.setFont('helvetica', 'bold');
      doc.text(`Kepala ${schoolName}`, 128, y + 5.5);
      const principalStampData = resolveEffectivePrincipalStamp(settings?.signatureAssets);
      let indPrincipalNameY = y + 29;
      if (principalStampData) {
        const stampPlacement = computeStampPdfPlacement(
          activeSig.officialStampConfig,
          128,
          y + 6.5,
        );
        indPrincipalNameY = Math.max(indPrincipalNameY, stampPlacement.topY + stampPlacement.sizeMm + 2.5);
        await addProportionalSigImage(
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
        await addProportionalSigImage(doc, activeSig.principalSignatureData, 146, y + 8.5, 36, 16);
      }
      doc.text(principal.name, 128, indPrincipalNameY);
      if (principal.nip) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.8);
        doc.text(`NIY. ${principal.nip}`, 128, indPrincipalNameY + 5.5);
      }
    }

    const yearSlug = announcement.academicYearCode.replaceAll('/', '-');
    const dateSlug = announcement.announcementDate.slice(0, 10);
    const customName = options?.fileName?.trim();
    doc.save(
      customName && customName.toLowerCase().endsWith('.pdf')
        ? customName
        : `Surat_Pengumuman_Individual_TPA_TA_${yearSlug}_${dateSlug}.pdf`,
    );
    return;
  }

  // 2. BERITA ACARA PDF
  if (docType === 'BERITA_ACARA') {
    const decodedNotes = decodeBeritaAcaraNotes(announcement.notes);
    const plainNotes = decodedNotes.notes;
    const baMeta = normalizeBeritaAcaraMeta(
      announcement.beritaAcaraMeta ?? decodedNotes.meta,
      announcement.academicYearCode,
      rankedItems.length > 0,
    );
    const cleanWave = baMeta.waveName.replace(/^gelombang\s+/i, '').trim() || 'Pertama';
    const opening = buildBeritaAcaraOpeningParagraphs({
      templateType: baMeta.templateType,
      dateInput: announcement.announcementDate,
      waveName: cleanWave,
      academicYear: announcement.academicYearCode,
    });

    drawPdfLetterhead(doc, logoPng, schoolName, settings);

    doc.setTextColor(16, 42, 86);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12.5);
    doc.text('BERITA ACARA', 105, 35, { align: 'center' });
    doc.setFontSize(10.5);
    if (baMeta.templateType === 'RAPAT_TES_ONLINE') {
      doc.text('RAPAT PEMBAHASAN TES SPMB ONLINE', 105, 40.5, { align: 'center' });
      doc.setTextColor(51, 65, 85);
      doc.setFontSize(9.5);
      doc.text(
        `GELOMBANG ${cleanWave.toUpperCase()} · TAHUN AJARAN ${announcement.academicYearCode}`,
        105,
        45.5,
        { align: 'center' },
      );
    } else {
      doc.text('HASIL SELEKSI TES POTENSI AKADEMIK (TPA)', 105, 40.5, { align: 'center' });
      doc.setTextColor(51, 65, 85);
      doc.setFontSize(9.5);
      doc.text(
        `SPMB ${schoolName.toUpperCase()} · TAHUN AJARAN ${announcement.academicYearCode}`,
        105,
        45.5,
        { align: 'center' },
      );
    }
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(9.5);
    doc.text(`Nomor: ${announcement.announcementNumber}`, 105, 51, { align: 'center' });
    doc.setDrawColor(16, 42, 86);
    doc.setLineWidth(0.5);
    doc.line(14, 54, 196, 54);

    let y = 60;
    const ensureSpace = (needed: number) => {
      if (y + needed > 278) {
        doc.addPage();
        y = 20;
      }
    };

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    const wrappedOpen = doc.splitTextToSize(opening.openingParagraph, 182);
    doc.text(wrappedOpen, 14, y);
    y += wrappedOpen.length * 4.5 + 3;

    if (opening.secondaryParagraph) {
      const wrappedSecond = doc.splitTextToSize(opening.secondaryParagraph, 182);
      ensureSpace(wrappedSecond.length * 4.5 + 4);
      doc.text(wrappedSecond, 14, y);
      y += wrappedSecond.length * 4.5 + 3;
    }

    if (baMeta.templateType === 'RAPAT_TES_ONLINE') {
      baMeta.agendaItems.forEach((item, idx) => {
        const lines = doc.splitTextToSize(item, 174);
        ensureSpace(lines.length * 4.4 + 2);
        doc.text(`${idx + 1}.`, 16, y);
        doc.text(lines, 22, y);
        y += lines.length * 4.4 + 1.5;
      });
      y += 2;

      const wrappedAttIntro = doc.splitTextToSize(BERITA_ACARA_ATTENDEES_INTRO, 182);
      ensureSpace(wrappedAttIntro.length * 4.4 + 3);
      doc.text(wrappedAttIntro, 14, y);
      y += wrappedAttIntro.length * 4.4 + 2;

      baMeta.attendeesList.forEach((item, idx) => {
        const lines = doc.splitTextToSize(item, 174);
        ensureSpace(lines.length * 4.4 + 2);
        doc.text(`${idx + 1}.`, 16, y);
        doc.text(lines, 22, y);
        y += lines.length * 4.4 + 1.5;
      });
      y += 3;
    }

    if (baMeta.showParticipantTable && rankedItems.length > 0) {
      const headRow = showScores
        ? [['No.', 'Peringkat', 'Nomor Pendaftaran', 'Nama Peserta', 'Asal Sekolah', 'Nilai TPA', 'Keterangan']]
        : [['No.', 'Peringkat', 'Nomor Pendaftaran', 'Nama Peserta', 'Asal Sekolah', 'Keterangan']];

      const bodyRows = rankedItems.map((item, idx) => {
        const base = [
          String(idx + 1),
          item.rank != null ? String(item.rank) : '-',
          item.registrationNumber,
          item.fullName,
          item.originSchoolName || '-',
        ];
        if (showScores) {
          base.push(
            item.score !== null && item.score !== undefined ? String(item.score) : 'Belum Diinput',
          );
        }
        base.push(formatTpaResultLabel(item.resultStatus));
        return base;
      });

      const statusColIndex = showScores ? 6 : 5;

      autoTable(doc, {
        startY: y,
        head: headRow,
        body: bodyRows,
        styles: { fontSize: 8.3, cellPadding: 2.3, valign: 'middle' },
        headStyles: { fillColor: [16, 42, 86], textColor: 255, fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: showScores
          ? {
              0: { cellWidth: 10, halign: 'center' },
              1: { cellWidth: 17, halign: 'center', fontStyle: 'bold' },
              2: { cellWidth: 31 },
              3: { cellWidth: 42 },
              4: { cellWidth: 36 },
              5: { cellWidth: 18, halign: 'center', fontStyle: 'bold' },
              6: { cellWidth: 28, halign: 'center', fontStyle: 'bold' },
            }
          : {
              0: { cellWidth: 11, halign: 'center' },
              1: { cellWidth: 19, halign: 'center', fontStyle: 'bold' },
              2: { cellWidth: 35 },
              3: { cellWidth: 47 },
              4: { cellWidth: 40 },
              5: { cellWidth: 30, halign: 'center', fontStyle: 'bold' },
            },
        didParseCell(data) {
          if (data.section === 'body' && data.column.index === statusColIndex) {
            const val = String(data.cell.raw || '');
            if (val === 'DITERIMA') {
              data.cell.styles.textColor = [22, 101, 52];
            } else if (val === 'BELUM DITERIMA') {
              data.cell.styles.textColor = [153, 27, 27];
            }
          }
        },
      });

      y =
        ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 30) +
        6;
    }

    if (plainNotes) {
      const noteLines = doc.splitTextToSize(`Catatan: ${plainNotes}`, 178);
      ensureSpace(noteLines.length * 4.2 + 5);
      doc.setFontSize(8.5);
      doc.setTextColor(51, 65, 85);
      doc.text(noteLines, 14, y);
      y += noteLines.length * 4.2 + 5;
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    const wrappedClosing = doc.splitTextToSize(BERITA_ACARA_CLOSING_TEXT, 182);
    ensureSpace(wrappedClosing.length * 4.5 + 8);
    doc.text(wrappedClosing, 14, y);
    y += wrappedClosing.length * 4.5 + 8;

    if (y > 220) {
      doc.addPage();
      y = 24;
    }

    const secretary = resolveSecretary(settings);
    const treasurer = resolveTreasurer(settings);

    const sigCols: Array<{
      topLine: string;
      roleLine: string;
      name: string;
      niy: string | null;
      sigData?: string | null;
      stampData?: string | null;
      centerX: number;
    }> = baMeta.includeTreasurerSignature
      ? [
          {
            topLine: 'Mengetahui,',
            roleLine: `Kepala ${schoolName}`,
            name: principal.name,
            niy: principal.nip,
            sigData: activeSig.principalSignatureData,
            stampData: resolveEffectivePrincipalStamp(settings?.signatureAssets),
            centerX: 43,
          },
          {
            topLine: '',
            roleLine: 'Bendahara Sekolah',
            name: treasurer.name,
            niy: treasurer.niy,
            sigData: activeSig.treasurerSignatureData,
            stampData: resolveEffectiveTreasurerStamp(settings?.signatureAssets),
            centerX: 105,
          },
          {
            topLine: `Metro, ${formattedDate}`,
            roleLine: 'Sekretaris SPMB',
            name: secretary.name,
            niy: secretary.niy,
            sigData: activeSig.secretarySignatureData,
            stampData: resolveEffectiveSecretaryStamp(settings?.signatureAssets),
            centerX: 167,
          },
        ]
      : [
          {
            topLine: 'Mengetahui,',
            roleLine: `Kepala ${schoolName}`,
            name: principal.name,
            niy: principal.nip,
            sigData: activeSig.principalSignatureData,
            stampData: resolveEffectivePrincipalStamp(settings?.signatureAssets),
            centerX: 54,
          },
          {
            topLine: `Metro, ${formattedDate}`,
            roleLine: 'Sekretaris SPMB',
            name: secretary.name,
            niy: secretary.niy,
            sigData: activeSig.secretarySignatureData,
            stampData: resolveEffectiveSecretaryStamp(settings?.signatureAssets),
            centerX: 156,
          },
        ];

    for (const col of sigCols) {
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      if (col.topLine) {
        doc.text(col.topLine, col.centerX, y, { align: 'center' });
      }
      doc.setTextColor(16, 42, 86);
      doc.setFont('helvetica', 'bold');
      doc.text(col.roleLine, col.centerX, y + 5, { align: 'center' });

      let colNameY = y + 29;
      if (col.stampData) {
        if (col.roleLine !== 'Sekretaris SPMB') {
          const stampPlacement = computeStampPdfPlacement(
            activeSig.officialStampConfig,
            col.centerX - 20,
            y + 6,
          );
          colNameY = Math.max(colNameY, stampPlacement.topY + stampPlacement.sizeMm + 2.5);
          await addProportionalSigImage(
            doc,
            col.stampData,
            stampPlacement.centerX,
            stampPlacement.topY,
            stampPlacement.sizeMm,
            stampPlacement.sizeMm,
            stampPlacement.opacity,
            'stamp',
          );
        } else {
          await addProportionalSigImage(doc, col.stampData, col.centerX - 13, y + 6, 22, 22, 0.96, 'stamp');
        }
      }
      if (col.sigData) {
        const isTreasurer = col.roleLine === 'Bendahara Sekolah';
        await addProportionalSigImage(
          doc,
          col.sigData,
          isTreasurer && col.stampData && activeSig.officialStampConfig.positionPreset === 'LEFT_OVERLAP'
            ? col.centerX + 5
            : col.centerX,
          y + 7,
          isTreasurer ? 46 : 40,
          isTreasurer ? 19 : 18,
          1,
          'signature',
        );
      }

      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.text(col.name, col.centerX, colNameY, { align: 'center' });
      if (col.niy) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.2);
        doc.setTextColor(51, 65, 85);
        doc.text(`NIY. ${col.niy}`, col.centerX, colNameY + 5, { align: 'center' });
      }
    }

    const yearSlug = announcement.academicYearCode.replaceAll('/', '-');
    const dateSlug = announcement.announcementDate.slice(0, 10);
    doc.save(`Berita_Acara_SPMB_TA_${yearSlug}_${dateSlug}.pdf`);
    return;
  }

  // 3. PENGUMUMAN KOLEKTIF PDF
  drawPdfLetterhead(doc, logoPng, schoolName, settings);

  doc.setTextColor(16, 42, 86);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('PENGUMUMAN HASIL TES POTENSI AKADEMIK (TPA)', 105, 35, { align: 'center' });
  doc.setFontSize(10.5);
  doc.text(`SPMB ${schoolName.toUpperCase()}`, 105, 40.5, { align: 'center' });
  doc.setTextColor(51, 65, 85);
  doc.setFontSize(10);
  doc.text(`TAHUN AJARAN ${announcement.academicYearCode}`, 105, 45.5, { align: 'center' });
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9.5);
  doc.text(`Nomor: ${announcement.announcementNumber}`, 105, 51, { align: 'center' });
  doc.setDrawColor(16, 42, 86);
  doc.setLineWidth(0.5);
  doc.line(14, 54, 196, 54);

  const introText = resolveAnnouncementIntroText(
    announcement.announcementType,
    announcement.academicYearCode,
    schoolName,
  );
  const introStartY = 60;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const wrappedIntro = doc.splitTextToSize(introText, 182);
  doc.text(wrappedIntro, 14, introStartY);
  const tableStartY = introStartY + wrappedIntro.length * 4.4 + 3;

  const headRow = showScores
    ? [['No.', 'Peringkat', 'Nomor Pendaftaran', 'Nama Peserta', 'Asal Sekolah', 'Nilai TPA', 'Keterangan']]
    : [['No.', 'Peringkat', 'Nomor Pendaftaran', 'Nama Peserta', 'Asal Sekolah', 'Keterangan']];

  const bodyRows = rankedItems.map((item, idx) => {
    const base = [
      String(idx + 1),
      item.rank != null ? String(item.rank) : '-',
      item.registrationNumber,
      item.fullName,
      item.originSchoolName || '-',
    ];
    if (showScores) {
      base.push(
        item.score !== null && item.score !== undefined ? String(item.score) : 'Belum Diinput',
      );
    }
    base.push(formatTpaResultLabel(item.resultStatus));
    return base;
  });

  const statusColIndex = showScores ? 6 : 5;

  autoTable(doc, {
    startY: tableStartY,
    head: headRow,
    body: bodyRows,
    styles: { fontSize: 8.3, cellPadding: 2.3, valign: 'middle' },
    headStyles: { fillColor: [16, 42, 86], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: showScores
      ? {
          0: { cellWidth: 10, halign: 'center' },
          1: { cellWidth: 17, halign: 'center', fontStyle: 'bold' },
          2: { cellWidth: 31 },
          3: { cellWidth: 42 },
          4: { cellWidth: 36 },
          5: { cellWidth: 18, halign: 'center', fontStyle: 'bold' },
          6: { cellWidth: 28, halign: 'center', fontStyle: 'bold' },
        }
      : {
          0: { cellWidth: 11, halign: 'center' },
          1: { cellWidth: 19, halign: 'center', fontStyle: 'bold' },
          2: { cellWidth: 35 },
          3: { cellWidth: 47 },
          4: { cellWidth: 40 },
          5: { cellWidth: 30, halign: 'center', fontStyle: 'bold' },
        },
    didParseCell(data) {
      if (data.section === 'body' && data.column.index === statusColIndex) {
        const val = String(data.cell.raw || '');
        if (val === 'DITERIMA') {
          data.cell.styles.textColor = [22, 101, 52];
        } else if (val === 'BELUM DITERIMA') {
          data.cell.styles.textColor = [153, 27, 27];
        }
      }
    },
  });

  let y =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 130) + 8;

  const scheduledInterviews = rankedItems
    .map((item) => ({ item, scheduleText: formatInterviewScheduleText(item) }))
    .filter((entry): entry is { item: TpaAnnouncementSnapshotItem; scheduleText: string } =>
      Boolean(entry.scheduleText),
    );
  if (scheduledInterviews.length > 0) {
    if (y > 250) {
      doc.addPage();
      y = 24;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(16, 42, 86);
    doc.text('Jadwal Wawancara Peserta:', 14, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    for (const { item, scheduleText } of scheduledInterviews) {
      const line = `• ${item.registrationNumber} - ${item.fullName}: ${scheduleText}`;
      const wrapped = doc.splitTextToSize(line, 180);
      if (y + wrapped.length * 4.2 > 272) {
        doc.addPage();
        y = 24;
      }
      doc.text(wrapped, 16, y);
      y += wrapped.length * 4.2 + 1;
    }
    y += 3;
  }

  if (announcement.notes?.trim()) {
    const noteLines = doc.splitTextToSize(`Catatan: ${announcement.notes.trim()}`, 178);
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(noteLines, 14, y);
    y += noteLines.length * 4.2 + 5;
  }

  if (y > 230) {
    doc.addPage();
    y = 24;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  const closingText =
    'Demikian pengumuman ini disampaikan untuk menjadi perhatian dan dilaksanakan sebagaimana mestinya.';
  const wrappedClosing = doc.splitTextToSize(closingText, 182);
  doc.text(wrappedClosing, 14, y);
  y += wrappedClosing.length * 4.5 + 8;

  doc.text(`Metro, ${formattedDate}`, 128, y);
  doc.setFont('helvetica', 'bold');
  doc.text(`Kepala ${schoolName}`, 128, y + 5.5);
  const principalStampData = resolveEffectivePrincipalStamp(settings?.signatureAssets);
  let colPrincipalNameY = y + 29;
  if (principalStampData) {
    const stampPlacement = computeStampPdfPlacement(
      activeSig.officialStampConfig,
      128,
      y + 6.5,
    );
    colPrincipalNameY = Math.max(colPrincipalNameY, stampPlacement.topY + stampPlacement.sizeMm + 2.5);
    await addProportionalSigImage(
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
    await addProportionalSigImage(doc, activeSig.principalSignatureData, 146, y + 8.5, 36, 16);
  }
  doc.text(principal.name, 128, colPrincipalNameY);
  if (principal.nip) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.text(`NIY. ${principal.nip}`, 128, colPrincipalNameY + 5.5);
  }

  const typeSlug = formatTpaAnnouncementTypeLabel(announcement.announcementType)
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  const yearSlug = announcement.academicYearCode.replaceAll('/', '-');
  const dateSlug = announcement.announcementDate.slice(0, 10);
  doc.save(`Pengumuman_Kolektif_TPA_${typeSlug}_TA_${yearSlug}_${dateSlug}.pdf`);
}
