import { FamilyHistoryService } from '../family-history.service';
import { MedicationHistoryService } from '../medication-history.service';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, QueryFailedError } from 'typeorm';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PatientsService } from '../patients.service';
import { Patient } from '../entities/patient.entity';
import { Encounter } from '../../encounters/entities/encounter.entity';
import { EncounterSoapNote } from '../../encounter-soap-notes/entities/encounter-soap-note.entity';
import { PhysicalExamination } from '../../physical-examination/entities/physical-examination.entity';
import { DentalExamination } from '../../dental-examination/entities/dental-examination.entity';
import { PrescriptionItem } from '../../prescriptions/entities/prescription-item.entity';
import { Billing } from '../../billing/entities/billing.entity';
import {
  SupportingExamImage,
  SupportingExamImageType,
} from '../../supporting-exam/entities/supporting-exam-image.entity';
import { PatientRecall } from '../../recalls/entities/patient-recall.entity';
import { SatusehatClientService } from '../../satusehat/satusehat-client.service';
import { TreatmentPlansService } from '../../treatment-plans/treatment-plans.service';
import { hashNik } from '../../../common/utils/nik-crypto.util';

process.env.PATIENT_DATA_ENCRYPTION_KEY ??= 'test-key-not-for-production';

function buildQb(overrides: Partial<Record<string, any>> = {}) {
  const qb: any = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    addGroupBy: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getOne: jest.fn(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    getRawMany: jest.fn().mockResolvedValue([]),
    ...overrides,
  };
  return qb;
}

describe('PatientsService', () => {
  let service: PatientsService;
  let patientRepo: {
    find: jest.Mock;
    createQueryBuilder: jest.Mock;
    findOne: jest.Mock;
    save: jest.Mock;
    remove: jest.Mock;
  };
  let encounterRepo: { find: jest.Mock };
  let soapRepo: { find: jest.Mock };
  let physicalExamRepo: { find: jest.Mock };
  let dentalExamRepo: { find: jest.Mock };
  let prescriptionRepo: { find: jest.Mock };
  let billingRepo: { find: jest.Mock };
  let imageRepo: { find: jest.Mock };
  let recallRepo: { find: jest.Mock };
  let dataSource: { transaction: jest.Mock; query: jest.Mock };
  let satusehatClient: { searchPatientByNik: jest.Mock; getFhir: jest.Mock };
  let treatmentPlansService: { findByPatient: jest.Mock };
  let manager: { create: jest.Mock; save: jest.Mock; query: jest.Mock };

  const clinicId = 1;

  beforeEach(async () => {
    manager = {
      create: jest.fn((entity, data) => data),
      save: jest.fn((data) => Promise.resolve({ id: 1, ...data })),
      query: jest.fn().mockResolvedValue([]),
    };
    patientRepo = {
      find: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn(() => buildQb()),
      findOne: jest.fn(),
      save: jest.fn((data) => Promise.resolve(data)),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    encounterRepo = { find: jest.fn().mockResolvedValue([]) };
    soapRepo = { find: jest.fn().mockResolvedValue([]) };
    physicalExamRepo = { find: jest.fn().mockResolvedValue([]) };
    dentalExamRepo = { find: jest.fn().mockResolvedValue([]) };
    prescriptionRepo = { find: jest.fn().mockResolvedValue([]) };
    billingRepo = { find: jest.fn().mockResolvedValue([]) };
    imageRepo = { find: jest.fn().mockResolvedValue([]) };
    recallRepo = { find: jest.fn().mockResolvedValue([]) };
    dataSource = {
      transaction: jest.fn((cb: any) => cb(manager)),
      query: jest.fn().mockResolvedValue([{ total: '0' }]),
    };
    satusehatClient = { searchPatientByNik: jest.fn(), getFhir: jest.fn() };
    treatmentPlansService = { findByPatient: jest.fn().mockResolvedValue([]) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PatientsService,
        { provide: getRepositoryToken(Patient), useValue: patientRepo },
        { provide: getRepositoryToken(Encounter), useValue: encounterRepo },
        { provide: getRepositoryToken(EncounterSoapNote), useValue: soapRepo },
        {
          provide: getRepositoryToken(PhysicalExamination),
          useValue: physicalExamRepo,
        },
        {
          provide: getRepositoryToken(DentalExamination),
          useValue: dentalExamRepo,
        },
        {
          provide: getRepositoryToken(PrescriptionItem),
          useValue: prescriptionRepo,
        },
        { provide: getRepositoryToken(Billing), useValue: billingRepo },
        {
          provide: getRepositoryToken(SupportingExamImage),
          useValue: imageRepo,
        },
        { provide: getRepositoryToken(PatientRecall), useValue: recallRepo },
        { provide: DataSource, useValue: dataSource },
        { provide: SatusehatClientService, useValue: satusehatClient },
        { provide: TreatmentPlansService, useValue: treatmentPlansService },
        {
          provide: FamilyHistoryService,
          useValue: { normalize: jest.fn(async () => []) },
        },
        {
          provide: MedicationHistoryService,
          useValue: { normalize: jest.fn(async () => []) },
        },
      ],
    }).compile();

    service = module.get<PatientsService>(PatientsService);
  });

  it('should be defined', () => expect(service).toBeDefined());

  describe('findAll', () => {
    it('scopes to clinic and falls back to createdAt for an invalid sort column (positive/edge)', async () => {
      const qb = buildQb();
      patientRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll(clinicId, {
        page: 1,
        limit: 10,
        sortBy: 'p.maliciousColumn',
        sortOrder: 'ASC',
      } as any);

      expect(qb.orderBy).toHaveBeenCalledWith('p.createdAt', 'ASC');
    });

    it('uses an explicit valid sort column when given (positive)', async () => {
      const qb = buildQb();
      patientRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll(clinicId, {
        page: 1,
        limit: 10,
        sortBy: 'p.name',
        sortOrder: 'ASC',
      } as any);

      expect(qb.orderBy).toHaveBeenCalledWith('p.name', 'ASC');
    });

    it('applies a search filter across name/noRm/nik (positive)', async () => {
      const qb = buildQb();
      patientRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll(clinicId, {
        page: 1,
        limit: 10,
        search: 'Budi',
      } as any);

      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('p.name LIKE'),
        { search: '%Budi%' },
      );
    });
  });

  describe('findAll search robustness', () => {
    it('matches an exact 16-digit NIK through its hash (positive)', async () => {
      const qb = buildQb();
      patientRepo.createQueryBuilder.mockReturnValue(qb);
      await service.findAll(clinicId, {
        page: 1,
        limit: 10,
        search: '3171010101010001',
      } as any);
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('p.nikHash = :nikHash'),
        { search: '%3171010101010001%', nikHash: hashNik('3171010101010001') },
      );
    });

    it('treats % and _ as plain text and never uses an ESCAPE clause (edge)', async () => {
      const qb = buildQb();
      patientRepo.createQueryBuilder.mockReturnValue(qb);
      await service.findAll(clinicId, {
        page: 1,
        limit: 10,
        search: '50%_x',
      } as any);
      const [sql, params] = qb.andWhere.mock.calls.pop();
      expect(sql).not.toContain('ESCAPE');
      expect(params.search).toBe('%50\\%\\_x%');
    });

    it('still searches by name when the NIK hash key is missing (negative)', async () => {
      const saved = process.env.PATIENT_DATA_ENCRYPTION_KEY;
      delete process.env.PATIENT_DATA_ENCRYPTION_KEY;
      try {
        const qb = buildQb();
        patientRepo.createQueryBuilder.mockReturnValue(qb);
        await expect(
          service.findAll(clinicId, {
            page: 1,
            limit: 10,
            search: '3171010101010001',
          } as any),
        ).resolves.toBeDefined();
        expect(qb.andWhere).toHaveBeenCalledWith(
          expect.not.stringContaining('nikHash'),
          { search: '%3171010101010001%' },
        );
      } finally {
        process.env.PATIENT_DATA_ENCRYPTION_KEY = saved;
      }
    });
  });

  describe('findAll kategori', () => {
    it('filters babies only when kategori=bayi (positive)', async () => {
      const qb = buildQb();
      patientRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll(clinicId, {
        page: 1,
        limit: 20,
        kategori: 'bayi',
      } as any);

      const clauses = qb.andWhere.mock.calls.map((c: unknown[]) => c[0]);
      expect(clauses).toContainEqual(
        expect.stringMatching(/^\(\(p\.nik IS NULL/),
      );
    });

    it('excludes babies when kategori=umum and keeps gender filter (positive)', async () => {
      const qb = buildQb();
      patientRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll(clinicId, {
        page: 1,
        limit: 20,
        gender: 'male',
        kategori: 'umum',
      } as any);

      const clauses = qb.andWhere.mock.calls.map((c: unknown[]) => c[0]);
      expect(clauses).toContain('p.gender = :gender');
      expect(clauses).toContainEqual(
        expect.stringMatching(/^NOT \(\(p\.nik IS NULL/),
      );
    });

    it('adds no category clause when kategori is omitted (edge)', async () => {
      const qb = buildQb();
      patientRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll(clinicId, { page: 1, limit: 20 } as any);

      expect(qb.andWhere).not.toHaveBeenCalled();
      expect(qb.skip).toHaveBeenCalledWith(0);
      expect(qb.take).toHaveBeenCalledWith(20);
    });

    it('ignores a whitespace-only search (edge)', async () => {
      const qb = buildQb();
      patientRepo.createQueryBuilder.mockReturnValue(qb);

      await service.findAll(clinicId, {
        page: 1,
        limit: 20,
        search: '   ',
      } as any);

      expect(qb.andWhere).not.toHaveBeenCalled();
    });
  });

  describe('getStats', () => {
    it('returns numeric counts from the aggregate row (positive)', async () => {
      const qb = buildQb({
        getRawOne: jest.fn().mockResolvedValue({
          total: '250',
          male: '120',
          female: '110',
          baby: '20',
        }),
      });
      patientRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getStats(clinicId, undefined);

      expect(result).toEqual({ total: 250, male: 120, female: 110, baby: 20 });
      expect(qb.where).toHaveBeenCalledWith('p.clinicId = :clinicId', {
        clinicId,
      });
    });

    it('returns zeros for an empty clinic (SUM is NULL) (edge)', async () => {
      const qb = buildQb({
        getRawOne: jest.fn().mockResolvedValue({
          total: '0',
          male: null,
          female: null,
          baby: null,
        }),
      });
      patientRepo.createQueryBuilder.mockReturnValue(qb);

      await expect(service.getStats(clinicId, undefined)).resolves.toEqual({
        total: 0,
        male: 0,
        female: 0,
        baby: 0,
      });
    });

    it('applies the same search filter as the list (positive)', async () => {
      const qb = buildQb({
        getRawOne: jest.fn().mockResolvedValue({ total: '1' }),
      });
      patientRepo.createQueryBuilder.mockReturnValue(qb);

      await service.getStats(clinicId, ' Budi ');

      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('p.name LIKE'),
        { search: '%Budi%' },
      );
    });
  });

  describe('findOne', () => {
    it('returns the patient when found (positive)', async () => {
      patientRepo.findOne.mockResolvedValue({ id: 1, clinicId });
      const result = await service.findOne(1, clinicId);
      expect(result).toEqual({ id: 1, clinicId });
    });

    it('throws NotFoundException when missing (negative)', async () => {
      patientRepo.findOne.mockResolvedValue(null);
      await expect(service.findOne(999, clinicId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('create', () => {
    const dto = { name: 'Budi', nik: '1234567890123456' } as any;

    it('creates a patient with a sequential noRm (positive)', async () => {
      patientRepo.createQueryBuilder.mockReturnValue(
        buildQb({ getOne: jest.fn().mockResolvedValue(null) }),
      );
      manager.query.mockResolvedValue([{ no_rm: '000005' }]);

      const result = await service.create(clinicId, dto);

      expect(result.noRm).toBe('000006');
    });

    it('starts numbering at 000001 when the clinic has no patients yet (positive/edge)', async () => {
      patientRepo.createQueryBuilder.mockReturnValue(
        buildQb({ getOne: jest.fn().mockResolvedValue(null) }),
      );
      manager.query.mockResolvedValue([]);

      const result = await service.create(clinicId, dto);

      expect(result.noRm).toBe('000001');
    });

    it('throws ConflictException for a duplicate NIK within the clinic (negative)', async () => {
      patientRepo.createQueryBuilder.mockReturnValue(
        buildQb({ getOne: jest.fn().mockResolvedValue({ id: 5 }) }),
      );
      await expect(service.create(clinicId, dto)).rejects.toThrow(
        ConflictException,
      );
    });

    it('retries noRm generation on a duplicate-entry race and eventually succeeds (positive/edge)', async () => {
      patientRepo.createQueryBuilder.mockReturnValue(
        buildQb({ getOne: jest.fn().mockResolvedValue(null) }),
      );
      manager.query.mockResolvedValue([]);

      const dupError = Object.assign(
        new QueryFailedError('insert', [], new Error('dup') as any),
        {
          code: 'ER_DUP_ENTRY',
          sqlMessage: "Duplicate entry '000001' for key 'no_rm'",
        },
      );
      manager.save.mockRejectedValueOnce(dupError).mockResolvedValueOnce({
        id: 1,
        noRm: '000002',
      });

      const result = await service.create(clinicId, dto);
      expect(result.noRm).toBe('000002');
      expect(manager.save).toHaveBeenCalledTimes(2);
    });

    it('gives up after 5 attempts on persistent noRm collisions (negative/edge)', async () => {
      patientRepo.createQueryBuilder.mockReturnValue(
        buildQb({ getOne: jest.fn().mockResolvedValue(null) }),
      );
      manager.query.mockResolvedValue([]);
      const dupError = Object.assign(
        new QueryFailedError('insert', [], new Error('dup') as any),
        { code: 'ER_DUP_ENTRY', sqlMessage: "Duplicate entry for key 'no_rm'" },
      );
      manager.save.mockRejectedValue(dupError);

      await expect(service.create(clinicId, dto)).rejects.toThrow();
      expect(manager.save).toHaveBeenCalledTimes(5);
    });

    it('uses the given noRmOverride verbatim instead of generating one, for data migration (positive)', async () => {
      patientRepo.createQueryBuilder.mockReturnValue(
        buildQb({ getOne: jest.fn().mockResolvedValue(null) }),
      );

      const result = await service.create(clinicId, dto, 'LEGACY-0042');

      expect(result.noRm).toBe('LEGACY-0042');
      expect(manager.query).not.toHaveBeenCalled(); // generateNoRm's SELECT is skipped entirely
    });

    it('throws a clear ConflictException, without retrying, when the noRmOverride is already taken (negative)', async () => {
      patientRepo.createQueryBuilder.mockReturnValue(
        buildQb({ getOne: jest.fn().mockResolvedValue(null) }),
      );
      const dupError = Object.assign(
        new QueryFailedError('insert', [], new Error('dup') as any),
        {
          code: 'ER_DUP_ENTRY',
          sqlMessage: "Duplicate entry 'LEGACY-0042' for key 'no_rm'",
        },
      );
      manager.save.mockRejectedValue(dupError);

      await expect(
        service.create(clinicId, dto, 'LEGACY-0042'),
      ).rejects.toThrow(ConflictException);
      // Never silently picks a different number instead of the one the caller asked for.
      expect(manager.save).toHaveBeenCalledTimes(1);
    });
  });

  describe('Meta ad attribution', () => {
    const adId = '120255155564820721';
    const noNik = { name: 'Sari', nikIbu: '1234567890123456' } as any;

    it('stores the chosen ad and its campaign for an iklan_meta patient (positive)', async () => {
      manager.query.mockResolvedValue([]);
      dataSource.query.mockResolvedValueOnce([
        { ad_id: adId, campaign_id: '120255078628050721' },
      ]);

      const result = await service.create(clinicId, {
        ...noNik,
        sumberInformasi: 'iklan_meta',
        metaAdId: adId,
      });

      expect(result.metaAdId).toBe(adId);
      expect(result.metaCampaignId).toBe('120255078628050721');
      expect(dataSource.query.mock.calls[0][1]).toEqual([
        clinicId,
        adId,
        clinicId,
        adId,
      ]);
    });

    it('rejects an ad that does not belong to the clinic (negative)', async () => {
      dataSource.query.mockResolvedValueOnce([]);
      await expect(
        service.create(clinicId, {
          ...noNik,
          sumberInformasi: 'iklan_meta',
          metaAdId: '999999999',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('ignores the ad when the source is not iklan_meta (edge)', async () => {
      manager.query.mockResolvedValue([]);
      const result = await service.create(clinicId, {
        ...noNik,
        sumberInformasi: 'instagram',
        metaAdId: adId,
      });
      expect(result.metaAdId).toBeNull();
      expect(result.metaCampaignId).toBeNull();
      expect(dataSource.query).not.toHaveBeenCalled();
    });

    it('keeps the ad when an update omits or resends the same metaAdId (edge)', async () => {
      const stored = {
        id: 1,
        clinicId,
        sumberInformasi: 'iklan_meta',
        metaAdId: adId,
        metaCampaignId: 'C1',
      };
      patientRepo.findOne.mockResolvedValue({ ...stored });
      const result = await service.update(1, clinicId, { name: 'B' });
      expect(result.metaAdId).toBe(adId);
      expect(result.metaCampaignId).toBe('C1');

      // Iklan lama yang sudah tidak ada di katalog tidak memblokir edit lain.
      patientRepo.findOne.mockResolvedValue({ ...stored });
      const resent = await service.update(1, clinicId, {
        name: 'C',
        metaAdId: adId,
      });
      expect(resent.metaAdId).toBe(adId);
      expect(dataSource.query).not.toHaveBeenCalled();
    });

    it('validates and stores a newly chosen ad on update (positive)', async () => {
      patientRepo.findOne.mockResolvedValue({
        id: 1,
        clinicId,
        sumberInformasi: 'iklan_meta',
        metaAdId: null,
        metaCampaignId: null,
      });
      dataSource.query.mockResolvedValueOnce([
        { ad_id: adId, campaign_id: 'C9' },
      ]);
      const result = await service.update(1, clinicId, { metaAdId: adId });
      expect(result.metaAdId).toBe(adId);
      expect(result.metaCampaignId).toBe('C9');
    });

    it('clears the ad when metaAdId is null or the source changes (positive)', async () => {
      patientRepo.findOne.mockResolvedValue({
        id: 1,
        clinicId,
        sumberInformasi: 'iklan_meta',
        metaAdId: adId,
        metaCampaignId: 'C1',
      });
      const cleared = await service.update(1, clinicId, { metaAdId: null });
      expect(cleared.metaAdId).toBeNull();
      expect(cleared.metaCampaignId).toBeNull();

      patientRepo.findOne.mockResolvedValue({
        id: 1,
        clinicId,
        sumberInformasi: 'iklan_meta',
        metaAdId: adId,
        metaCampaignId: 'C1',
      });
      const moved = await service.update(1, clinicId, {
        sumberInformasi: 'teman_keluarga',
      } as any);
      expect(moved.metaAdId).toBeNull();
      expect(moved.metaCampaignId).toBeNull();
    });
  });

  describe('update', () => {
    it('merges fields and re-checks NIK uniqueness only when NIK changes (positive)', async () => {
      patientRepo.findOne.mockResolvedValue({
        id: 1,
        clinicId,
        nik: 'OLD',
        name: 'A',
      });
      const qb = buildQb({ getOne: jest.fn().mockResolvedValue(null) });
      patientRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.update(1, clinicId, { name: 'B' });

      expect(result.name).toBe('B');
      expect(patientRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('throws ConflictException when the new NIK is already used by another patient (negative)', async () => {
      patientRepo.findOne.mockResolvedValue({ id: 1, clinicId, nik: 'OLD' });
      patientRepo.createQueryBuilder.mockReturnValue(
        buildQb({ getOne: jest.fn().mockResolvedValue({ id: 2 }) }),
      );
      await expect(
        service.update(1, clinicId, { nik: 'NEW' } as any),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('remove', () => {
    it('removes a patient with no history (positive)', async () => {
      patientRepo.findOne.mockResolvedValue({ id: 1, clinicId });
      dataSource.query.mockResolvedValue([{ total: '0' }]);
      await expect(service.remove(1, clinicId)).resolves.toBeUndefined();
      expect(patientRepo.remove).toHaveBeenCalled();
    });

    it('throws ConflictException when the patient has encounters (negative)', async () => {
      patientRepo.findOne.mockResolvedValue({ id: 1, clinicId });
      dataSource.query
        .mockResolvedValueOnce([{ total: '3' }])
        .mockResolvedValueOnce([{ total: '0' }]);
      await expect(service.remove(1, clinicId)).rejects.toThrow(
        ConflictException,
      );
      expect(patientRepo.remove).not.toHaveBeenCalled();
    });

    it('throws ConflictException when the patient has billings (negative)', async () => {
      patientRepo.findOne.mockResolvedValue({ id: 1, clinicId });
      dataSource.query
        .mockResolvedValueOnce([{ total: '0' }])
        .mockResolvedValueOnce([{ total: '1' }]);
      await expect(service.remove(1, clinicId)).rejects.toThrow(
        ConflictException,
      );
    });

    it('translates a QueryFailedError from remove() into ConflictException (negative/edge)', async () => {
      patientRepo.findOne.mockResolvedValue({ id: 1, clinicId });
      dataSource.query.mockResolvedValue([{ total: '0' }]);
      patientRepo.remove.mockRejectedValue(
        new QueryFailedError('delete', [], new Error('fk') as any),
      );
      await expect(service.remove(1, clinicId)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('searchSatusehat', () => {
    it('delegates to the SATUSEHAT client with a NIK (positive)', async () => {
      satusehatClient.searchPatientByNik.mockResolvedValue({ found: true });
      const result = await service.searchSatusehat(
        '1234567890123456',
        clinicId,
      );
      expect(result).toEqual({ found: true });
    });

    it('throws BadRequestException when NIK is empty (negative)', async () => {
      await expect(service.searchSatusehat('', clinicId)).rejects.toThrow(
        BadRequestException,
      );
      expect(satusehatClient.searchPatientByNik).not.toHaveBeenCalled();
    });
  });

  describe('searchSatusehatPatients', () => {
    const ARDI = {
      resourceType: 'Patient',
      id: 'P02478375538',
      name: [{ text: 'Ardianto Putra' }],
      gender: 'male',
      birthDate: '1992-01-09',
      identifier: [
        {
          system: 'https://fhir.kemkes.go.id/id/nik',
          value: '9271060312000001',
        },
      ],
    };

    it('by NIK: masks the NIK and flags a patient already in the clinic (positive)', async () => {
      satusehatClient.searchPatientByNik.mockResolvedValue({
        entry: [{ resource: ARDI }],
      });
      patientRepo.find.mockResolvedValue([
        {
          id: 7,
          name: 'Ardianto',
          noRm: '000007',
          satusehatPatientId: 'P02478375538',
        },
      ]);
      const r = await service.searchSatusehatPatients(
        { nik: '9271060312000001' },
        clinicId,
      );
      expect(r.results[0]).toMatchObject({
        id: 'P02478375538',
        name: 'Ardianto Putra',
        nikMasked: '***0001',
        inClinic: { id: 7, noRm: '000007' },
      });
      expect(JSON.stringify(r)).not.toContain('9271060312000001');
    });

    it('by name + birth date + gender uses the MPI query (positive)', async () => {
      satusehatClient.getFhir.mockResolvedValue({
        status: 200,
        data: { entry: [{ resource: ARDI }] },
      });
      patientRepo.find.mockResolvedValue([]);
      const r = await service.searchSatusehatPatients(
        { name: 'Ardianto', birthDate: '1992-01-09', gender: 'male' } as any,
        clinicId,
      );
      expect(satusehatClient.getFhir.mock.calls[0][1]).toBe(
        'Patient?name=Ardianto&birthdate=1992-01-09&gender=male',
      );
      expect(r.results[0].inClinic).toBeNull();
    });

    it('requires a complete search key (negative)', async () => {
      await expect(
        service.searchSatusehatPatients({ name: 'Ardi' } as any, clinicId),
      ).rejects.toThrow(BadRequestException);
      expect(satusehatClient.getFhir).not.toHaveBeenCalled();
    });
  });

  describe('getTimeline', () => {
    it('merges encounters, billings, photos, recalls and treatment plans sorted by date desc (positive)', async () => {
      patientRepo.findOne.mockResolvedValue({ id: 1, clinicId });
      encounterRepo.find.mockResolvedValue([
        {
          id: 1,
          arrivedTime: new Date('2026-01-01T00:00:00Z'),
          finishedTime: new Date('2026-01-01T01:00:00Z'),
          chiefComplaint: 'Sakit gigi',
          status: 'finished',
          practitioner: { name: 'A' },
        },
      ]);
      billingRepo.find.mockResolvedValue([
        {
          id: 1,
          encounterId: 1,
          invoiceNumber: 'INV-1',
          grandTotal: 100000,
          status: 'paid',
          createdAt: new Date('2026-01-02T00:00:00Z'),
          items: [{ name: 'Tambal' }],
        },
      ]);
      imageRepo.find.mockResolvedValue([
        {
          id: 1,
          encounterId: 1,
          category: null,
          imageType: SupportingExamImageType.XRAY,
          createdAt: new Date('2026-01-03T00:00:00Z'),
          fileUrl: 'url',
        },
      ]);
      recallRepo.find.mockResolvedValue([
        {
          id: 1,
          dueDate: '2026-02-01',
          status: 'pending',
          tarif: { name: 'Kontrol' },
        },
      ]);
      treatmentPlansService.findByPatient.mockResolvedValue([
        {
          id: 1,
          label: 'Ortho',
          treatmentType: 'ortho',
          status: 'active',
          currentStage: 1,
          totalStages: 3,
          createdAt: new Date('2026-01-04T00:00:00Z'),
        },
      ]);

      const result = await service.getTimeline(1, clinicId);

      expect(result).toHaveLength(5);
      // sorted descending by date -> recall (2026-02-01) should be first
      expect(result[0].type).toBe('recall');
    });

    it('returns an empty timeline for a patient with no activity (negative/edge)', async () => {
      patientRepo.findOne.mockResolvedValue({ id: 1, clinicId });
      const result = await service.getTimeline(1, clinicId);
      expect(result).toEqual([]);
    });

    it('skips soap-note and photo lookups when the patient has no encounters (edge)', async () => {
      patientRepo.findOne.mockResolvedValue({ id: 1, clinicId });
      encounterRepo.find.mockResolvedValue([]);
      await service.getTimeline(1, clinicId);
      expect(soapRepo.find).not.toHaveBeenCalled();
      expect(imageRepo.find).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when the patient does not exist (negative)', async () => {
      patientRepo.findOne.mockResolvedValue(null);
      await expect(service.getTimeline(999, clinicId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('getReferralSummary', () => {
    it('parses count strings into numbers for both breakdowns (positive)', async () => {
      const bySourceQb = buildQb({
        getRawMany: jest
          .fn()
          .mockResolvedValue([{ sumberInformasi: 'instagram', count: '5' }]),
      });
      const byReferrerQb = buildQb({
        getRawMany: jest
          .fn()
          .mockResolvedValue([
            { referrerPatientId: 3, referrerName: 'Budi', referralCount: '2' },
          ]),
      });
      patientRepo.createQueryBuilder
        .mockReturnValueOnce(bySourceQb)
        .mockReturnValueOnce(byReferrerQb);

      const result = await service.getReferralSummary(clinicId);

      expect(result.bySource[0].count).toBe(5);
      expect(result.byReferrer[0].referralCount).toBe(2);
    });
  });

  describe('getBirthdays', () => {
    const run = async (
      range: 'today' | 'week' | 'month',
      now: string,
      rows: any[] = [],
      month?: number,
    ) => {
      const query = jest.fn().mockResolvedValue(rows);
      (patientRepo as any).query = query;
      const data = await service.getBirthdays(1, range, month, new Date(now));
      return {
        data,
        sql: query.mock.calls[0][0] as string,
        params: query.mock.calls[0][1],
      };
    };

    it('bulan tertentu memakai MONTH(birth_date)', async () => {
      const { sql, params } = await run('month', '2026-10-15T03:00:00Z', [], 3);
      expect(sql).toContain('MONTH(p.birth_date) = ?');
      expect(params).toEqual([1, 3]);
    });

    it('hari ini memakai tanggal WIB', async () => {
      // 23:30 UTC tgl 14 = 06:30 WIB tgl 15
      const { params } = await run('today', '2026-10-14T23:30:00Z');
      expect(params).toEqual([1, '10-15']);
    });

    it('7 hari ke depan melewati pergantian tahun & usia bertambah', async () => {
      const { params, data } = await run('week', '2026-12-29T03:00:00Z', [
        { id: 1, name: 'A', birthDate: '1990-01-02', consentMarketing: 1 },
        { id: 2, name: 'B', birthDate: '1990-12-29', consentMarketing: 0 },
      ]);
      expect(params).toEqual([
        1,
        '12-29',
        '12-30',
        '12-31',
        '01-01',
        '01-02',
        '01-03',
        '01-04',
      ]);
      expect(data[0].turning).toBe(37); // ulang tahun Jan 2027
      expect(data[1]).toMatchObject({
        turning: 36,
        isToday: true,
        consentMarketing: false,
      });
    });

    it('lahir 29 Feb ikut dirayakan 28 Feb pada tahun biasa', async () => {
      const { params } = await run('today', '2026-02-28T03:00:00Z');
      expect(params).toEqual([1, '02-28', '02-29']);
    });
  });
});
