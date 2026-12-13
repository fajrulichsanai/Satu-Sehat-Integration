import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  In,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import { Patient } from './entities/patient.entity';
import { Encounter } from '../encounters/entities/encounter.entity';
import { EncounterSoapNote } from '../encounter-soap-notes/entities/encounter-soap-note.entity';
import { PhysicalExamination } from '../physical-examination/entities/physical-examination.entity';
import { DentalExamination } from '../dental-examination/entities/dental-examination.entity';
import { PrescriptionItem } from '../prescriptions/entities/prescription-item.entity';
import { Billing } from '../billing/entities/billing.entity';
import {
  SupportingExamImage,
  SupportingExamImageType,
} from '../supporting-exam/entities/supporting-exam-image.entity';
import { PatientRecall } from '../recalls/entities/patient-recall.entity';
import {
  CreatePatientDto,
  PatientCategory,
  PatientQueryDto,
  UpdatePatientDto,
} from './dto/patient.dto';
import { paginate, PaginatedResult } from '../../common/dto/pagination.dto';
import { SatusehatClientService } from '../satusehat/satusehat-client.service';
import { TreatmentPlansService } from '../treatment-plans/treatment-plans.service';
import { FamilyHistoryService } from './family-history.service';
import { MedicationHistoryService } from './medication-history.service';
import { hashNik, maskNik } from '../../common/utils/nik-crypto.util';
import { SumberInformasi } from '../../enums/sumber-informasi.enum';
import type {
  PatientHistoryQueryDto,
  SearchSatusehatPatientDto,
} from './dto/patient.dto';
import {
  ClinicalAccessService,
  type ClinicalUser,
} from '../clinical-access/clinical-access.service';

// Bayi = belum punya NIK sendiri dan didaftarkan memakai NIK ibu. Harus sama
// dengan aturan di frontend (list-pasien) agar filter & statistik konsisten.
const BABY_CONDITION =
  "((p.nik IS NULL OR p.nik = '') AND p.nikIbu IS NOT NULL AND p.nikIbu <> '')";

interface MetaAdAttribution {
  metaAdId: string | null;
  metaCampaignId: string | null;
}
const NO_META_AD: MetaAdAttribution = { metaAdId: null, metaCampaignId: null };

@Injectable()
export class PatientsService {
  private readonly logger = new Logger(PatientsService.name);

  constructor(
    @InjectRepository(Patient)
    private readonly patientRepository: Repository<Patient>,
    @InjectRepository(Encounter)
    private readonly encounterRepository: Repository<Encounter>,
    @InjectRepository(EncounterSoapNote)
    private readonly encounterSoapNoteRepository: Repository<EncounterSoapNote>,
    @InjectRepository(PhysicalExamination)
    private readonly physicalExaminationRepository: Repository<PhysicalExamination>,
    @InjectRepository(DentalExamination)
    private readonly dentalExaminationRepository: Repository<DentalExamination>,
    @InjectRepository(PrescriptionItem)
    private readonly prescriptionItemRepository: Repository<PrescriptionItem>,
    @InjectRepository(Billing)
    private readonly billingRepository: Repository<Billing>,
    @InjectRepository(SupportingExamImage)
    private readonly supportingExamImageRepository: Repository<SupportingExamImage>,
    @InjectRepository(PatientRecall)
    private readonly patientRecallRepository: Repository<PatientRecall>,
    private readonly dataSource: DataSource,
    private readonly satusehatClient: SatusehatClientService,
    private readonly treatmentPlansService: TreatmentPlansService,
    private readonly familyHistory: FamilyHistoryService,
    private readonly medicationHistory: MedicationHistoryService,
    @Optional() private readonly clinicalAccess?: ClinicalAccessService,
  ) {}

  async findAll(
    clinicId: number,
    query: PatientQueryDto,
    user?: ClinicalUser,
  ): Promise<PaginatedResult<Patient>> {
    this.logger.log(
      `[GET-ALL] Mengambil daftar pasien | clinicId=${clinicId}, search=${query.search || '-'}`,
    );
    const qb = this.scopedPatientQuery(clinicId, query.search, user);

    if (query.gender) {
      qb.andWhere('p.gender = :gender', { gender: query.gender });
    }

    if (query.kategori === PatientCategory.BAYI) {
      qb.andWhere(BABY_CONDITION);
    } else if (query.kategori === PatientCategory.UMUM) {
      qb.andWhere(`NOT ${BABY_CONDITION}`);
    }

    const sortBy = query.sortBy || 'p.createdAt';
    const validSortColumns = ['p.name', 'p.noRm', 'p.createdAt', 'p.updatedAt'];
    const finalSort = validSortColumns.includes(sortBy)
      ? sortBy
      : 'p.createdAt';
    qb.orderBy(finalSort, query.sortOrder);

    return paginate(qb, query);
  }

  /**
   * Ringkasan jumlah pasien untuk kartu statistik di daftar pasien. Dihitung
   * di server agar angka tetap benar meskipun daftar dimuat per halaman.
   * Laki-laki/perempuan tidak termasuk bayi (sama seperti pengelompokan UI).
   */
  async getStats(
    clinicId: number,
    search: string | undefined,
    user?: ClinicalUser,
  ): Promise<{ total: number; male: number; female: number; baby: number }> {
    const raw = await this.scopedPatientQuery(clinicId, search, user)
      .select('COUNT(*)', 'total')
      .addSelect(`SUM(CASE WHEN ${BABY_CONDITION} THEN 1 ELSE 0 END)`, 'baby')
      .addSelect(
        `SUM(CASE WHEN NOT ${BABY_CONDITION} AND p.gender = 'male' THEN 1 ELSE 0 END)`,
        'male',
      )
      .addSelect(
        `SUM(CASE WHEN NOT ${BABY_CONDITION} AND p.gender = 'female' THEN 1 ELSE 0 END)`,
        'female',
      )
      .getRawOne<Record<string, string | number | null>>();
    const num = (v: string | number | null | undefined) => Number(v ?? 0) || 0;
    return {
      total: num(raw?.total),
      male: num(raw?.male),
      female: num(raw?.female),
      baby: num(raw?.baby),
    };
  }

  /** Hash NIK hanya untuk istilah yang berbentuk NIK; gagal hash tidak boleh mematikan pencarian. */
  private nikSearchHash(term: string): string | null {
    if (!/^\d{16}$/.test(term)) return null;
    try {
      return hashNik(term);
    } catch {
      return null;
    }
  }

  private scopedPatientQuery(
    clinicId: number,
    search: string | undefined,
    user?: ClinicalUser,
  ) {
    const qb = this.patientRepository
      .createQueryBuilder('p')
      .where('p.clinicId = :clinicId', { clinicId });
    // Dokter/perawat hanya melihat pasien yang pernah/sedang ditanganinya
    this.clinicalAccess?.scopePatients(qb, user);

    const term = search?.trim();
    if (term) {
      // % dan _ dari input diperlakukan sebagai huruf biasa. Tanpa klausa
      // ESCAPE: karakter escape bawaan LIKE adalah backslash, dan literal
      // '\\' di dalam ESCAPE membuat query gagal di sebagian mode SQL.
      const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
      const nikHash = this.nikSearchHash(term);
      if (nikHash) {
        qb.andWhere(
          '(p.name LIKE :search OR p.noRm LIKE :search OR p.nikHash = :nikHash)',
          { search: like, nikHash },
        );
      } else {
        qb.andWhere('(p.name LIKE :search OR p.noRm LIKE :search)', {
          search: like,
        });
      }
    }
    return qb;
  }

  /**
   * Pasien yang berulang tahun (promo ulang tahun): hari ini, 7 hari ke
   * depan, atau sepanjang bulan tertentu. Hanya data yang perlu untuk
   * menyapa pasien — tanpa NIK/alamat.
   */
  async getBirthdays(
    clinicId: number,
    range: 'today' | 'week' | 'month' = 'month',
    month?: number,
    now = new Date(),
  ) {
    // Tanggal kalender WIB (UTC+7) supaya "hari ini" tidak bergeser
    const local = new Date(now.getTime() + 7 * 3600_000);
    const year = local.getUTCFullYear();
    const pad = (n: number) => String(n).padStart(2, '0');
    const md = (d: Date) =>
      `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    const isLeap = (y: number) =>
      (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

    let where: string;
    const params: unknown[] = [clinicId];
    const targetMonth = month ?? local.getUTCMonth() + 1;
    if (range === 'month') {
      where = 'MONTH(p.birth_date) = ?';
      params.push(targetMonth);
    } else {
      const days = range === 'today' ? 1 : 7;
      const keys: string[] = [];
      for (let i = 0; i < days; i++) {
        const d = new Date(
          Date.UTC(year, local.getUTCMonth(), local.getUTCDate() + i),
        );
        keys.push(md(d));
        // Lahir 29 Feb dirayakan 28 Feb pada tahun biasa
        if (md(d) === '02-28' && !isLeap(d.getUTCFullYear()))
          keys.push('02-29');
      }
      where = `DATE_FORMAT(p.birth_date, '%m-%d') IN (${keys.map(() => '?').join(', ')})`;
      params.push(...keys);
    }

    const rows: any[] = await this.patientRepository.query(
      `SELECT p.id, p.no_rm AS noRm, p.name, p.gender, p.phone,
         DATE_FORMAT(p.birth_date, '%Y-%m-%d') AS birthDate,
         p.consent_marketing AS consentMarketing,
         (SELECT MAX(e.arrived_time) FROM encounters e
           WHERE e.patient_id = p.id AND e.clinic_id = p.clinic_id) AS lastVisit
       FROM patients p
       WHERE p.clinic_id = ? AND p.birth_date IS NOT NULL AND ${where}
       ORDER BY DATE_FORMAT(p.birth_date, '%m-%d') ASC, p.name ASC
       LIMIT 1000`,
      params,
    );
    const todayKey = md(local);
    return rows.map((r) => {
      const [by, bm, bd] = String(r.birthDate).split('-').map(Number);
      const thisYearKey = `${pad(bm)}-${pad(bd)}`;
      // Usia yang dirayakan pada ulang tahun berikutnya / hari ini
      const turning =
        year - by + (range === 'month' || thisYearKey >= todayKey ? 0 : 1);
      return {
        id: Number(r.id),
        noRm: r.noRm,
        name: r.name,
        gender: r.gender,
        phone: r.phone ?? null,
        birthDate: r.birthDate,
        turning,
        isToday: thisYearKey === todayKey,
        consentMarketing: !!Number(r.consentMarketing),
        lastVisit: r.lastVisit ?? null,
      };
    });
  }

  async getReferralSummary(clinicId: number) {
    this.logger.log(
      `[REFERRAL-SUMMARY] Mengambil ringkasan referral | clinicId=${clinicId}`,
    );

    const bySource = await this.patientRepository
      .createQueryBuilder('p')
      .select('p.sumberInformasi', 'sumberInformasi')
      .addSelect('COUNT(*)', 'count')
      .where('p.clinicId = :clinicId', { clinicId })
      .andWhere('p.sumberInformasi IS NOT NULL')
      .groupBy('p.sumberInformasi')
      .orderBy('count', 'DESC')
      .getRawMany<{ sumberInformasi: string; count: string }>();

    const byReferrer = await this.patientRepository
      .createQueryBuilder('p')
      .innerJoin(Patient, 'referrer', 'referrer.id = p.referrerPatientId')
      .select('referrer.id', 'referrerPatientId')
      .addSelect('referrer.name', 'referrerName')
      .addSelect('COUNT(*)', 'referralCount')
      .where('p.clinicId = :clinicId', { clinicId })
      .andWhere('p.referrerPatientId IS NOT NULL')
      .groupBy('referrer.id')
      .addGroupBy('referrer.name')
      .orderBy('referralCount', 'DESC')
      .getRawMany<{
        referrerPatientId: number;
        referrerName: string;
        referralCount: string;
      }>();

    return {
      bySource: bySource.map((row) => ({
        sumberInformasi: row.sumberInformasi,
        count: parseInt(row.count, 10),
      })),
      byReferrer: byReferrer.map((row) => ({
        referrerPatientId: row.referrerPatientId,
        referrerName: row.referrerName,
        referralCount: parseInt(row.referralCount, 10),
      })),
    };
  }

  async findOne(id: number, clinicId: number): Promise<Patient> {
    this.logger.log(
      `[GET] Mengambil data pasien | id=${id}, clinicId=${clinicId}`,
    );
    const patient = await this.patientRepository.findOne({
      where: { id, clinicId },
    });
    if (!patient) {
      this.logger.warn(
        `[GET] Pasien tidak ditemukan | id=${id}, clinicId=${clinicId}`,
      );
      throw new NotFoundException(`Pasien dengan ID ${id} tidak ditemukan`);
    }
    return patient;
  }

  async findEncounters(patientId: number, clinicId: number) {
    await this.findOne(patientId, clinicId);
    const encounters = await this.encounterRepository.find({
      where: { patientId, clinicId },
      select: {
        id: true,
        status: true,
        serviceType: true,
        chiefComplaint: true,
        arrivedTime: true,
        finishedTime: true,
        practitioner: { id: true, name: true },
      },
      relations: { practitioner: true },
      order: { arrivedTime: 'DESC' },
    });
    return encounters.map((e) => ({
      id: e.id,
      status: e.status,
      serviceType: e.serviceType,
      chiefComplaint: e.chiefComplaint,
      arrivedTime: e.arrivedTime,
      finishedTime: e.finishedTime,
      practitionerName: e.practitioner?.name,
    }));
  }

  async findTreatmentPlans(patientId: number, clinicId: number) {
    await this.findOne(patientId, clinicId);
    return this.treatmentPlansService.findByPatient(patientId, clinicId);
  }

  /**
   * Rekam Medis pasien — satu baris per kunjungan (encounter) berisi semua
   * form yang diisi hari itu (TTV, CPPT/SOAP, pemeriksaan gigi lanjutan,
   * resep, pemeriksaan penunjang). Read-only, agregasi dari data yang sudah
   * ada (bukan form terpisah). Odontogram & Informed Consent TIDAK ada di
   * sini — odontogram adalah chart hidup per-pasien (lihat
   * GET /patients/:id/odontogram) dan informed consent sudah punya listing
   * sendiri per-pasien (lihat GET /patient-consents?patientId=).
   */
  async getMedicalRecord(patientId: number, clinicId: number) {
    await this.findOne(patientId, clinicId);

    const encounters = await this.encounterRepository.find({
      where: { patientId, clinicId },
      relations: { practitioner: true },
      order: { arrivedTime: 'DESC' },
    });
    const encounterIds = encounters.map((e) => e.id);

    const [
      soapNotes,
      physicalExams,
      dentalExams,
      prescriptions,
      supportingExamImages,
    ] = await Promise.all([
      encounterIds.length
        ? this.encounterSoapNoteRepository.find({
            where: { encounterId: In(encounterIds) },
          })
        : Promise.resolve([]),
      encounterIds.length
        ? this.physicalExaminationRepository.find({
            where: { encounterId: In(encounterIds) },
          })
        : Promise.resolve([]),
      encounterIds.length
        ? this.dentalExaminationRepository.find({
            where: { encounterId: In(encounterIds) },
          })
        : Promise.resolve([]),
      encounterIds.length
        ? this.prescriptionItemRepository.find({
            where: { encounterId: In(encounterIds) },
            order: { sortOrder: 'ASC' },
          })
        : Promise.resolve([]),
      encounterIds.length
        ? this.supportingExamImageRepository.find({
            where: { encounterId: In(encounterIds) },
            order: { createdAt: 'ASC' },
          })
        : Promise.resolve([]),
    ]);

    const soapByEncounter = new Map(soapNotes.map((s) => [s.encounterId, s]));
    const examByEncounter = new Map(
      physicalExams.map((p) => [p.encounterId, p]),
    );
    const dentalExamByEncounter = new Map(
      dentalExams.map((d) => [d.encounterId, d]),
    );
    const prescriptionsByEncounter = new Map<number, PrescriptionItem[]>();
    for (const rx of prescriptions) {
      const list = prescriptionsByEncounter.get(rx.encounterId) ?? [];
      list.push(rx);
      prescriptionsByEncounter.set(rx.encounterId, list);
    }
    const imagesByEncounter = new Map<
      number,
      {
        id: number;
        fileUrl: string;
        imageType: string;
        category: string | null;
      }[]
    >();
    for (const img of supportingExamImages) {
      const list = imagesByEncounter.get(img.encounterId) ?? [];
      list.push({
        id: img.id,
        fileUrl: img.fileUrl,
        imageType: img.imageType,
        category: img.category ?? null,
      });
      imagesByEncounter.set(img.encounterId, list);
    }

    return encounters.map((e) => {
      const soap = soapByEncounter.get(e.id);
      const exam = examByEncounter.get(e.id);
      const dentalExam = dentalExamByEncounter.get(e.id);
      return {
        encounter: {
          id: e.id,
          status: e.status,
          serviceType: e.serviceType,
          chiefComplaint: e.chiefComplaint,
          arrivedTime: e.arrivedTime,
          finishedTime: e.finishedTime,
          practitionerName: e.practitioner?.name,
        },
        vitals: exam
          ? {
              bloodPressureSystolic: exam.bloodPressureSystolic,
              bloodPressureDiastolic: exam.bloodPressureDiastolic,
              pulseRate: exam.pulseRate,
              respiratoryRate: exam.respiratoryRate,
              temperature: exam.temperature,
              oxygenSaturation: exam.oxygenSaturation,
              weight: exam.weight,
              height: exam.height,
            }
          : null,
        soap: soap
          ? {
              subjective: soap.subjective,
              objective: soap.objective,
              assessment: soap.assessment,
              treatment: soap.treatment,
              plan: soap.plan,
              controlPlan: soap.controlPlan,
              signature: soap.signature,
            }
          : null,
        dentalExam: dentalExam
          ? {
              ohisDebris: dentalExam.ohisDebris,
              ohisCalculus: dentalExam.ohisCalculus,
              gingivalIndex: dentalExam.gingivalIndex,
              plaqueSurfacesWithPlaque: dentalExam.plaqueSurfacesWithPlaque,
              plaqueSurfacesExamined: dentalExam.plaqueSurfacesExamined,
            }
          : null,
        prescriptions: (prescriptionsByEncounter.get(e.id) ?? []).map((rx) => ({
          drugName: rx.drugName,
          dosage: rx.dosage,
          frequency: rx.frequency,
          quantity: rx.quantity,
        })),
        supportingExamImages: imagesByEncounter.get(e.id) ?? [],
      };
    });
  }

  /**
   * Riwayat kunjungan satu pasien, per bulan & berhalaman. `months` memuat
   * semua bulan yang punya data (untuk navigasi), `days` memuat tanggal
   * datang pada bulan terpilih (atau semua bulan bila tidak difilter).
   */
  async findEncounterHistory(
    patientId: number,
    clinicId: number,
    query: PatientHistoryQueryDto,
  ) {
    await this.findOne(patientId, clinicId);
    const { page, limit, month } = query;
    const scope = (qb: SelectQueryBuilder<Encounter>) => {
      qb.where('e.patient_id = :patientId AND e.clinic_id = :clinicId', {
        patientId,
        clinicId,
      });
      if (month) {
        qb.andWhere("DATE_FORMAT(e.arrived_time, '%Y-%m') = :month", {
          month,
        });
      }
      return qb;
    };

    const [rows, total] = await scope(
      this.encounterRepository
        .createQueryBuilder('e')
        .leftJoinAndSelect('e.practitioner', 'practitioner'),
    )
      .orderBy('e.arrived_time', 'DESC')
      .addOrderBy('e.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const months = await this.encounterRepository
      .createQueryBuilder('e')
      .select("DATE_FORMAT(e.arrived_time, '%Y-%m')", 'month')
      .addSelect('COUNT(*)', 'count')
      .where('e.patient_id = :patientId AND e.clinic_id = :clinicId', {
        patientId,
        clinicId,
      })
      .groupBy('month')
      .orderBy('month', 'DESC')
      .getRawMany<{ month: string; count: string }>();

    const days = await scope(this.encounterRepository.createQueryBuilder('e'))
      .select("DATE_FORMAT(e.arrived_time, '%Y-%m-%d')", 'date')
      .addSelect('COUNT(*)', 'count')
      .groupBy('date')
      .orderBy('date', 'ASC')
      .getRawMany<{ date: string; count: string }>();

    return {
      items: rows.map((e) => ({
        id: e.id,
        status: e.status,
        serviceType: e.serviceType,
        chiefComplaint: e.chiefComplaint,
        arrivedTime: e.arrivedTime,
        finishedTime: e.finishedTime,
        practitionerName: e.practitioner?.name,
      })),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      months: months.map((m) => ({ month: m.month, count: Number(m.count) })),
      days: days.map((d) => ({ date: d.date, count: Number(d.count) })),
    };
  }

  /** Riwayat transaksi (invoice) satu pasien: per bulan & berhalaman. */
  async findBillingHistory(
    patientId: number,
    clinicId: number,
    query: PatientHistoryQueryDto,
  ) {
    await this.findOne(patientId, clinicId);
    const { page, limit, month } = query;
    const scope = (qb: SelectQueryBuilder<Billing>) => {
      qb.where('b.patient_id = :patientId AND b.clinic_id = :clinicId', {
        patientId,
        clinicId,
      });
      if (month) {
        qb.andWhere("DATE_FORMAT(b.created_at, '%Y-%m') = :month", { month });
      }
      return qb;
    };

    const [rows, total] = await scope(
      this.billingRepository
        .createQueryBuilder('b')
        .leftJoinAndSelect('b.items', 'items'),
    )
      .orderBy('b.created_at', 'DESC')
      .addOrderBy('b.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const months = await this.billingRepository
      .createQueryBuilder('b')
      .select("DATE_FORMAT(b.created_at, '%Y-%m')", 'month')
      .addSelect('COUNT(*)', 'count')
      .where('b.patient_id = :patientId AND b.clinic_id = :clinicId', {
        patientId,
        clinicId,
      })
      .groupBy('month')
      .orderBy('month', 'DESC')
      .getRawMany<{ month: string; count: string }>();

    const days = await scope(this.billingRepository.createQueryBuilder('b'))
      .select("DATE_FORMAT(b.created_at, '%Y-%m-%d')", 'date')
      .addSelect('COUNT(*)', 'count')
      .groupBy('date')
      .orderBy('date', 'ASC')
      .getRawMany<{ date: string; count: string }>();

    return {
      items: rows.map((b) => ({
        id: b.id,
        invoiceNumber: b.invoiceNumber,
        status: b.status,
        grandTotal: Number(b.grandTotal),
        paidAmount: Number(b.paidAmount),
        outstandingAmount: Number(b.outstandingAmount),
        createdAt: b.createdAt,
        encounterId: b.encounterId,
        itemNames: (b.items ?? []).map((i) => i.name),
      })),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      months: months.map((m) => ({ month: m.month, count: Number(m.count) })),
      days: days.map((d) => ({ date: d.date, count: Number(d.count) })),
    };
  }

  /**
   * Patient Timeline (PRD 5.1) — semua aktivitas pasien digabung jadi satu
   * daftar kronologis, terisi otomatis dari data yang sudah ada (kunjungan,
   * billing, foto klinis, treatment plan, recall). Tidak ada form khusus,
   * murni agregasi read-only.
   */
  async getTimeline(patientId: number, clinicId: number) {
    await this.findOne(patientId, clinicId);

    const encounters = await this.encounterRepository.find({
      where: { patientId, clinicId },
      relations: { practitioner: true },
      order: { arrivedTime: 'DESC' },
    });
    const encounterIds = encounters.map((e) => e.id);

    const [soapNotes, billings, photos, recalls] = await Promise.all([
      encounterIds.length
        ? this.encounterSoapNoteRepository.find({
            where: { encounterId: In(encounterIds) },
          })
        : Promise.resolve([]),
      this.billingRepository.find({
        where: { patientId, clinicId },
        relations: { items: true },
        order: { createdAt: 'DESC' },
      }),
      encounterIds.length
        ? this.supportingExamImageRepository.find({
            where: { encounterId: In(encounterIds) },
            order: { createdAt: 'DESC' },
          })
        : Promise.resolve([]),
      this.patientRecallRepository.find({
        where: { patientId, clinicId },
        relations: { tarif: true },
        order: { dueDate: 'DESC' },
      }),
    ]);

    const soapByEncounter = new Map(soapNotes.map((s) => [s.encounterId, s]));
    const billingsByEncounter = new Map<number, Billing[]>();
    for (const b of billings) {
      const list = billingsByEncounter.get(b.encounterId) ?? [];
      list.push(b);
      billingsByEncounter.set(b.encounterId, list);
    }

    const treatmentPlans = await this.treatmentPlansService.findByPatient(
      patientId,
      clinicId,
    );

    type TimelineItem = {
      type: 'kunjungan' | 'billing' | 'foto' | 'treatment_plan' | 'recall';
      date: string;
      title: string;
      subtitle?: string;
      meta?: Record<string, unknown>;
    };

    const items: TimelineItem[] = [];

    for (const e of encounters) {
      const soap = soapByEncounter.get(e.id);
      const encounterBillings = billingsByEncounter.get(e.id) ?? [];
      const tindakanNames = encounterBillings
        .flatMap((b) => b.items?.map((i) => i.name) ?? [])
        .join(', ');
      items.push({
        type: 'kunjungan',
        date: (e.finishedTime ?? e.arrivedTime).toISOString(),
        title: tindakanNames || e.chiefComplaint || 'Kunjungan',
        subtitle: e.practitioner?.name
          ? `drg. ${e.practitioner.name}`
          : undefined,
        meta: {
          encounterId: e.id,
          status: e.status,
          soapSummary: soap?.assessment || soap?.subjective || null,
        },
      });
    }

    for (const b of billings) {
      items.push({
        type: 'billing',
        date: b.createdAt.toISOString(),
        title: `Invoice ${b.invoiceNumber}`,
        subtitle: `Rp ${Number(b.grandTotal).toLocaleString('id-ID')} · ${b.status}`,
        meta: { billingId: b.id, encounterId: b.encounterId, status: b.status },
      });
    }

    for (const p of photos) {
      items.push({
        type: 'foto',
        date: p.createdAt.toISOString(),
        title: p.category
          ? `Foto ${p.category}`
          : p.imageType === SupportingExamImageType.XRAY
            ? 'Rontgen'
            : 'Foto Klinis',
        subtitle: p.notes || undefined,
        meta: { imageId: p.id, fileUrl: p.fileUrl, encounterId: p.encounterId },
      });
    }

    for (const r of recalls) {
      items.push({
        type: 'recall',
        date: new Date(`${r.dueDate}T00:00:00`).toISOString(),
        title: `Recall: ${r.tarif?.name ?? 'Kontrol'}`,
        subtitle: r.status,
        meta: { recallId: r.id, status: r.status },
      });
    }

    for (const tp of treatmentPlans) {
      items.push({
        type: 'treatment_plan',
        date: new Date(tp.createdAt).toISOString(),
        title: tp.label || tp.treatmentType,
        subtitle: `${tp.status} · tahap ${tp.currentStage}/${tp.totalStages ?? '-'}`,
        meta: { treatmentPlanId: tp.id, status: tp.status },
      });
    }

    items.sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
    );

    return items;
  }

  async create(
    clinicId: number,
    dto: CreatePatientDto,
    noRmOverride?: string,
  ): Promise<Patient> {
    this.logger.log(
      `[CREATE] Membuat pasien baru | clinicId=${clinicId}, name=${dto.name}, nik=${dto.nik ? maskNik(dto.nik) : 'bayi'}`,
    );
    if (dto.nik) {
      await this.checkDuplicateNik(dto.nik, clinicId);
    }

    const riwayatKeluarga = dto.riwayatKeluarga?.length
      ? await this.familyHistory.normalize(
          dto.riwayatKeluarga,
          null,
          clinicId,
          null,
        )
      : null;
    const riwayatObat = dto.riwayatObat?.length
      ? await this.medicationHistory.normalize(
          dto.riwayatObat,
          null,
          clinicId,
          null,
        )
      : null;
    const metaAd = await this.resolveMetaAd(
      clinicId,
      dto.sumberInformasi,
      dto.metaAdId,
    );
    const saved = await this.createWithNoRmRetry(
      clinicId,
      { ...dto, riwayatKeluarga: undefined, riwayatObat: undefined },
      noRmOverride,
      1,
      riwayatKeluarga,
      riwayatObat,
      metaAd,
    );

    this.logger.log(
      `[CREATE] Pasien berhasil dibuat | id=${saved.id}, noRm=${saved.noRm}, clinicId=${clinicId}`,
    );
    return saved;
  }

  private async createWithNoRmRetry(
    clinicId: number,
    dto: CreatePatientDto,
    noRmOverride?: string,
    attempt = 1,
    riwayatKeluarga: Patient['riwayatKeluarga'] = null,
    riwayatObat: Patient['riwayatObat'] = null,
    metaAd: MetaAdAttribution = NO_META_AD,
  ): Promise<Patient> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        // Data migration (see PatientImportService) passes noRmOverride to
        // preserve a clinic's existing RM numbers instead of renumbering —
        // generateNoRm's own scan already excludes non-numeric/legacy-style
        // no_rm values for exactly this reason, so the two schemes coexist
        // without colliding on the sequence.
        const noRm =
          noRmOverride || (await this.generateNoRm(manager, clinicId));
        const patient = manager.create(Patient, {
          clinicId,
          noRm,
          nik: dto.nik,
          nikHash: dto.nik ? hashNik(dto.nik) : null,
          nikIbu: dto.nikIbu,
          namaWali: dto.namaWali,
          hubunganWali: dto.hubunganWali,
          birthOrder: dto.birthOrder,
          name: dto.name,
          birthDate: dto.dateOfBirth ? new Date(dto.dateOfBirth) : undefined,
          gender: dto.gender,
          phone: dto.phone,
          email: dto.email,
          pekerjaan: dto.pekerjaan,
          address: dto.address,
          kelurahan: dto.kelurahan,
          kecamatan: dto.kecamatan,
          city: dto.city,
          province: dto.province,
          postalCode: dto.postalCode,
          maritalStatus: dto.maritalStatus,
          sumberInformasi: dto.sumberInformasi,
          detailSumber: dto.detailSumber,
          referrerPatientId: dto.referrerPatientId,
          metaAdId: metaAd.metaAdId,
          metaCampaignId: metaAd.metaCampaignId,
          golonganDarah: dto.golonganDarah,
          rhesus: dto.rhesus,
          punyaAlergi: dto.punyaAlergi ?? false,
          catatanAlergi: dto.catatanAlergi,
          riwayatHipertensi: dto.riwayatHipertensi ?? false,
          riwayatDiabetes: dto.riwayatDiabetes ?? false,
          riwayatParuParu: dto.riwayatParuParu ?? false,
          riwayatSyaraf: dto.riwayatSyaraf ?? false,
          riwayatSistemikLainnya: dto.riwayatSistemikLainnya ?? false,
          catatanSistemikLainnya: dto.catatanSistemikLainnya,
          riwayatKeluarga,
          riwayatObat,
          alergiObat: dto.alergiObat ?? false,
          alergiMakanan: dto.alergiMakanan ?? false,
          preferensiKontak: dto.preferensiKontak,
          preferensiJamKontak: dto.preferensiJamKontak,
          catatanPreferensi: dto.catatanPreferensi,
          consentMarketing: dto.consentMarketing ?? false,
          consentTanggal: dto.consentTanggal
            ? new Date(dto.consentTanggal)
            : undefined,
          consentVersion: dto.consentVersion,
        });

        return manager.save(patient);
      });
    } catch (err) {
      const isDuplicateNoRm =
        err instanceof QueryFailedError &&
        String((err as { code?: string }).code) === 'ER_DUP_ENTRY' &&
        String((err as { sqlMessage?: string }).sqlMessage || '').includes(
          'no_rm',
        );
      // An explicit noRmOverride colliding is never auto-regenerated — the
      // caller asked for that specific number (data migration preserving a
      // clinic's existing RM), so silently picking a different one instead
      // would defeat the point. Surface it as a clear conflict.
      if (isDuplicateNoRm && noRmOverride) {
        throw new ConflictException(
          `No. RM "${noRmOverride}" sudah digunakan oleh pasien lain di klinik ini`,
        );
      }
      if (isDuplicateNoRm && !noRmOverride && attempt < 5) {
        return this.createWithNoRmRetry(
          clinicId,
          dto,
          undefined,
          attempt + 1,
          riwayatKeluarga,
          riwayatObat,
          metaAd,
        );
      }
      throw err;
    }
  }

  /**
   * Iklan Meta yang dilihat pasien → iklan + kampanyenya. Kosong bila sumber
   * bukan iklan Meta atau admin memilih "tidak ingat". Iklan harus milik
   * klinik ini (katalog/insight hasil sinkron Meta Ads).
   */
  private async resolveMetaAd(
    clinicId: number,
    sumber: SumberInformasi | null | undefined,
    metaAdId: string | null | undefined,
  ): Promise<MetaAdAttribution> {
    if (sumber !== SumberInformasi.IKLAN_META || !metaAdId) return NO_META_AD;
    const [row] = await this.dataSource.query(
      `SELECT ad_id, campaign_id FROM meta_ads_ads WHERE clinic_id = ? AND ad_id = ?
       UNION ALL
       SELECT ad_id, campaign_id FROM meta_ads_daily WHERE clinic_id = ? AND ad_id = ?
       LIMIT 1`,
      [clinicId, metaAdId, clinicId, metaAdId],
    );
    if (!row) {
      throw new BadRequestException(
        'Iklan Meta yang dipilih tidak ditemukan di klinik ini. Muat ulang halaman lalu pilih lagi.',
      );
    }
    return {
      metaAdId: String(row.ad_id),
      metaCampaignId: row.campaign_id ? String(row.campaign_id) : null,
    };
  }

  async update(
    id: number,
    clinicId: number,
    dto: UpdatePatientDto,
  ): Promise<Patient> {
    this.logger.log(
      `[UPDATE] Memperbarui data pasien | id=${id}, clinicId=${clinicId}`,
    );
    const patient = await this.findOne(id, clinicId);

    if (dto.nik && dto.nik !== patient.nik) {
      await this.checkDuplicateNik(dto.nik, clinicId, id);
    }

    if (dto.riwayatObat !== undefined) {
      patient.riwayatObat = await this.medicationHistory.normalize(
        dto.riwayatObat,
        patient.riwayatObat,
        clinicId,
        patient.id,
      );
    }

    if (dto.riwayatKeluarga !== undefined) {
      patient.riwayatKeluarga = await this.familyHistory.normalize(
        dto.riwayatKeluarga,
        patient.riwayatKeluarga,
        clinicId,
        patient.id,
      );
    }

    Object.assign(patient, {
      nik: dto.nik ?? patient.nik,
      nikHash: dto.nik ? hashNik(dto.nik) : patient.nikHash,
      nikIbu: dto.nikIbu ?? patient.nikIbu,
      namaWali: dto.namaWali ?? patient.namaWali,
      hubunganWali: dto.hubunganWali ?? patient.hubunganWali,
      birthOrder: dto.birthOrder ?? patient.birthOrder,
      name: dto.name ?? patient.name,
      birthDate: dto.dateOfBirth
        ? new Date(dto.dateOfBirth)
        : patient.birthDate,
      gender: dto.gender ?? patient.gender,
      phone: dto.phone ?? patient.phone,
      email: dto.email ?? patient.email,
      pekerjaan: dto.pekerjaan ?? patient.pekerjaan,
      address: dto.address ?? patient.address,
      kelurahan: dto.kelurahan ?? patient.kelurahan,
      kecamatan: dto.kecamatan ?? patient.kecamatan,
      city: dto.city ?? patient.city,
      province: dto.province ?? patient.province,
      postalCode: dto.postalCode ?? patient.postalCode,
      maritalStatus: dto.maritalStatus ?? patient.maritalStatus,
      sumberInformasi: dto.sumberInformasi ?? patient.sumberInformasi,
      detailSumber: dto.detailSumber ?? patient.detailSumber,
      referrerPatientId: dto.referrerPatientId ?? patient.referrerPatientId,
      golonganDarah: dto.golonganDarah ?? patient.golonganDarah,
      rhesus: dto.rhesus ?? patient.rhesus,
      punyaAlergi: dto.punyaAlergi ?? patient.punyaAlergi,
      catatanAlergi: dto.catatanAlergi ?? patient.catatanAlergi,
      riwayatHipertensi: dto.riwayatHipertensi ?? patient.riwayatHipertensi,
      riwayatDiabetes: dto.riwayatDiabetes ?? patient.riwayatDiabetes,
      riwayatParuParu: dto.riwayatParuParu ?? patient.riwayatParuParu,
      riwayatSyaraf: dto.riwayatSyaraf ?? patient.riwayatSyaraf,
      riwayatSistemikLainnya:
        dto.riwayatSistemikLainnya ?? patient.riwayatSistemikLainnya,
      catatanSistemikLainnya:
        dto.catatanSistemikLainnya ?? patient.catatanSistemikLainnya,
      alergiObat: dto.alergiObat ?? patient.alergiObat,
      alergiMakanan: dto.alergiMakanan ?? patient.alergiMakanan,
      preferensiKontak: dto.preferensiKontak ?? patient.preferensiKontak,
      preferensiJamKontak:
        dto.preferensiJamKontak ?? patient.preferensiJamKontak,
      catatanPreferensi: dto.catatanPreferensi ?? patient.catatanPreferensi,
      consentMarketing: dto.consentMarketing ?? patient.consentMarketing,
      consentTanggal: dto.consentTanggal
        ? new Date(dto.consentTanggal)
        : patient.consentTanggal,
      consentVersion: dto.consentVersion ?? patient.consentVersion,
    });

    // Iklan Meta hanya berlaku untuk sumber "iklan_meta"; metaAdId undefined
    // atau sama dengan yang tersimpan = tidak diubah, null/'' = dihapus.
    if (patient.sumberInformasi !== SumberInformasi.IKLAN_META) {
      Object.assign(patient, NO_META_AD);
    } else if (
      dto.metaAdId !== undefined &&
      (dto.metaAdId || null) !== (patient.metaAdId ?? null)
    ) {
      Object.assign(
        patient,
        await this.resolveMetaAd(
          clinicId,
          patient.sumberInformasi,
          dto.metaAdId,
        ),
      );
    }

    const updated = await this.patientRepository.save(patient);
    this.logger.log(
      `[UPDATE] Data pasien berhasil diperbarui | id=${id}, clinicId=${clinicId}`,
    );
    return updated;
  }

  private async checkDuplicateNik(
    nik: string,
    clinicId: number,
    excludeId?: number,
  ): Promise<void> {
    const nikHash = hashNik(nik);
    const qb = this.patientRepository
      .createQueryBuilder('p')
      .where('p.nikHash = :nikHash AND p.clinicId = :clinicId', {
        nikHash,
        clinicId,
      });

    if (excludeId) {
      qb.andWhere('p.id != :excludeId', { excludeId });
    }

    const existing = await qb.getOne();
    if (existing) {
      this.logger.warn(
        `[CREATE] NIK duplikat ditemukan | nik=${maskNik(nik)}, clinicId=${clinicId}`,
      );
      throw new ConflictException(
        `Pasien dengan NIK ${nik} sudah terdaftar di klinik ini`,
      );
    }
  }

  async remove(id: number, clinicId: number): Promise<void> {
    this.logger.log(
      `[DELETE] Menghapus pasien | id=${id}, clinicId=${clinicId}`,
    );
    const patient = await this.findOne(id, clinicId);

    const [{ total: encounterCount }] = await this.dataSource.query(
      `SELECT COUNT(*) AS total FROM encounters WHERE patient_id = ?`,
      [id],
    );
    const [{ total: billingCount }] = await this.dataSource.query(
      `SELECT COUNT(*) AS total FROM billings WHERE patient_id = ?`,
      [id],
    );

    if (parseInt(encounterCount, 10) > 0 || parseInt(billingCount, 10) > 0) {
      this.logger.warn(
        `[DELETE] Pasien memiliki riwayat kunjungan/billing | id=${id}`,
      );
      throw new ConflictException(
        'Pasien tidak dapat dihapus karena memiliki riwayat kunjungan atau transaksi. Hapus atau pindahkan data terkait terlebih dahulu.',
      );
    }

    try {
      await this.patientRepository.remove(patient);
    } catch (err) {
      if (err instanceof QueryFailedError) {
        throw new ConflictException(
          'Pasien tidak dapat dihapus karena masih memiliki data terkait.',
        );
      }
      throw err;
    }
    this.logger.log(
      `[DELETE] Pasien berhasil dihapus | id=${id}, clinicId=${clinicId}`,
    );
  }

  async searchSatusehat(nik: string, clinicId: number) {
    this.logger.log(
      `[SEARCH] Mencari pasien di SATUSEHAT | nik=${maskNik(nik)}, clinicId=${clinicId}`,
    );
    if (!nik) {
      this.logger.warn(
        `[SEARCH] NIK kosong untuk pencarian SATUSEHAT | clinicId=${clinicId}`,
      );
      throw new BadRequestException('NIK diperlukan untuk pencarian SATUSEHAT');
    }
    return this.satusehatClient.searchPatientByNik(clinicId, nik);
  }

  /**
   * Cari pasien di SATUSEHAT (MPI) dan ringkas hasilnya untuk mengisi form
   * pasien baru. NIK hasil SATUSEHAT selalu tersamar; pasien yang sudah ada di
   * klinik (NIK/ID SATUSEHAT sama) ditandai agar tidak terdaftar ganda.
   */
  async searchSatusehatPatients(
    dto: SearchSatusehatPatientDto,
    clinicId: number,
  ) {
    const NIK_SYSTEM = 'https://fhir.kemkes.go.id/id/nik';
    let resources: any[] = [];
    let path: string | null = null;
    if (dto.nik) {
      resources = (
        (await this.satusehatClient.searchPatientByNik(clinicId, dto.nik))
          ?.entry ?? []
      ).map((e: any) => e.resource);
    } else if (dto.ihsId) {
      const { status, data } = await this.satusehatClient.getFhir(
        clinicId,
        `Patient/${encodeURIComponent(dto.ihsId)}`,
      );
      if (status < 300 && data?.resourceType === 'Patient') resources = [data];
    } else if (dto.nikIbu) {
      path = `Patient?identifier=${encodeURIComponent(`https://fhir.kemkes.go.id/id/nik-ibu|${dto.nikIbu}`)}`;
    } else if (dto.name?.trim() && dto.birthDate && dto.gender) {
      path = `Patient?${new URLSearchParams({
        name: dto.name.trim(),
        birthdate: dto.birthDate.slice(0, 10),
        gender: dto.gender,
      }).toString()}`;
    } else {
      throw new BadRequestException(
        'Isi NIK, atau nama + tanggal lahir + jenis kelamin, atau NIK ibu, atau ID SATUSEHAT',
      );
    }
    if (path) {
      const { data } = await this.satusehatClient.getFhir(clinicId, path);
      resources = (data?.entry ?? []).map((e: any) => e.resource);
    }

    const ihsIds = resources.map((r) => r?.id).filter(Boolean) as string[];
    const nikHash = dto.nik ? hashNik(dto.nik) : null;
    const ours =
      ihsIds.length || nikHash
        ? await this.patientRepository.find({
            where: [
              ...(ihsIds.length
                ? [{ clinicId, satusehatPatientId: In(ihsIds) }]
                : []),
              ...(nikHash ? [{ clinicId, nikHash }] : []),
            ],
            select: {
              id: true,
              name: true,
              noRm: true,
              satusehatPatientId: true,
              nikHash: true,
            },
          })
        : [];

    const results = resources
      .filter((r) => r?.id)
      .slice(0, 20)
      .map((r) => {
        const nik = (r.identifier ?? []).find(
          (i: any) => i.system === NIK_SYSTEM,
        )?.value as string | undefined;
        const match = ours.find(
          (p) =>
            p.satusehatPatientId === r.id ||
            (!!nikHash && p.nikHash === nikHash),
        );
        const addr = r.address?.[0];
        return {
          id: String(r.id),
          name: (r.name?.[0]?.text as string | undefined) ?? null,
          gender: (r.gender as string | undefined) ?? null,
          birthDate: (r.birthDate as string | undefined) ?? null,
          nikMasked: nik ? maskNik(nik) : null,
          address: (addr?.line?.[0] as string | undefined) ?? null,
          city: (addr?.city as string | undefined) ?? null,
          phone:
            ((r.telecom ?? []).find((t: any) => t.system === 'phone')?.value as
              | string
              | undefined) ?? null,
          deceased: r.deceasedBoolean === true || !!r.deceasedDateTime,
          inClinic: match
            ? { id: match.id, name: match.name, noRm: match.noRm }
            : null,
        };
      });
    this.logger.log(
      `[SEARCH-SS] Cari pasien SATUSEHAT | clinicId=${clinicId}, mode=${dto.nik ? 'nik' : dto.ihsId ? 'id' : dto.nikIbu ? 'nik-ibu' : 'nama'}, hasil=${results.length}`,
    );
    return { found: results.length > 0, results };
  }

  private async generateNoRm(
    manager: EntityManager,
    clinicId: number,
  ): Promise<string> {
    // Nomor RM sequential per klinik (tidak reset harian/tahunan), format 6 digit: 000001, 000002, dst.
    // Hanya mempertimbangkan no_rm bergaya baru (murni digit, <=6 karakter) agar tidak
    // tercampur dengan format lama (tanggal+urut) yang mungkin masih ada di data historis.
    const result = await manager.query<Array<{ no_rm: string }>>(
      `SELECT no_rm FROM patients
       WHERE clinic_id = ? AND no_rm REGEXP '^[0-9]{1,6}$'
       ORDER BY CAST(no_rm AS UNSIGNED) DESC
       LIMIT 1
       FOR UPDATE`,
      [clinicId],
    );

    const lastSeq = result.length ? parseInt(result[0].no_rm, 10) : 0;
    return String(lastSeq + 1).padStart(6, '0');
  }
}
