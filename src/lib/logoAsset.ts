export const OFFICIAL_LOGO_URL = '/logo-xaverius.png';

/**
 * Loads the official school logo (custom uploaded logo or permanent static asset)
 * and converts it into a clean PNG Data URL suitable for jsPDF embedding.
 */
export async function loadLogoDataUrlForPdf(
  customLogoData?: string | null,
): Promise<string | null> {
  const src =
    customLogoData && customLogoData.trim().length > 0
      ? customLogoData
      : OFFICIAL_LOGO_URL;

  try {
    return await new Promise<string | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const size = 256;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.clearRect(0, 0, size, size);
          const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight);
          const w = img.naturalWidth * scale;
          const h = img.naturalHeight * scale;
          const x = (size - w) / 2;
          const y = (size - h) / 2;
          ctx.drawImage(img, x, y, w, h);
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  } catch {
    return null;
  }
}
