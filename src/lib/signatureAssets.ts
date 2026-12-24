import type { FeeConfig } from './finance.ts';

export type StampPositionPreset = 'LEFT_OVERLAP' | 'CENTER_OVERLAP' | 'RIGHT_OVERLAP';

export interface StampPlacementConfig {
  positionPreset: StampPositionPreset;
  offsetXMm: number;
  offsetYMm: number;
  sizeMm: number;
  opacity: number;
}

export const DEFAULT_STAMP_PLACEMENT: StampPlacementConfig = {
  positionPreset: 'LEFT_OVERLAP',
  offsetXMm: 0,
  offsetYMm: 0,
  sizeMm: 24,
  opacity: 0.96,
};

export const STAMP_MIN_SIZE_MM = 14;
export const STAMP_MAX_SIZE_MM = 34;
export const STAMP_MIN_OPACITY = 0.45;
export const STAMP_MAX_OPACITY = 1;
const CSS_PX_PER_MM = 3.7795275591;

export interface SchoolSignatureAssets {
  principalSignatureData: string | null;
  principalSignatureActive: boolean;
  officialStampData: string | null;
  officialStampActive: boolean;
  officialStampConfig?: StampPlacementConfig;
  officialStampDriveFileId?: string | null;
  officialStampDriveFileName?: string | null;
  officialStampDriveFolderId?: string | null;
  officialStampDriveFolderName?: string | null;
  officialStampDriveUrl?: string | null;
  officialStampUploadedAt?: string | null;
  officialStampUploadedBy?: string | null;
  secretarySignatureData: string | null;
  secretarySignatureActive: boolean;
  secretaryStampData: string | null;
  secretaryStampActive: boolean;
  treasurerSignatureData: string | null;
  treasurerSignatureActive: boolean;
  treasurerStampData: string | null;
  treasurerStampActive: boolean;
}

export interface ActiveSchoolSignatureAssets {
  principalSignatureData: string | null;
  officialStampData: string | null;
  officialStampConfig: StampPlacementConfig;
  secretarySignatureData: string | null;
  secretaryStampData: string | null;
  treasurerSignatureData: string | null;
  treasurerStampData: string | null;
}

export const DEFAULT_SIGNATURE_ASSETS: SchoolSignatureAssets = {
  principalSignatureData: null,
  principalSignatureActive: true,
  officialStampData: null,
  officialStampActive: true,
  officialStampConfig: { ...DEFAULT_STAMP_PLACEMENT },
  officialStampDriveFileId: null,
  officialStampDriveFileName: null,
  officialStampDriveFolderId: null,
  officialStampDriveFolderName: null,
  officialStampDriveUrl: null,
  officialStampUploadedAt: null,
  officialStampUploadedBy: null,
  secretarySignatureData: null,
  secretarySignatureActive: true,
  secretaryStampData: null,
  secretaryStampActive: true,
  treasurerSignatureData: null,
  treasurerSignatureActive: true,
  treasurerStampData: null,
  treasurerStampActive: true,
};

const DATA_URL_IMAGE_REGEX = /^data:image\/(png|jpe?g);base64,[A-Za-z0-9+/=\s]+$/i;
const MAX_SIGNATURE_DATA_URL_LENGTH = 3_200_000; // ~2.2MB binary PNG/JPG

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num * 100) / 100));
}

export function sanitizeStampPlacementConfig(
  raw: unknown,
): StampPlacementConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_STAMP_PLACEMENT };
  }
  const obj = raw as Record<string, unknown>;
  const presetRaw = typeof obj.positionPreset === 'string' ? obj.positionPreset : '';
  const positionPreset: StampPositionPreset =
    presetRaw === 'CENTER_OVERLAP' || presetRaw === 'RIGHT_OVERLAP' || presetRaw === 'LEFT_OVERLAP'
      ? presetRaw
      : DEFAULT_STAMP_PLACEMENT.positionPreset;

  return {
    positionPreset,
    offsetXMm: clampNumber(obj.offsetXMm, -15, 25, DEFAULT_STAMP_PLACEMENT.offsetXMm),
    offsetYMm: clampNumber(obj.offsetYMm, -10, 10, DEFAULT_STAMP_PLACEMENT.offsetYMm),
    sizeMm: clampNumber(
      obj.sizeMm,
      STAMP_MIN_SIZE_MM,
      STAMP_MAX_SIZE_MM,
      DEFAULT_STAMP_PLACEMENT.sizeMm,
    ),
    opacity: clampNumber(
      obj.opacity,
      STAMP_MIN_OPACITY,
      STAMP_MAX_OPACITY,
      DEFAULT_STAMP_PLACEMENT.opacity,
    ),
  };
}

export function computeStampHtmlStyle(config?: Partial<StampPlacementConfig> | null): {
  leftPx: number;
  topPx: number;
  sizePx: number;
  opacity: number;
  spaceHeightPx: number;
  sigOffsetLeftPx: number;
} {
  const c = sanitizeStampPlacementConfig(config);
  const sizePx = Math.round(c.sizeMm * CSS_PX_PER_MM);
  const spaceHeightPx = Math.max(74, sizePx + 8);
  const baseLeftPx =
    c.positionPreset === 'RIGHT_OVERLAP'
      ? Math.round(28 * CSS_PX_PER_MM)
      : c.positionPreset === 'CENTER_OVERLAP'
        ? Math.round(13 * CSS_PX_PER_MM)
        : 0;
  const rawTopPx = Math.round((spaceHeightPx - sizePx) / 2 + c.offsetYMm * CSS_PX_PER_MM);
  const safeTopPx = Math.max(0, Math.min(rawTopPx, spaceHeightPx - sizePx));
  const sigOffsetLeftPx = c.positionPreset === 'LEFT_OVERLAP' ? Math.round(sizePx * 0.28) : 0;
  return {
    leftPx: Math.max(-8, Math.round(baseLeftPx + c.offsetXMm * CSS_PX_PER_MM)),
    topPx: safeTopPx,
    sizePx,
    opacity: c.opacity,
    spaceHeightPx,
    sigOffsetLeftPx,
  };
}

export function computeStampPdfPlacement(
  config: Partial<StampPlacementConfig> | null | undefined,
  sigAreaLeftX: number,
  sigAreaTopY: number,
): {
  centerX: number;
  topY: number;
  sizeMm: number;
  opacity: number;
} {
  const c = sanitizeStampPlacementConfig(config);
  const baseOffsetFromLeft =
    c.positionPreset === 'RIGHT_OVERLAP'
      ? 31
      : c.positionPreset === 'CENTER_OVERLAP'
        ? 18
        : 8;
  return {
    centerX: sigAreaLeftX + baseOffsetFromLeft + c.offsetXMm,
    topY: sigAreaTopY + c.offsetYMm,
    sizeMm: c.sizeMm,
    opacity: c.opacity,
  };
}

export function validateSignatureImageDataUrl(
  value: unknown,
  label = 'Gambar',
): { valid: true; value: string | null } | { valid: false; error: string } {
  if (value === null || value === undefined) {
    return { valid: true, value: null };
  }
  if (typeof value !== 'string') {
    return { valid: false, error: `${label} harus berupa data gambar PNG, JPG, atau JPEG.` };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { valid: true, value: null };
  }
  if (trimmed.length > MAX_SIGNATURE_DATA_URL_LENGTH) {
    return {
      valid: false,
      error: `Ukuran file ${label} terlalu besar. Maksimal ukuran gambar adalah 2 MB.`,
    };
  }
  if (!DATA_URL_IMAGE_REGEX.test(trimmed)) {
    return {
      valid: false,
      error: `Format ${label} tidak didukung. Gunakan file gambar PNG, JPG, atau JPEG.`,
    };
  }
  return { valid: true, value: trimmed };
}

function pickOptionalString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed ? trimmed : null;
}

export function extractSignatureAssetsFromFeeConfig(
  rawFeeConfig: unknown,
): SchoolSignatureAssets {
  if (!rawFeeConfig || typeof rawFeeConfig !== 'object') {
    return {
      ...DEFAULT_SIGNATURE_ASSETS,
      officialStampConfig: { ...DEFAULT_STAMP_PLACEMENT },
    };
  }
  const rawMeta = (rawFeeConfig as Record<string, unknown>)._signatureAssets;
  if (!rawMeta || typeof rawMeta !== 'object') {
    return {
      ...DEFAULT_SIGNATURE_ASSETS,
      officialStampConfig: { ...DEFAULT_STAMP_PLACEMENT },
    };
  }
  const m = rawMeta as Record<string, unknown>;
  const pick = (val: unknown): string | null => {
    const check = validateSignatureImageDataUrl(val);
    return check.valid ? check.value : null;
  };
  return {
    principalSignatureData: pick(m.principalSignatureData),
    principalSignatureActive: m.principalSignatureActive !== false,
    officialStampData: pick(m.officialStampData),
    officialStampActive: m.officialStampActive !== false,
    officialStampConfig: sanitizeStampPlacementConfig(m.officialStampConfig),
    officialStampDriveFileId: pickOptionalString(m.officialStampDriveFileId),
    officialStampDriveFileName: pickOptionalString(m.officialStampDriveFileName),
    officialStampDriveFolderId: pickOptionalString(m.officialStampDriveFolderId),
    officialStampDriveFolderName: pickOptionalString(m.officialStampDriveFolderName),
    officialStampDriveUrl: pickOptionalString(m.officialStampDriveUrl),
    officialStampUploadedAt: pickOptionalString(m.officialStampUploadedAt),
    officialStampUploadedBy: pickOptionalString(m.officialStampUploadedBy),
    secretarySignatureData: pick(m.secretarySignatureData),
    secretarySignatureActive: m.secretarySignatureActive !== false,
    secretaryStampData: pick(m.secretaryStampData),
    secretaryStampActive: m.secretaryStampActive !== false,
    treasurerSignatureData: pick(m.treasurerSignatureData),
    treasurerSignatureActive: m.treasurerSignatureActive !== false,
    treasurerStampData: pick(m.treasurerStampData),
    treasurerStampActive: m.treasurerStampActive !== false,
  };
}

export function mergeSignatureAssetsIntoFeeConfig(
  feeConfig: FeeConfig,
  assets: SchoolSignatureAssets,
): FeeConfig & { _signatureAssets: SchoolSignatureAssets } {
  return {
    ...feeConfig,
    _signatureAssets: {
      principalSignatureData: assets.principalSignatureData ?? null,
      principalSignatureActive: assets.principalSignatureActive !== false,
      officialStampData: assets.officialStampData ?? null,
      officialStampActive: assets.officialStampActive !== false,
      officialStampConfig: sanitizeStampPlacementConfig(assets.officialStampConfig),
      officialStampDriveFileId: pickOptionalString(assets.officialStampDriveFileId),
      officialStampDriveFileName: pickOptionalString(assets.officialStampDriveFileName),
      officialStampDriveFolderId: pickOptionalString(assets.officialStampDriveFolderId),
      officialStampDriveFolderName: pickOptionalString(assets.officialStampDriveFolderName),
      officialStampDriveUrl: pickOptionalString(assets.officialStampDriveUrl),
      officialStampUploadedAt: pickOptionalString(assets.officialStampUploadedAt),
      officialStampUploadedBy: pickOptionalString(assets.officialStampUploadedBy),
      secretarySignatureData: assets.secretarySignatureData ?? null,
      secretarySignatureActive: assets.secretarySignatureActive !== false,
      secretaryStampData: assets.secretaryStampData ?? null,
      secretaryStampActive: assets.secretaryStampActive !== false,
      treasurerSignatureData: assets.treasurerSignatureData ?? null,
      treasurerSignatureActive: assets.treasurerSignatureActive !== false,
      treasurerStampData: assets.treasurerStampData ?? null,
      treasurerStampActive: assets.treasurerStampActive !== false,
    },
  };
}

export function resolveActiveSignatureAssets(
  assets?: Partial<SchoolSignatureAssets> | null,
): ActiveSchoolSignatureAssets {
  const safeImage = (dataUrl: unknown, active: boolean | undefined): string | null => {
    if (active === false) return null;
    const check = validateSignatureImageDataUrl(dataUrl);
    return check.valid ? check.value : null;
  };
  return {
    principalSignatureData: safeImage(
      assets?.principalSignatureData,
      assets?.principalSignatureActive,
    ),
    officialStampData: safeImage(assets?.officialStampData, assets?.officialStampActive),
    officialStampConfig: sanitizeStampPlacementConfig(assets?.officialStampConfig),
    secretarySignatureData: safeImage(
      assets?.secretarySignatureData,
      assets?.secretarySignatureActive,
    ),
    secretaryStampData: safeImage(assets?.secretaryStampData, assets?.secretaryStampActive),
    treasurerSignatureData: safeImage(
      assets?.treasurerSignatureData,
      assets?.treasurerSignatureActive,
    ),
    treasurerStampData: safeImage(
      assets?.treasurerStampData,
      assets?.treasurerStampActive,
    ),
  };
}

/**
 * Independent stamp resolvers per official:
 * - Each official controls their own Active/Inactive toggle independently.
 * - Kepala Sekolah uses `officialStampActive` + `officialStampData`.
 * - Bendahara uses `treasurerStampActive` + (`treasurerStampData` || saved `officialStampData`).
 * - Sekretaris uses `secretaryStampActive` + (`secretaryStampData` || saved `officialStampData`).
 * Disabling one official's toggle NEVER hides another official's stamp.
 */
export function resolveEffectivePrincipalStamp(
  assets?: Partial<SchoolSignatureAssets> | null,
): string | null {
  if (assets?.officialStampActive === false) return null;
  const stamp = validateSignatureImageDataUrl(assets?.officialStampData);
  return stamp.valid ? stamp.value : null;
}

export function resolveEffectiveTreasurerStamp(
  assets?: Partial<SchoolSignatureAssets> | null,
): string | null {
  if (assets?.treasurerStampActive === false) return null;
  const dedicated = validateSignatureImageDataUrl(assets?.treasurerStampData);
  if (dedicated.valid && dedicated.value) return dedicated.value;
  const fallback = validateSignatureImageDataUrl(assets?.officialStampData);
  return fallback.valid ? fallback.value : null;
}

export function resolveEffectiveSecretaryStamp(
  assets?: Partial<SchoolSignatureAssets> | null,
): string | null {
  if (assets?.secretaryStampActive === false) return null;
  const dedicated = validateSignatureImageDataUrl(assets?.secretaryStampData);
  if (dedicated.valid && dedicated.value) return dedicated.value;
  const fallback = validateSignatureImageDataUrl(assets?.officialStampData);
  return fallback.valid ? fallback.value : null;
}

export function getJsPdfImageFormat(dataUrl: string): 'PNG' | 'JPEG' {
  return /^data:image\/png;/i.test(dataUrl.trim()) ? 'PNG' : 'JPEG';
}

function decodeBase64ToBytes(base64: string): Uint8Array | null {
  try {
    const clean = base64.replace(/\s+/g, '');
    if (typeof atob === 'function') {
      const bin = atob(clean);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    }
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(clean, 'base64'));
    }
    return null;
  } catch {
    return null;
  }
}

export function parseImageDimensionsFromDataUrl(
  dataUrl?: string | null,
): { width: number; height: number } | null {
  const trimmed = (dataUrl || '').trim();
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx < 0) return null;
  const header = trimmed.slice(0, commaIdx).toLowerCase();
  const bytes = decodeBase64ToBytes(trimmed.slice(commaIdx + 1, commaIdx + 1 + 90_000));
  if (!bytes || bytes.length < 24) return null;

  // PNG: 8-byte signature + length(4) + 'IHDR'(4) + width(4) + height(4)
  if (header.includes('image/png')) {
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      const width =
        ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
      const height =
        ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
      if (width > 0 && height > 0) return { width, height };
    }
    return null;
  }

  // JPEG: scan SOF0..SOF3 markers for width/height
  if (header.includes('image/jpeg') || header.includes('image/jpg')) {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = bytes[offset + 1];
      if (marker === 0xd8 || marker === 0xd9) {
        offset += 2;
        continue;
      }
      const segmentLength = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (segmentLength < 2) break;
      if (
        marker === 0xc0 ||
        marker === 0xc1 ||
        marker === 0xc2 ||
        marker === 0xc3
      ) {
        const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
        const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
        if (width > 0 && height > 0) return { width, height };
        return null;
      }
      offset += 2 + segmentLength;
    }
  }
  return null;
}

export async function loadImageDimensions(
  dataUrl?: string | null,
): Promise<{ width: number; height: number } | null> {
  const trimmed = (dataUrl || '').trim();
  if (!trimmed) return null;
  const parsed = parseImageDimensionsFromDataUrl(trimmed);
  if (parsed) return parsed;
  if (typeof Image === 'undefined') return null;
  try {
    return await new Promise<{ width: number; height: number } | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          resolve({ width: img.naturalWidth, height: img.naturalHeight });
        } else {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = trimmed;
    });
  } catch {
    return null;
  }
}

const renderAssetCache = new Map<string, string>();

/**
 * Non-destructive in-memory renderer helper (never modifies saved DB/Drive images):
 * - Preserves already-transparent PNGs verbatim (keeping full color & alpha fidelity).
 * - For opaque white-background JPG/PNG uploads, softly removes only pure/near-white
 *   background pixels so stamps and signatures never draw an opaque white rectangle
 *   over document lines or each other in PDFs.
 * - For signatures, trims excessive blank outer padding (keeping a 4% safety border)
 *   so actual ink strokes render larger, sharper, and never clipped.
 */
export async function prepareImageForSharpRender(
  dataUrl: string | null | undefined,
  mode: 'signature' | 'stamp',
): Promise<string | null> {
  const trimmed = (dataUrl || '').trim();
  if (!trimmed) return null;
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return trimmed;
  }

  const cacheKey = `${mode}:${trimmed.length}:${trimmed.slice(0, 48)}:${trimmed.slice(-32)}`;
  const cached = renderAssetCache.get(cacheKey);
  if (cached) return cached;

  try {
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = trimmed;
    });
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      return trimmed;
    }

    const w = img.naturalWidth;
    const h = img.naturalHeight;
    // Guard against unusually huge canvases in memory
    if (w * h > 16_000_000) {
      return trimmed;
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return trimmed;
    ctx.drawImage(img, 0, 0);

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const pixelCount = w * h;
    let transparentPixels = 0;

    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 245) transparentPixels++;
    }
    const alreadyTransparent = transparentPixels > pixelCount * 0.02;

    if (!alreadyTransparent) {
      const whiteFloor = mode === 'stamp' ? 236 : 228;
      const whiteCeil = mode === 'stamp' ? 249 : 246;
      const maxSat = mode === 'stamp' ? 18 : 22;

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const sat = maxC - minC;
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;

        if (sat <= maxSat && lum >= whiteCeil) {
          data[i + 3] = 0;
        } else if (sat <= maxSat && lum > whiteFloor) {
          const t = (whiteCeil - lum) / (whiteCeil - whiteFloor);
          data[i + 3] = Math.round(data[i + 3] * Math.max(0, Math.min(1, t)));
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }

    let outputUrl = alreadyTransparent ? trimmed : canvas.toDataURL('image/png');

    // Safely trim excessive empty outer border on signatures so ink appears clear & large
    if (mode === 'signature') {
      let minX = w;
      let minY = h;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < h; y++) {
        const rowOff = y * w * 4;
        for (let x = 0; x < w; x++) {
          if (data[rowOff + x * 4 + 3] > 20) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      if (maxX > minX && maxY > minY) {
        const contentW = maxX - minX + 1;
        const contentH = maxY - minY + 1;
        const hasExcessPadding = contentW < w * 0.86 || contentH < h * 0.8;
        if (hasExcessPadding) {
          const padX = Math.max(4, Math.round(contentW * 0.05));
          const padY = Math.max(4, Math.round(contentH * 0.06));
          const cropX = Math.max(0, minX - padX);
          const cropY = Math.max(0, minY - padY);
          const cropW = Math.min(w - cropX, contentW + padX * 2);
          const cropH = Math.min(h - cropY, contentH + padY * 2);
          const cropCanvas = document.createElement('canvas');
          cropCanvas.width = cropW;
          cropCanvas.height = cropH;
          const cropCtx = cropCanvas.getContext('2d');
          if (cropCtx) {
            cropCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
            outputUrl = cropCanvas.toDataURL('image/png');
          }
        }
      }
    }

    if (renderAssetCache.size >= 24) {
      const oldestKey = renderAssetCache.keys().next().value;
      if (oldestKey) renderAssetCache.delete(oldestKey);
    }
    renderAssetCache.set(cacheKey, outputUrl);
    return outputUrl;
  } catch {
    return trimmed;
  }
}
