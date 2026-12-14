import type { FeeConfig } from './finance.ts';

export interface SchoolSignatureAssets {
  principalSignatureData: string | null;
  principalSignatureActive: boolean;
  officialStampData: string | null;
  officialStampActive: boolean;
  secretarySignatureData: string | null;
  secretarySignatureActive: boolean;
  secretaryStampData: string | null;
  secretaryStampActive: boolean;
  treasurerSignatureData: string | null;
  treasurerSignatureActive: boolean;
}

export interface ActiveSchoolSignatureAssets {
  principalSignatureData: string | null;
  officialStampData: string | null;
  secretarySignatureData: string | null;
  secretaryStampData: string | null;
  treasurerSignatureData: string | null;
}

export const DEFAULT_SIGNATURE_ASSETS: SchoolSignatureAssets = {
  principalSignatureData: null,
  principalSignatureActive: true,
  officialStampData: null,
  officialStampActive: true,
  secretarySignatureData: null,
  secretarySignatureActive: true,
  secretaryStampData: null,
  secretaryStampActive: true,
  treasurerSignatureData: null,
  treasurerSignatureActive: true,
};

const DATA_URL_IMAGE_REGEX = /^data:image\/(png|jpe?g);base64,[A-Za-z0-9+/=\s]+$/i;
const MAX_SIGNATURE_DATA_URL_LENGTH = 3_200_000; // ~2.2MB binary PNG/JPG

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

export function extractSignatureAssetsFromFeeConfig(
  rawFeeConfig: unknown,
): SchoolSignatureAssets {
  if (!rawFeeConfig || typeof rawFeeConfig !== 'object') {
    return { ...DEFAULT_SIGNATURE_ASSETS };
  }
  const rawMeta = (rawFeeConfig as Record<string, unknown>)._signatureAssets;
  if (!rawMeta || typeof rawMeta !== 'object') {
    return { ...DEFAULT_SIGNATURE_ASSETS };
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
    secretarySignatureData: pick(m.secretarySignatureData),
    secretarySignatureActive: m.secretarySignatureActive !== false,
    secretaryStampData: pick(m.secretaryStampData),
    secretaryStampActive: m.secretaryStampActive !== false,
    treasurerSignatureData: pick(m.treasurerSignatureData),
    treasurerSignatureActive: m.treasurerSignatureActive !== false,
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
      secretarySignatureData: assets.secretarySignatureData ?? null,
      secretarySignatureActive: assets.secretarySignatureActive !== false,
      secretaryStampData: assets.secretaryStampData ?? null,
      secretaryStampActive: assets.secretaryStampActive !== false,
      treasurerSignatureData: assets.treasurerSignatureData ?? null,
      treasurerSignatureActive: assets.treasurerSignatureActive !== false,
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
    secretarySignatureData: safeImage(
      assets?.secretarySignatureData,
      assets?.secretarySignatureActive,
    ),
    secretaryStampData: safeImage(assets?.secretaryStampData, assets?.secretaryStampActive),
    treasurerSignatureData: safeImage(
      assets?.treasurerSignatureData,
      assets?.treasurerSignatureActive,
    ),
  };
}

export function getJsPdfImageFormat(dataUrl: string): 'PNG' | 'JPEG' {
  return /^data:image\/png;/i.test(dataUrl.trim()) ? 'PNG' : 'JPEG';
}

export async function loadImageDimensions(
  dataUrl?: string | null,
): Promise<{ width: number; height: number } | null> {
  const trimmed = (dataUrl || '').trim();
  if (!trimmed || typeof Image === 'undefined') return null;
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
