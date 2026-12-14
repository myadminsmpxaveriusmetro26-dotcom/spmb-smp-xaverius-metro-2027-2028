import React, { useEffect, useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { OFFICIAL_LOGO_URL } from '../lib/logoAsset.ts';

interface SchoolLogoProps {
  logoData?: string | null;
  schoolName?: string;
  sizeClass?: string;
}

export const SchoolLogo: React.FC<SchoolLogoProps> = ({
  logoData,
  schoolName = 'SMP Xaverius Metro',
  sizeClass = 'h-10 w-10',
}) => {
  const src =
    logoData && logoData.trim().length > 0 ? logoData : OFFICIAL_LOGO_URL;
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (hasError) {
    return (
      <div
        className={`${sizeClass} flex shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#102A56] to-[#2563EB] text-[#DBEAFE] shadow-xs`}
        aria-label={schoolName}
      >
        <GraduationCap className="h-1/2 w-1/2" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={`Logo ${schoolName}`}
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={`${sizeClass} shrink-0 rounded-xl object-contain bg-white p-1 border border-[#E2E8F0] shadow-2xs dark:border-slate-700`}
    />
  );
};
