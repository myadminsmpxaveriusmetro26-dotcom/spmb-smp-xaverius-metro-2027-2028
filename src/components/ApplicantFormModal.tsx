import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  apiFetch,
  formatRupiah,
  type AcademicYear,
  type ApplicantDetail,
  type ApplicantDocument,
} from '../lib/api.ts';
import {
  DOC_SLOTS,
  INITIAL_PAYMENT_STATUS_OPTIONS,
  normalizeRegistrationWave,
  normalizeReligion,
  REGISTRATION_WAVES,
  RELIGIONS,
  resolveIncomeOptions,
} from '../lib/constants.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { useMobileBackGuard } from '../hooks/useMobileBackGuard.ts';

interface ApplicantFormModalProps {
  open: boolean;
  years: AcademicYear[];
  defaultYearId: number | null;
  defaultInitialPaymentAmount: number;
  incomeOptions?: string[] | null;
  editingApplicant: ApplicantDetail | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

const PATHS = [
  'Reguler',
  'Prestasi Akademik',
  'Prestasi Nonakademik',
  'Beasiswa / KIP',
  'Afirmasi / Saudara Kandung',
];
const STATUSES = [
  'Menunggu Verifikasi',
  'Berkas Belum Lengkap',
  'Terverifikasi',
  'Diterima',
  'Tidak Diterima',
];
const EDUCATIONS = ['SD/Sederajat', 'SMP/Sederajat', 'SMA/SMK', 'D3', 'S1', 'S2', 'S3', 'Lainnya'];
const REGISTRATION_MODES = ['Pendaftaran Online', 'Pendaftaran Offline'];
const FILE_RETURN_OPTIONS = ['Belum kembali', 'Sudah kembali', 'Berkas belum lengkap'];
const INTERVIEW_OPTIONS = [
  'Belum wawancara',
  'Sudah wawancara',
  'Dijadwalkan wawancara',
  'Wawancara dijadwalkan ulang',
];
const PAYMENT_METHODS = ['Tunai di Sekolah', 'Transfer Bank', 'QRIS', 'Virtual Account', 'Lainnya'];

type FormTabId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

export const ApplicantFormModal: React.FC<ApplicantFormModalProps> = ({
  open,
  years,
  defaultYearId,
  defaultInitialPaymentAmount,
  incomeOptions,
  editingApplicant,
  onClose,
  onSaved,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<FormTabId>('A');
  const [saving, setSaving] = useState(false);
  const resolvedIncomeOptions = resolveIncomeOptions(incomeOptions);

  const activeYearFallback =
    years.find((y) => y.id === defaultYearId)?.id ||
    years.find((y) => y.isActive)?.id ||
    years[0]?.id ||
    0;

  const [academicYearId, setAcademicYearId] = useState<number>(activeYearFallback);
  const [previewNumber, setPreviewNumber] = useState<string>('Otomatis');
  const [registrationDate, setRegistrationDate] = useState<string>(
    new Date().toISOString().slice(0, 10),
  );
  const [registrationMode, setRegistrationMode] = useState<string>('Pendaftaran Offline');
  const [registrationWave, setRegistrationWave] = useState<string>('Gelombang 1');

  // A. Data Calon Murid
  const [fullName, setFullName] = useState('');
  const [gender, setGender] = useState('Laki-laki');
  const [nisn, setNisn] = useState('');
  const [nik, setNik] = useState('');
  const [birthPlace, setBirthPlace] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [religion, setReligion] = useState('Katolik');
  const [address, setAddress] = useState('');
  const [village, setVillage] = useState('');
  const [district, setDistrict] = useState('');
  const [city, setCity] = useState('Kota Metro');
  const [province, setProvince] = useState('Lampung');
  const [whatsappNumber, setWhatsappNumber] = useState('');

  const [dupMatches, setDupMatches] = useState<
    Array<{ id: number; fullName: string; registrationNumber: string }>
  >([]);

  // B. Data Asal Sekolah
  const [originSchoolName, setOriginSchoolName] = useState('');
  const [originSchoolNpsn, setOriginSchoolNpsn] = useState('');
  const [originSchoolAddress, setOriginSchoolAddress] = useState('');
  const [graduationYear, setGraduationYear] = useState(String(new Date().getFullYear()));

  // C. Data Orang Tua/Wali
  const [fatherName, setFatherName] = useState('');
  const [fatherJob, setFatherJob] = useState('');
  const [fatherEducation, setFatherEducation] = useState('SMA/SMK');
  const [fatherPhone, setFatherPhone] = useState('');
  const [fatherIncome, setFatherIncome] = useState('');
  const [motherName, setMotherName] = useState('');
  const [motherJob, setMotherJob] = useState('');
  const [motherEducation, setMotherEducation] = useState('SMA/SMK');
  const [motherPhone, setMotherPhone] = useState('');
  const [motherIncome, setMotherIncome] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [parentAddress, setParentAddress] = useState('');

  // D. Data Tambahan
  const [registrationPath, setRegistrationPath] = useState('Reguler');
  const [academicAchievement, setAcademicAchievement] = useState('');
  const [nonAcademicAchievement, setNonAcademicAchievement] = useState('');
  const [scholarshipInfo, setScholarshipInfo] = useState('');
  const [residenceChoice, setResidenceChoice] = useState('Orang Tua/Wali');
  const [additionalNotes, setAdditionalNotes] = useState('');

  // E. Proses SPMB: Berkas, Wawancara & Pembayaran Awal
  const [fileReturnStatus, setFileReturnStatus] = useState('Belum kembali');
  const [fileSubmittedDate, setFileSubmittedDate] = useState('');
  const [fileReturnedDate, setFileReturnedDate] = useState('');
  const [fileReceiverName, setFileReceiverName] = useState('');
  const [fileNotes, setFileNotes] = useState('');

  const [interviewStatus, setInterviewStatus] = useState('Belum wawancara');
  const [interviewDate, setInterviewDate] = useState('');
  const [interviewTime, setInterviewTime] = useState('');
  const [interviewerName, setInterviewerName] = useState('');
  const [interviewNotes, setInterviewNotes] = useState('');

  const [initialPaymentStatus, setInitialPaymentStatus] = useState('-');
  const [initialPaymentAmount, setInitialPaymentAmount] = useState('0');
  const [initialPaymentDate, setInitialPaymentDate] = useState('');
  const [initialPaymentMethod, setInitialPaymentMethod] = useState('Tunai di Sekolah');
  const [initialPaymentReceiptNumber, setInitialPaymentReceiptNumber] = useState('');
  const [initialPaymentVerifierName, setInitialPaymentVerifierName] = useState('');
  const [initialPaymentProofData, setInitialPaymentProofData] = useState<string | null>(null);
  const [initialPaymentProofName, setInitialPaymentProofName] = useState<string | null>(null);

  // F. Status Penerimaan & Dokumen
  const [currentStatus, setCurrentStatus] = useState('Menunggu Verifikasi');
  const [statusNote, setStatusNote] = useState('');
  const [documents, setDocuments] = useState<ApplicantDocument[]>([]);
  const [previewDoc, setPreviewDoc] = useState<{
    doc: ApplicantDocument;
    label: string;
  } | null>(null);
  const [docToDelete, setDocToDelete] = useState<{
    type: string;
    label: string;
  } | null>(null);
  const [initialFormSnapshot, setInitialFormSnapshot] = useState('');
  const [snapshotArmed, setSnapshotArmed] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const currentFormSnapshot = useMemo(
    () =>
      JSON.stringify({
        academicYearId,
        registrationDate,
        registrationMode,
        registrationWave,
        fullName,
        gender,
        nisn,
        nik,
        birthPlace,
        birthDate,
        religion,
        address,
        village,
        district,
        city,
        province,
        whatsappNumber,
        originSchoolName,
        originSchoolNpsn,
        originSchoolAddress,
        graduationYear,
        fatherName,
        fatherJob,
        fatherEducation,
        fatherPhone,
        fatherIncome,
        motherName,
        motherJob,
        motherEducation,
        motherPhone,
        motherIncome,
        guardianName,
        guardianPhone,
        parentAddress,
        registrationPath,
        academicAchievement,
        nonAcademicAchievement,
        scholarshipInfo,
        residenceChoice,
        additionalNotes,
        fileReturnStatus,
        fileSubmittedDate,
        fileReturnedDate,
        fileReceiverName,
        fileNotes,
        interviewStatus,
        interviewDate,
        interviewTime,
        interviewerName,
        interviewNotes,
        initialPaymentStatus,
        initialPaymentAmount,
        initialPaymentDate,
        initialPaymentMethod,
        initialPaymentReceiptNumber,
        initialPaymentVerifierName,
        initialPaymentProofName,
        currentStatus,
        statusNote,
        docKeys: documents.map((d) => `${d.documentType}:${d.fileName}:${d.fileSize}`),
      }),
    [
      academicYearId,
      registrationDate,
      registrationMode,
      registrationWave,
      fullName,
      gender,
      nisn,
      nik,
      birthPlace,
      birthDate,
      religion,
      address,
      village,
      district,
      city,
      province,
      whatsappNumber,
      originSchoolName,
      originSchoolNpsn,
      originSchoolAddress,
      graduationYear,
      fatherName,
      fatherJob,
      fatherEducation,
      fatherPhone,
      fatherIncome,
      motherName,
      motherJob,
      motherEducation,
      motherPhone,
      motherIncome,
      guardianName,
      guardianPhone,
      parentAddress,
      registrationPath,
      academicAchievement,
      nonAcademicAchievement,
      scholarshipInfo,
      residenceChoice,
      additionalNotes,
      fileReturnStatus,
      fileSubmittedDate,
      fileReturnedDate,
      fileReceiverName,
      fileNotes,
      interviewStatus,
      interviewDate,
      interviewTime,
      interviewerName,
      interviewNotes,
      initialPaymentStatus,
      initialPaymentAmount,
      initialPaymentDate,
      initialPaymentMethod,
      initialPaymentReceiptNumber,
      initialPaymentVerifierName,
      initialPaymentProofName,
      currentStatus,
      statusNote,
      documents,
    ],
  );

  const isFormDirty =
    open && initialFormSnapshot !== '' && currentFormSnapshot !== initialFormSnapshot;

  const requestCloseForm = useCallback(() => {
    if (isFormDirty && !saving) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  }, [isFormDirty, saving, onClose]);

  useMobileBackGuard(
    Boolean(previewDoc),
    () => setPreviewDoc(null),
    400,
  );
  useMobileBackGuard(
    open,
    requestCloseForm,
    300,
  );

  const resolveNominalForYear = (yrId: number) => {
    const yr = years.find((y) => y.id === yrId);
    if (yr && yr.initialPaymentNominal > 0) return yr.initialPaymentNominal;
    return defaultInitialPaymentAmount || 0;
  };

  useEffect(() => {
    if (!open) {
      setInitialFormSnapshot('');
      setSnapshotArmed(false);
      return;
    }
    setInitialFormSnapshot('');
    setSnapshotArmed(false);
    setActiveTab('A');
    setDupMatches([]);

    if (editingApplicant) {
      setAcademicYearId(editingApplicant.academicYearId);
      setPreviewNumber(editingApplicant.registrationNumber);
      setRegistrationDate(editingApplicant.registrationDate);
      setRegistrationMode(editingApplicant.registrationMode || 'Pendaftaran Offline');
      setRegistrationWave(normalizeRegistrationWave(editingApplicant.registrationWave) || '');
      setFullName(editingApplicant.fullName);
      setGender(editingApplicant.gender);
      setNisn(editingApplicant.nisn);
      setNik(editingApplicant.nik || '');
      setBirthPlace(editingApplicant.birthPlace);
      setBirthDate(editingApplicant.birthDate);
      setReligion(normalizeReligion(editingApplicant.religion));
      setAddress(editingApplicant.address);
      setVillage(editingApplicant.village);
      setDistrict(editingApplicant.district);
      setCity(editingApplicant.city);
      setProvince(editingApplicant.province);
      setWhatsappNumber(editingApplicant.whatsappNumber);
      setOriginSchoolName(editingApplicant.originSchoolName);
      setOriginSchoolNpsn(editingApplicant.originSchoolNpsn || '');
      setOriginSchoolAddress(editingApplicant.originSchoolAddress || '');
      setGraduationYear(editingApplicant.graduationYear);
      setFatherName(editingApplicant.parent?.fatherName || '');
      setFatherJob(editingApplicant.parent?.fatherJob || '');
      setFatherEducation(editingApplicant.parent?.fatherEducation || 'SMA/SMK');
      setFatherPhone(editingApplicant.parent?.fatherPhone || '');
      setFatherIncome(editingApplicant.parent?.fatherIncome || '');
      setMotherName(editingApplicant.parent?.motherName || '');
      setMotherJob(editingApplicant.parent?.motherJob || '');
      setMotherEducation(editingApplicant.parent?.motherEducation || 'SMA/SMK');
      setMotherPhone(editingApplicant.parent?.motherPhone || '');
      setMotherIncome(editingApplicant.parent?.motherIncome || '');
      setGuardianName(editingApplicant.parent?.guardianName || '');
      setGuardianPhone(editingApplicant.parent?.guardianPhone || '');
      setParentAddress(editingApplicant.parent?.parentAddress || '');
      setRegistrationPath(editingApplicant.registrationPath);
      setAcademicAchievement(editingApplicant.academicAchievement || '');
      setNonAcademicAchievement(editingApplicant.nonAcademicAchievement || '');
      setScholarshipInfo(editingApplicant.scholarshipInfo || '');
      setResidenceChoice(editingApplicant.residenceChoice || 'Orang Tua/Wali');
      setAdditionalNotes(editingApplicant.additionalNotes || '');

      setFileReturnStatus(editingApplicant.fileReturnStatus || 'Belum kembali');
      setFileSubmittedDate(editingApplicant.fileSubmittedDate || '');
      setFileReturnedDate(editingApplicant.fileReturnedDate || '');
      setFileReceiverName(editingApplicant.fileReceiverName || '');
      setFileNotes(editingApplicant.fileNotes || '');

      setInterviewStatus(editingApplicant.interviewStatus || 'Belum wawancara');
      setInterviewDate(editingApplicant.interviewDate || '');
      setInterviewTime(editingApplicant.interviewTime || '');
      setInterviewerName(editingApplicant.interviewerName || '');
      setInterviewNotes(editingApplicant.interviewNotes || '');

      setInitialPaymentStatus(editingApplicant.initialPaymentStatus || '-');
      setInitialPaymentAmount(String(editingApplicant.initialPaymentAmount ?? 0));
      setInitialPaymentDate(editingApplicant.initialPaymentDate || '');
      setInitialPaymentMethod(
        editingApplicant.initialPaymentMethod || 'Tunai di Sekolah',
      );
      setInitialPaymentReceiptNumber(editingApplicant.initialPaymentReceiptNumber || '');
      setInitialPaymentVerifierName(editingApplicant.initialPaymentVerifierName || '');
      setInitialPaymentProofData(editingApplicant.initialPaymentProofData || null);
      setInitialPaymentProofName(editingApplicant.initialPaymentProofName || null);

      setCurrentStatus(editingApplicant.currentStatus);
      setStatusNote('');
      setDocuments(editingApplicant.documents || []);
    } else {
      const targetId = activeYearFallback;
      setAcademicYearId(targetId);
      setRegistrationDate(new Date().toISOString().slice(0, 10));
      setRegistrationMode('Pendaftaran Offline');
      setRegistrationWave('Gelombang 1');
      setFullName('');
      setGender('Laki-laki');
      setNisn('');
      setNik('');
      setBirthPlace('');
      setBirthDate('');
      setReligion('Katolik');
      setAddress('');
      setVillage('');
      setDistrict('');
      setCity('Kota Metro');
      setProvince('Lampung');
      setWhatsappNumber('');
      setOriginSchoolName('');
      setOriginSchoolNpsn('');
      setOriginSchoolAddress('');
      setGraduationYear(String(new Date().getFullYear()));
      setFatherName('');
      setFatherJob('');
      setFatherEducation('SMA/SMK');
      setFatherPhone('');
      setFatherIncome('');
      setMotherName('');
      setMotherJob('');
      setMotherEducation('SMA/SMK');
      setMotherPhone('');
      setMotherIncome('');
      setGuardianName('');
      setGuardianPhone('');
      setParentAddress('');
      setRegistrationPath('Reguler');
      setAcademicAchievement('');
      setNonAcademicAchievement('');
      setScholarshipInfo('');
      setResidenceChoice('Orang Tua/Wali');
      setAdditionalNotes('');

      setFileReturnStatus('Belum kembali');
      setFileSubmittedDate('');
      setFileReturnedDate('');
      setFileReceiverName('');
      setFileNotes('');

      setInterviewStatus('Belum wawancara');
      setInterviewDate('');
      setInterviewTime('');
      setInterviewerName('');
      setInterviewNotes('');

      setInitialPaymentStatus('-');
      setInitialPaymentAmount(String(resolveNominalForYear(targetId)));
      setInitialPaymentDate('');
      setInitialPaymentMethod('Tunai di Sekolah');
      setInitialPaymentReceiptNumber('');
      setInitialPaymentVerifierName('');
      setInitialPaymentProofData(null);
      setInitialPaymentProofName(null);

      setCurrentStatus('Menunggu Verifikasi');
      setStatusNote('');
      setDocuments([]);
    }

    setSnapshotArmed(true);
  }, [open, editingApplicant, activeYearFallback, defaultInitialPaymentAmount]);

  useEffect(() => {
    if (open && snapshotArmed) {
      setInitialFormSnapshot(currentFormSnapshot);
      setSnapshotArmed(false);
    }
  }, [open, snapshotArmed, currentFormSnapshot]);

  useEffect(() => {
    if (!open || editingApplicant || !academicYearId) return;
    let active = true;
    apiFetch<{ nextNumber: string }>(
      `/api/applicants/next-number?academicYearId=${academicYearId}`,
    )
      .then((res) => {
        if (active) setPreviewNumber(res.nextNumber);
      })
      .catch(() => {
        if (active) setPreviewNumber('Otomatis');
      });
    return () => {
      active = false;
    };
  }, [open, editingApplicant, academicYearId]);

  useEffect(() => {
    if (!open || !academicYearId || nisn.trim().length < 5) {
      setDupMatches([]);
      return;
    }
    const timer = setTimeout(() => {
      const params = new URLSearchParams({
        nisn: nisn.trim(),
        academicYearId: String(academicYearId),
      });
      if (editingApplicant) params.set('excludeId', String(editingApplicant.id));
      apiFetch<{
        isDuplicate: boolean;
        matches: Array<{ id: number; fullName: string; registrationNumber: string }>;
      }>(`/api/applicants/check-nisn?${params.toString()}`)
        .then((res) => setDupMatches(res.matches || []))
        .catch(() => setDupMatches([]));
    }, 350);

    return () => clearTimeout(timer);
  }, [open, nisn, academicYearId, editingApplicant]);

  const handleFileUpload = (
    docType: ApplicantDocument['documentType'],
    file: File | undefined,
  ) => {
    if (!file) return;
    const allowedMime = [
      'application/pdf',
      'image/jpeg',
      'image/jpg',
      'image/png',
    ];
    const lowerName = file.name.toLowerCase();
    const hasAllowedExt =
      lowerName.endsWith('.pdf') ||
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg') ||
      lowerName.endsWith('.png');
    if (!allowedMime.includes(file.type) && !hasAllowedExt) {
      onToast(
        'warning',
        'Format Berkas Tidak Didukung',
        'Unggah dokumen dalam format PDF, JPG, JPEG, atau PNG.',
      );
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      onToast('warning', 'Ukuran Berkas Terlalu Besar', 'Maksimal ukuran per berkas adalah 4 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) return;
      setDocuments((prev) => {
        const filtered = prev.filter((d) => d.documentType !== docType);
        return [
          ...filtered,
          {
            documentType: docType,
            fileName: file.name,
            mimeType: file.type || (lowerName.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'),
            fileSize: file.size,
            fileData: result,
          },
        ];
      });
    };
    reader.readAsDataURL(file);
  };

  const handlePaymentProofUpload = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      onToast('warning', 'File Terlalu Besar', 'Maksimal ukuran bukti pembayaran adalah 4 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setInitialPaymentProofData(reader.result);
        setInitialPaymentProofName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const removeDocument = (docType: string) => {
    setDocuments((prev) => prev.filter((d) => d.documentType !== docType));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!academicYearId) {
      onToast('warning', 'Pilih Tahun Ajaran', 'Tahun ajaran wajib dipilih.');
      return;
    }

    const missingSections: string[] = [];
    if (
      !fullName.trim() ||
      !nisn.trim() ||
      !birthPlace.trim() ||
      !birthDate ||
      !address.trim() ||
      !village.trim() ||
      !district.trim() ||
      !city.trim() ||
      !province.trim() ||
      !whatsappNumber.trim()
    ) {
      missingSections.push('A. Data Calon Murid');
    }
    if (!originSchoolName.trim() || !graduationYear.trim()) {
      missingSections.push('B. Data Asal Sekolah');
    }
    if (!fatherName.trim() || !motherName.trim()) {
      missingSections.push('C. Data Orang Tua/Wali');
    }

    if (missingSections.length > 0) {
      onToast(
        'warning',
        'Kolom Wajib Belum Lengkap',
        `Periksa kembali bagian: ${missingSections.join(', ')}.`,
      );
      return;
    }

    setSaving(true);
    try {
      const payload = {
        academicYearId,
        registrationDate,
        registrationMode,
        registrationWave: registrationWave || null,
        fullName,
        gender,
        nisn,
        nik,
        birthPlace,
        birthDate,
        religion,
        address,
        village,
        district,
        city,
        province,
        whatsappNumber,
        originSchoolName,
        originSchoolNpsn,
        originSchoolAddress,
        graduationYear,
        registrationPath,
        academicAchievement,
        nonAcademicAchievement,
        scholarshipInfo,
        residenceChoice,
        additionalNotes,
        fileReturnStatus,
        fileSubmittedDate: fileSubmittedDate || null,
        fileReturnedDate: fileReturnedDate || null,
        fileReceiverName,
        fileNotes,
        interviewStatus,
        interviewDate: interviewDate || null,
        interviewTime: interviewTime || null,
        interviewerName,
        interviewNotes,
        initialPaymentStatus,
        initialPaymentAmount: Math.max(0, Number(initialPaymentAmount) || 0),
        initialPaymentDate: initialPaymentDate || null,
        initialPaymentMethod,
        initialPaymentReceiptNumber,
        initialPaymentProofData,
        initialPaymentProofName,
        initialPaymentVerifierName,
        currentStatus,
        statusNote,
        parent: {
          fatherName,
          fatherJob,
          fatherEducation,
          fatherPhone,
          fatherIncome: fatherIncome || null,
          motherName,
          motherJob,
          motherEducation,
          motherPhone,
          motherIncome: motherIncome || null,
          guardianName,
          guardianPhone,
          parentAddress,
        },
        documents,
      };

      if (editingApplicant) {
        const res = await apiFetch<{
          applicant: { registrationNumber: string; fullName: string };
          duplicateWarning?: Array<{ fullName: string }>;
        }>(`/api/applicants/${editingApplicant.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onToast(
          res.duplicateWarning && res.duplicateWarning.length > 0 ? 'warning' : 'success',
          'Data Pendaftar Diperbarui',
          `${res.applicant.fullName} (${res.applicant.registrationNumber}) berhasil disimpan.`,
        );
      } else {
        const res = await apiFetch<{
          applicant: { registrationNumber: string; fullName: string };
          duplicateWarning?: Array<{ fullName: string }>;
        }>('/api/applicants', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onToast(
          res.duplicateWarning && res.duplicateWarning.length > 0 ? 'warning' : 'success',
          'Pendaftar Berhasil Didaftarkan',
          `Nomor Pendaftaran: ${res.applicant.registrationNumber} (${res.applicant.fullName}).`,
        );
      }
      await onSaved();
      onClose();
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyimpan Data',
        err instanceof Error ? err.message : 'Silakan periksa kembali isian formulir.',
      );
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const tabs: Array<{ id: FormTabId; label: string }> = [
    { id: 'A', label: 'A. Calon Murid' },
    { id: 'B', label: 'B. Asal Sekolah' },
    { id: 'C', label: 'C. Orang Tua/Wali' },
    { id: 'D', label: 'D. Tambahan' },
    { id: 'E', label: 'E. Berkas, Wawancara & Bayar' },
    { id: 'F', label: 'F. Status & Dokumen' },
  ];

  const tabOrder: FormTabId[] = ['A', 'B', 'C', 'D', 'E', 'F'];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/55 p-2 sm:p-4 backdrop-blur-xs">
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-gradient-to-r from-[#102A56] to-[#1D4ED8] px-5 py-4 text-white dark:border-slate-800">
          <div>
            <p className="text-xs font-semibold text-[#DBEAFE]">
              {editingApplicant ? 'Perbarui Formulir Pendaftaran' : 'Formulir Pendaftaran Murid Baru'}
            </p>
            <h3 className="text-lg font-bold text-white">
              Nomor Pendaftaran: <span className="font-mono">{previewNumber}</span>
            </h3>
          </div>
          <button
            type="button"
            onClick={requestCloseForm}
            className="flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] shrink-0 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/25"
            aria-label="Tutup formulir"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="flex gap-1.5 overflow-x-auto border-b border-[#E2E8F0] bg-[#F4F7FC] px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950/60">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'bg-[#102A56] text-white shadow-xs'
                  : 'bg-white text-slate-600 hover:bg-[#DBEAFE]/50 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
            {dupMatches.length > 0 && (
              <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div>
                  <p className="font-bold">Peringatan Data Ganda (NISN Sama)</p>
                  <p className="mt-0.5">
                    NISN <span className="font-mono font-semibold">{nisn}</span> sudah terdaftar pada tahun ajaran ini oleh:{' '}
                    {dupMatches.map((m) => `${m.fullName} (${m.registrationNumber})`).join(', ')}.
                  </p>
                </div>
              </div>
            )}

            {/* SECTION A */}
            <div className={activeTab === 'A' ? 'space-y-4' : 'hidden'}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tahun Ajaran *
                  </label>
                  <select
                    value={academicYearId}
                    onChange={(e) => {
                      const nextId = Number(e.target.value);
                      setAcademicYearId(nextId);
                      if (!editingApplicant) {
                        setInitialPaymentAmount(String(resolveNominalForYear(nextId)));
                      }
                    }}
                    disabled={Boolean(editingApplicant)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  >
                    {years.map((y) => (
                      <option key={y.id} value={y.id}>
                        {y.code} {y.isActive ? '(Aktif)' : `(${y.status})`}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Gelombang Pendaftaran *
                  </label>
                  <select
                    value={registrationWave}
                    onChange={(e) => setRegistrationWave(e.target.value)}
                    className="w-full rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2.5 text-sm font-semibold text-[#102A56] focus:border-[#2563EB] focus:outline-none dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-100"
                  >
                    {(!editingApplicant ? false : registrationWave === '') && (
                      <option value="">-- Belum Ditetapkan --</option>
                    )}
                    {REGISTRATION_WAVES.map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Jenis Pendaftaran *
                  </label>
                  <select
                    value={registrationMode}
                    onChange={(e) => setRegistrationMode(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2.5 text-sm font-semibold text-[#102A56] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {REGISTRATION_MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tanggal Pendaftaran *
                  </label>
                  <input
                    type="date"
                    required
                    value={registrationDate}
                    onChange={(e) => setRegistrationDate(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Jenis Kelamin *
                  </label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="Laki-laki">Laki-laki</option>
                    <option value="Perempuan">Perempuan</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Nama Lengkap Calon Murid *
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Sesuai Akta Kelahiran / Ijazah"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Nomor HP / WhatsApp Aktif *
                  </label>
                  <input
                    type="tel"
                    required
                    value={whatsappNumber}
                    onChange={(e) => setWhatsappNumber(e.target.value)}
                    placeholder="0812xxxxxxxx"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    NISN *
                  </label>
                  <input
                    type="text"
                    required
                    value={nisn}
                    onChange={(e) => setNisn(e.target.value)}
                    placeholder="10 digit NISN"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    NIK
                  </label>
                  <input
                    type="text"
                    value={nik}
                    onChange={(e) => setNik(e.target.value)}
                    placeholder="16 digit NIK"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Agama *
                  </label>
                  <select
                    value={religion}
                    onChange={(e) => setReligion(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  >
                    {RELIGIONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tempat Lahir *
                  </label>
                  <input
                    type="text"
                    required
                    value={birthPlace}
                    onChange={(e) => setBirthPlace(e.target.value)}
                    placeholder="Contoh: Metro"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tanggal Lahir *
                  </label>
                  <input
                    type="date"
                    required
                    value={birthDate}
                    onChange={(e) => setBirthDate(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Alamat Lengkap *
                </label>
                <textarea
                  rows={2}
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Jalan, nomor rumah, RT/RW"
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Kelurahan / Desa *
                  </label>
                  <input
                    type="text"
                    required
                    value={village}
                    onChange={(e) => setVillage(e.target.value)}
                    placeholder="Contoh: Imopuro"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Kecamatan *
                  </label>
                  <input
                    type="text"
                    required
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder="Contoh: Metro Pusat"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Kabupaten / Kota *
                  </label>
                  <input
                    type="text"
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Provinsi *
                  </label>
                  <input
                    type="text"
                    required
                    value={province}
                    onChange={(e) => setProvince(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>
            </div>

            {/* SECTION B */}
            <div className={activeTab === 'B' ? 'space-y-4' : 'hidden'}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Nama SD / MI Asal *
                  </label>
                  <input
                    type="text"
                    required
                    value={originSchoolName}
                    onChange={(e) => setOriginSchoolName(e.target.value)}
                    placeholder="Contoh: SD Xaverius Metro"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    NPSN Sekolah Asal
                  </label>
                  <input
                    type="text"
                    value={originSchoolNpsn}
                    onChange={(e) => setOriginSchoolNpsn(e.target.value)}
                    placeholder="8 digit NPSN"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Alamat Sekolah Asal
                  </label>
                  <input
                    type="text"
                    value={originSchoolAddress}
                    onChange={(e) => setOriginSchoolAddress(e.target.value)}
                    placeholder="Alamat SD/MI asal"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tahun Lulus *
                  </label>
                  <input
                    type="text"
                    required
                    value={graduationYear}
                    onChange={(e) => setGraduationYear(e.target.value)}
                    placeholder="2027"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>
            </div>

            {/* SECTION C */}
            <div className={activeTab === 'C' ? 'space-y-5' : 'hidden'}>
              <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800">
                <h4 className="text-xs font-bold text-[#2563EB] dark:text-[#60A5FA] mb-3">
                  Data Ayah Kandung
                </h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama Ayah *</label>
                    <input
                      type="text"
                      required
                      value={fatherName}
                      onChange={(e) => setFatherName(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      Penghasilan Ayah per Bulan
                    </label>
                    <select
                      value={fatherIncome}
                      onChange={(e) => setFatherIncome(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="">-- Pilih Penghasilan Ayah --</option>
                      {fatherIncome && !resolvedIncomeOptions.includes(fatherIncome) && (
                        <option value={fatherIncome}>{fatherIncome}</option>
                      )}
                      {resolvedIncomeOptions.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Pekerjaan Ayah</label>
                    <input
                      type="text"
                      value={fatherJob}
                      onChange={(e) => setFatherJob(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Pendidikan Terakhir Ayah</label>
                    <select
                      value={fatherEducation}
                      onChange={(e) => setFatherEducation(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                    >
                      {EDUCATIONS.map((ed) => (
                        <option key={ed} value={ed}>
                          {ed}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800">
                <h4 className="text-xs font-bold text-[#2563EB] dark:text-[#60A5FA] mb-3">
                  Data Ibu Kandung
                </h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama Ibu *</label>
                    <input
                      type="text"
                      required
                      value={motherName}
                      onChange={(e) => setMotherName(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      Penghasilan Ibu per Bulan
                    </label>
                    <select
                      value={motherIncome}
                      onChange={(e) => setMotherIncome(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                    >
                      <option value="">-- Pilih Penghasilan Ibu --</option>
                      {motherIncome && !resolvedIncomeOptions.includes(motherIncome) && (
                        <option value={motherIncome}>{motherIncome}</option>
                      )}
                      {resolvedIncomeOptions.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Pekerjaan Ibu</label>
                    <input
                      type="text"
                      value={motherJob}
                      onChange={(e) => setMotherJob(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Pendidikan Terakhir Ibu</label>
                    <select
                      value={motherEducation}
                      onChange={(e) => setMotherEducation(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                    >
                      {EDUCATIONS.map((ed) => (
                        <option key={ed} value={ed}>
                          {ed}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800 space-y-3">
                <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Data Wali & Alamat Orang Tua
                </h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama Wali (Opsional)</label>
                    <input
                      type="text"
                      value={guardianName}
                      onChange={(e) => setGuardianName(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nomor HP Wali</label>
                    <input
                      type="tel"
                      value={guardianPhone}
                      onChange={(e) => setGuardianPhone(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Alamat Orang Tua / Wali</label>
                  <textarea
                    rows={2}
                    value={parentAddress}
                    onChange={(e) => setParentAddress(e.target.value)}
                    placeholder="Kosongkan jika sama dengan alamat calon murid"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>
            </div>

            {/* SECTION D */}
            <div className={activeTab === 'D' ? 'space-y-4' : 'hidden'}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Jalur Pendaftaran *
                  </label>
                  <select
                    value={registrationPath}
                    onChange={(e) => setRegistrationPath(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  >
                    {PATHS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Pilihan Tempat Tinggal *
                  </label>
                  <select
                    value={residenceChoice}
                    onChange={(e) => setResidenceChoice(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="Orang Tua/Wali">Tinggal Bersama Orang Tua/Wali</option>
                    <option value="Asrama Putri">Asrama Putri</option>
                    <option value="Kost / Saudara">Kost / Keluarga</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Prestasi Akademik
                </label>
                <input
                  type="text"
                  value={academicAchievement}
                  onChange={(e) => setAcademicAchievement(e.target.value)}
                  placeholder="Contoh: Peringkat 1 Kelas, Juara OSN Matematika"
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Prestasi Nonakademik
                </label>
                <input
                  type="text"
                  value={nonAcademicAchievement}
                  onChange={(e) => setNonAcademicAchievement(e.target.value)}
                  placeholder="Contoh: Juara Renang O2SN, Paduan Suara, Pramuka"
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Informasi Beasiswa (Jika Ada)
                </label>
                <input
                  type="text"
                  value={scholarshipInfo}
                  onChange={(e) => setScholarshipInfo(e.target.value)}
                  placeholder="Contoh: PIP / Beasiswa Yayasan / Beasiswa Prestasi"
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Keterangan Tambahan
                </label>
                <textarea
                  rows={3}
                  value={additionalNotes}
                  onChange={(e) => setAdditionalNotes(e.target.value)}
                  placeholder="Catatan khusus kesehatan, kebutuhan belajar, atau informasi lain..."
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            </div>

            {/* SECTION E: PENGEMBALIAN BERKAS, WAWANCARA & PEMBAYARAN AWAL */}
            <div className={activeTab === 'E' ? 'space-y-5' : 'hidden'}>
              {/* 1. Pengembalian Berkas */}
              <div className="rounded-xl border border-[#E2E8F0] p-4 space-y-3 dark:border-slate-800">
                <h4 className="text-xs font-bold text-[#102A56] dark:text-[#93C5FD]">
                  1. Status Pengembalian Berkas Calon Murid
                </h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Status Berkas</label>
                    <select
                      value={fileReturnStatus}
                      onChange={(e) => setFileReturnStatus(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
                    >
                      {FILE_RETURN_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Tgl Berkas Diserahkan</label>
                    <input
                      type="date"
                      value={fileSubmittedDate}
                      onChange={(e) => setFileSubmittedDate(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Tgl Berkas Dikembalikan</label>
                    <input
                      type="date"
                      value={fileReturnedDate}
                      onChange={(e) => setFileReturnedDate(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Petugas Penerima Berkas</label>
                    <input
                      type="text"
                      value={fileReceiverName}
                      onChange={(e) => setFileReceiverName(e.target.value)}
                      placeholder="Nama petugas penerima"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Keterangan Berkas</label>
                    <input
                      type="text"
                      value={fileNotes}
                      onChange={(e) => setFileNotes(e.target.value)}
                      placeholder="Catatan kelengkapan berkas fisik"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                </div>
              </div>

              {/* 2. Status Wawancara */}
              <div className="rounded-xl border border-[#E2E8F0] p-4 space-y-3 dark:border-slate-800">
                <h4 className="text-xs font-bold text-[#102A56] dark:text-[#93C5FD]">
                  2. Pemantauan Wawancara Calon Murid / Orang Tua
                </h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Status Wawancara</label>
                    <select
                      value={interviewStatus}
                      onChange={(e) => setInterviewStatus(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
                    >
                      {INTERVIEW_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Tanggal Wawancara</label>
                    <input
                      type="date"
                      value={interviewDate}
                      onChange={(e) => setInterviewDate(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Jam Wawancara</label>
                    <input
                      type="text"
                      value={interviewTime}
                      onChange={(e) => setInterviewTime(e.target.value)}
                      placeholder="Contoh: 08.00 s.d. 13.00"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nama Petugas Pewawancara</label>
                    <input
                      type="text"
                      value={interviewerName}
                      onChange={(e) => setInterviewerName(e.target.value)}
                      placeholder="Nama guru/panitia pewawancara"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Hasil / Catatan Wawancara</label>
                    <input
                      type="text"
                      value={interviewNotes}
                      onChange={(e) => setInterviewNotes(e.target.value)}
                      placeholder="Ringkasan hasil atau jadwal ulang"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                </div>
              </div>

              {/* 3. Status Pembayaran Awal */}
              <div className="rounded-xl border border-[#E2E8F0] p-4 space-y-3 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-[#102A56] dark:text-[#93C5FD]">
                    3. Pemantauan Pembayaran Awal Pendaftaran
                  </h4>
                  <span className="font-mono text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                    Nominal: {formatRupiah(Number(initialPaymentAmount) || 0)}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Status Pembayaran Awal</label>
                    <select
                      value={initialPaymentStatus}
                      onChange={(e) => setInitialPaymentStatus(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
                    >
                      {INITIAL_PAYMENT_STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nominal Pembayaran (Rp)</label>
                    <input
                      type="number"
                      min={0}
                      step={1000}
                      value={initialPaymentAmount}
                      onChange={(e) => setInitialPaymentAmount(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Tanggal Pembayaran</label>
                    <input
                      type="date"
                      value={initialPaymentDate}
                      onChange={(e) => setInitialPaymentDate(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Metode Pembayaran</label>
                    <select
                      value={initialPaymentMethod}
                      onChange={(e) => setInitialPaymentMethod(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                    >
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Nomor Bukti / Kuitansi</label>
                    <input
                      type="text"
                      value={initialPaymentReceiptNumber}
                      onChange={(e) => setInitialPaymentReceiptNumber(e.target.value)}
                      placeholder="Contoh: KWT-2027-001"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Petugas Verifikasi</label>
                    <input
                      type="text"
                      value={initialPaymentVerifierName}
                      onChange={(e) => setInitialPaymentVerifierName(e.target.value)}
                      placeholder="Nama petugas bendahara/panitia"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-[#CBD5E1] bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/40">
                  <div className="text-xs">
                    <p className="font-semibold text-[#102A56] dark:text-slate-200">
                      Bukti Pembayaran Awal (Foto / PDF, maks. 4 MB)
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {initialPaymentProofName
                        ? `Terlampir: ${initialPaymentProofName}`
                        : 'Belum ada file bukti pembayaran diunggah'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {initialPaymentProofData && (
                      <button
                        type="button"
                        onClick={() => {
                          setInitialPaymentProofData(null);
                          setInitialPaymentProofName(null);
                        }}
                        className="rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400"
                      >
                        Hapus Bukti
                      </button>
                    )}
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE]/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                      <Upload className="h-3.5 w-3.5 text-[#2563EB]" />
                      <span>{initialPaymentProofData ? 'Ganti Bukti' : 'Unggah Bukti'}</span>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        className="hidden"
                        onChange={(e) => handlePaymentProofUpload(e.target.files?.[0])}
                      />
                    </label>
                  </div>
                </div>
              </div>
            </div>

            {/* SECTION F: STATUS PENERIMAAN & DOKUMEN */}
            <div className={activeTab === 'F' ? 'space-y-5' : 'hidden'}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Status Penerimaan *
                  </label>
                  <select
                    value={currentStatus}
                    onChange={(e) => setCurrentStatus(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-semibold dark:border-slate-700 dark:bg-slate-800"
                  >
                    {STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Catatan Verifikasi Status
                  </label>
                  <input
                    type="text"
                    value={statusNote}
                    onChange={(e) => setStatusNote(e.target.value)}
                    placeholder="Contoh: Diterima pada gelombang 1"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Unggah Dokumen Persyaratan & Piagam (PDF, JPG, PNG · Maks. 4 MB per berkas)
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-3">
                  Piagam Juara 1, 2, dan 3 bersifat opsional bagi pendaftar yang memiliki prestasi.
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {DOC_SLOTS.map((slot) => {
                    const existingDoc = documents.find((d) => d.documentType === slot.type);
                    const isImage = existingDoc?.mimeType.startsWith('image/');

                    return (
                      <div
                        key={slot.type}
                        className="flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-slate-50/50 p-3.5 dark:border-slate-800 dark:bg-slate-800/40"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#102A56] dark:text-slate-200">
                              {slot.label}
                            </p>
                            {existingDoc ? (
                              <p className="mt-1 flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">
                                  Sudah diunggah · {existingDoc.fileName}
                                </span>
                              </p>
                            ) : (
                              <p className="mt-1 text-[11px] text-slate-400">Belum diunggah</p>
                            )}
                          </div>
                          {existingDoc && (
                            <button
                              type="button"
                              onClick={() =>
                                setDocToDelete({ type: slot.type, label: slot.label })
                              }
                              className="rounded-lg p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 shrink-0"
                              title={`Hapus ${slot.label}`}
                              aria-label={`Hapus ${slot.label}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>

                        {existingDoc && isImage && (
                          <img
                            src={existingDoc.fileData}
                            alt={slot.label}
                            className="mt-2.5 h-24 w-full rounded-lg object-cover border border-[#E2E8F0] dark:border-slate-700"
                          />
                        )}
                        {existingDoc && !isImage && (
                          <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                            <FileText className="h-4 w-4 shrink-0 text-[#2563EB]" />
                            <span className="truncate">{existingDoc.fileName}</span>
                          </div>
                        )}

                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          {existingDoc && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewDoc({ doc: existingDoc, label: slot.label })
                              }
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE] dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200"
                            >
                              <Eye className="h-3.5 w-3.5 text-[#2563EB]" />
                              <span>Lihat</span>
                            </button>
                          )}
                          <label className="flex-1 inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE]/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                            <Upload className="h-3.5 w-3.5 text-[#2563EB]" />
                            <span>{existingDoc ? 'Ganti Berkas' : 'Pilih Berkas'}</span>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,.jpg,.jpeg,.png,.pdf,application/pdf"
                              className="hidden"
                              onChange={(e) => {
                                handleFileUpload(slot.type, e.target.files?.[0]);
                                e.target.value = '';
                              }}
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Footer Navigation & Save */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F4F7FC] px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex items-center gap-2">
              {activeTab !== 'A' && (
                <button
                  type="button"
                  onClick={() => setActiveTab(tabOrder[tabOrder.indexOf(activeTab) - 1])}
                  className="rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  Sebelumnya
                </button>
              )}
              {activeTab !== 'F' && (
                <button
                  type="button"
                  onClick={() => setActiveTab(tabOrder[tabOrder.indexOf(activeTab) + 1])}
                  className="rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE]/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  Bagian Berikutnya
                </button>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={requestCloseForm}
                className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60 transition-opacity"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{editingApplicant ? 'Simpan Perubahan' : 'Simpan Pendaftar'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Confirm Document Delete */}
      <ConfirmDialog
        open={Boolean(docToDelete)}
        title="Hapus Dokumen Terunggah?"
        message={
          docToDelete
            ? `Dokumen "${docToDelete.label}" akan dihapus dari formulir ini. Anda dapat mengunggah berkas pengganti kapan saja sebelum atau sesudah menyimpan.`
            : ''
        }
        confirmLabel="Ya, Hapus Dokumen"
        onConfirm={() => {
          if (docToDelete) {
            removeDocument(docToDelete.type);
            setDocToDelete(null);
          }
        }}
        onCancel={() => setDocToDelete(null)}
      />

      {/* In-App Document Preview Modal */}
      {previewDoc && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#102A56]/70 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-[#F4F7FC] px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#102A56] dark:text-white">
                  {previewDoc.label}
                </p>
                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {previewDoc.doc.fileName}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={previewDoc.doc.fileData}
                  download={previewDoc.doc.fileName}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Unduh</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800"
                  aria-label="Tutup pratinjau"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center dark:bg-slate-950/60">
              {previewDoc.doc.mimeType.startsWith('image/') ? (
                <img
                  src={previewDoc.doc.fileData}
                  alt={previewDoc.label}
                  className="max-h-[72vh] w-auto rounded-lg object-contain shadow-md"
                />
              ) : (
                <iframe
                  src={previewDoc.doc.fileData}
                  title={previewDoc.label}
                  className="h-[72vh] w-full rounded-lg border border-[#E2E8F0] bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDiscardOpen}
        title="Keluar Tanpa Menyimpan?"
        message="Terdapat data formulir pendaftaran yang telah diubah dan belum disimpan. Jika keluar sekarang, perubahan tersebut akan dibatalkan."
        confirmLabel="Keluar & Abaikan Perubahan"
        cancelLabel="Tetap di Halaman"
        danger
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </div>
  );
};
