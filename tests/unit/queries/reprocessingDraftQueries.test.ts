import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockDb, mockCreateEditHistoryEntry } = vi.hoisted(() => ({
  mockDb: {
    batches: { findMany: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    documents: { findUnique: vi.fn() },
    tags: { findFirst: vi.fn() },
    document_to_batches: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
  },
  mockCreateEditHistoryEntry: vi.fn(),
}))

vi.mock('@lib/db', () => ({ db: mockDb }))
vi.mock('@lib/editHistory', () => ({ createEditHistoryEntry: mockCreateEditHistoryEntry }))

import {
  addDocumentToReprocessingDraft,
  addDocumentsToReprocessingDraft,
  createBatchDraft,
  createReprocessingDraft,
  createReprocessingDraftForDocuments,
  getOpenDraftForDocument,
  removeOpenDraftMemberships,
  getOpenDraftDocumentIds,
  getReprocessingDraft,
  getReprocessingDrafts,
  removeDocumentsFromReprocessingDrafts,
  removeDocumentFromReprocessingDraft,
  updateReprocessingDraft,
} from '@lib/queries/reprocessingDraftQueries'
import { getReprocessingPipelineConfig } from '@lib/reprocessingDrafts'

describe('reprocessing draft queries', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.document_to_batches.findFirst.mockResolvedValue(null)
    mockDb.document_to_batches.findMany.mockResolvedValue([])
    mockDb.tags.findFirst.mockResolvedValue(null)
    mockDb.$transaction.mockImplementation((callback: (tx: typeof mockDb) => unknown) => callback(mockDb))
  })

  it('keeps publication drafts out of the editable reprocessing cart', async () => {
    const publicationDraft = {
      id: 'publication-batch',
      name: 'Publish selected',
      processing_details: JSON.stringify({
        pipeline: {
          workflow: 'ready_for_library_publish',
          requestedStages: ['fedora_ingester'],
        },
      }),
      created_at: new Date(),
      updated_at: new Date(),
      document_to_batches: [],
    }
    mockDb.batches.findMany.mockResolvedValue([publicationDraft])
    mockDb.batches.findFirst.mockResolvedValue(publicationDraft)
    mockDb.document_to_batches.findFirst.mockResolvedValue({ batches: publicationDraft })
    await expect(getReprocessingDrafts()).resolves.toEqual([])
    await expect(getReprocessingDraft('publication-batch')).resolves.toBeNull()
    await expect(getOpenDraftForDocument('source-1')).resolves.toBeNull()
  })

  it('does not let ordinary draft operations steal a publication source', async () => {
    mockDb.document_to_batches.findMany.mockResolvedValue([
      {
        id: 'link-one',
        batch_id: 'publication-batch',
        document_id: 'source-1',
        batches: { processing_details: JSON.stringify({ pipeline: { workflow: 'ready_for_library_publish' } }) },
      },
    ])
    await expect(removeOpenDraftMemberships(mockDb as never, ['source-1'])).rejects.toThrow('active publication')
    expect(mockDb.document_to_batches.delete).not.toHaveBeenCalled()
  })

  it('lists only draft batches and maps stored draft metadata', async () => {
    const pipelineConfig = getReprocessingPipelineConfig('ocr_processor', [
      'ocr_processor',
      'content_dedup',
      'metadata_extractor',
    ])
    mockDb.batches.findMany.mockResolvedValue([
      {
        id: 'draft-1',
        name: 'Review retry one',
        lifecycle_status: 'draft',
        processing_details: JSON.stringify({
          reason: 'Low OCR confidence',
          collection: { name: 'Collection A', notes: 'Review set' },
          pipeline: {
            executionMode: 'reprocess',
            requestedStages: ['ocr_processor', 'content_dedup', 'metadata_extractor'],
            config: pipelineConfig,
          },
        }),
        created_at: new Date('2026-09-03T10:00:00.000Z'),
        updated_at: new Date('2026-09-03T10:05:00.000Z'),
        document_to_batches: [{ document_id: 'doc-1' }, { document_id: 'doc-2' }],
      },
    ])

    await expect(getReprocessingDrafts()).resolves.toEqual([
      {
        id: 'draft-1',
        name: 'Review retry one',
        collectionName: 'Collection A',
        collectionNotes: 'Review set',
        collectionProposal: null,
        restartStage: 'ocr_processor',
        requestedStages: ['ocr_processor', 'content_dedup', 'metadata_extractor'],
        pipelineConfig,
        executionMode: 'reprocess',
        reason: 'Low OCR confidence',
        sourceFolderIds: [],
        sourceFileIds: [],
        sourceDocumentIds: [],
        documentCount: 2,
        createdAt: '2026-09-03T10:00:00.000Z',
        updatedAt: '2026-09-03T10:05:00.000Z',
      },
    ])
    expect(mockDb.batches.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { lifecycle_status: 'draft' } }),
    )
  })

  it('reads the canonical batch draft processing details shape', async () => {
    const pipelineConfig = getReprocessingPipelineConfig('ocr_processor', [
      'ocr_processor',
      'content_dedup',
      'metadata_extractor',
    ])
    pipelineConfig.sourceFolderIds = ['folder-1']
    pipelineConfig.sourceFileIds = ['drive-file-1']
    pipelineConfig.sourceDocumentIds = ['doc-1', 'doc-2']
    mockDb.batches.findMany.mockResolvedValue([
      {
        id: 'draft-2',
        name: 'Canonical draft',
        lifecycle_status: 'draft',
        processing_details: JSON.stringify({
          reason: 'Reprocess selected source documents',
          collection: { name: 'Collection B', notes: 'Canonical notes' },
          pipeline: {
            executionMode: 'reprocess',
            requestedStages: ['ocr_processor', 'content_dedup', 'metadata_extractor'],
            config: pipelineConfig,
          },
        }),
        created_at: new Date('2026-09-04T10:00:00.000Z'),
        updated_at: new Date('2026-09-04T10:05:00.000Z'),
        document_to_batches: [{ document_id: 'doc-1' }, { document_id: 'doc-2' }],
      },
    ])

    await expect(getReprocessingDrafts()).resolves.toEqual([
      expect.objectContaining({
        id: 'draft-2',
        collectionName: 'Collection B',
        collectionNotes: 'Canonical notes',
        restartStage: 'ocr_processor',
        requestedStages: ['ocr_processor', 'content_dedup', 'metadata_extractor'],
        pipelineConfig,
        reason: 'Reprocess selected source documents',
        sourceFolderIds: ['folder-1'],
        sourceFileIds: ['drive-file-1'],
        sourceDocumentIds: ['doc-1', 'doc-2'],
        documentCount: 2,
      }),
    ])
  })

  it('includes the source batch identifiers for draft documents', async () => {
    mockDb.batches.findFirst.mockResolvedValue({
      id: 'draft-1',
      name: 'Retry batch',
      processing_details: JSON.stringify({
        reason: 'Retry',
        pipeline: {
          executionMode: 'reprocess',
          requestedStages: ['ocr_processor'],
          config: getReprocessingPipelineConfig('ocr_processor', ['ocr_processor']),
        },
      }),
      created_at: new Date('2026-09-03T10:00:00.000Z'),
      updated_at: new Date('2026-09-03T10:00:00.000Z'),
      document_to_batches: [
        {
          id: 'membership-1',
          added_at: new Date('2026-09-03T10:01:00.000Z'),
          documents: {
            id: 'doc-1',
            name: 'Interview.pdf',
            id_legacy: 'legacy-doc-1',
            document_to_batches: [
              {
                batches: {
                  id: 'source-batch-1',
                  id_legacy: 'legacy-batch-1',
                  name: 'Original ingest',
                },
              },
            ],
          },
        },
      ],
    })

    await expect(getReprocessingDraft('draft-1')).resolves.toMatchObject({
      documents: [
        {
          id: 'doc-1',
          name: 'Interview.pdf',
          idLegacy: 'legacy-doc-1',
          sourceBatchId: 'source-batch-1',
          sourceBatchLegacyId: 'legacy-batch-1',
          sourceBatchName: 'Original ingest',
        },
      ],
    })
  })

  it('returns the open draft owning a document', async () => {
    mockDb.document_to_batches.findFirst.mockResolvedValue({
      batches: {
        id: 'draft-1',
        name: 'Retry batch',
        lifecycle_status: 'draft',
        processing_details: JSON.stringify({
          reason: 'Retry',
          pipeline: {
            executionMode: 'reprocess',
            requestedStages: ['page_rotator'],
            config: getReprocessingPipelineConfig('page_rotator', ['page_rotator']),
          },
        }),
        created_at: new Date('2026-09-03T10:00:00.000Z'),
        updated_at: new Date('2026-09-03T10:00:00.000Z'),
        document_to_batches: [{ document_id: 'doc-1' }],
      },
    })

    await expect(getOpenDraftForDocument('doc-1')).resolves.toMatchObject({ id: 'draft-1', documentCount: 1 })
    expect(mockDb.document_to_batches.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { document_id: 'doc-1', batches: { lifecycle_status: 'draft' } } }),
    )
  })

  it('creates a draft and its document membership in one transaction', async () => {
    mockDb.documents.findUnique.mockResolvedValue({ id: 'doc-1' })
    mockDb.batches.findFirst.mockResolvedValue(null)
    mockDb.batches.create.mockResolvedValue({ id: 'draft-1' })
    mockDb.document_to_batches.create.mockResolvedValue({ id: 'membership-1' })

    const result = await createReprocessingDraft({
      documentId: 'doc-1',
      name: 'Retry batch',
      restartStage: 'ocr_processor',
      requestedStages: ['ocr_processor', 'content_dedup', 'metadata_extractor'],
      reason: 'Low OCR confidence',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.batchId).toMatch(/^[0-9a-f-]{36}$/)
    const createCall = mockDb.batches.create.mock.calls[0] as unknown as [
      { data: { id: string; lifecycle_status: string; name: string; processing_details: string } },
    ]
    expect(createCall[0].data.lifecycle_status).toBe('draft')
    expect(createCall[0].data.name).toBe('Retry batch')
    expect(createCall[0].data.processing_details).toContain('ocr_processor')

    const membershipCall = mockDb.document_to_batches.create.mock.calls[0] as unknown as [
      { data: { document_id: string; batch_id: string } },
    ]
    expect(membershipCall[0].data.document_id).toBe('doc-1')
    expect(membershipCall[0].data.batch_id).toBe(result.batchId)
  })

  it('creates one draft with all selected document memberships in one transaction', async () => {
    mockDb.documents.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve({ id: where.id }),
    )
    mockDb.batches.findFirst.mockResolvedValue(null)
    mockDb.batches.create.mockResolvedValue({ id: 'draft-1' })
    mockDb.document_to_batches.create.mockImplementation(({ data }: { data: { id: string } }) =>
      Promise.resolve({ id: data.id }),
    )

    const result = await createReprocessingDraftForDocuments({
      documentIds: ['doc-1', 'doc-2'],
      name: 'Retry selected documents',
      restartStage: 'ocr_processor',
      requestedStages: ['ocr_processor'],
      reason: 'Low OCR confidence',
    })

    expect(result.ok).toBe(true)
    expect(mockDb.documents.findUnique).toHaveBeenCalledTimes(2)
    expect(mockDb.document_to_batches.create).toHaveBeenCalledTimes(2)
    const membershipCalls = mockDb.document_to_batches.create.mock.calls as unknown as Array<
      [{ data: { document_id: string } }]
    >
    expect(membershipCalls.map(([call]) => call.data.document_id)).toEqual(['doc-1', 'doc-2'])
  })

  it('creates a mixed-source batch draft with canonical pipeline source configuration', async () => {
    mockDb.documents.findUnique.mockResolvedValue({ id: 'doc-1' })
    mockDb.batches.findFirst.mockResolvedValue(null)
    mockDb.batches.create.mockResolvedValue({ id: 'draft-mixed' })
    mockDb.document_to_batches.create.mockResolvedValue({ id: 'membership-1' })

    const result = await createBatchDraft({
      sourceFolderIds: ['folder-1'],
      documentIds: ['doc-1'],
      name: 'Mixed source draft',
      restartStage: 'data_ingester',
      requestedStages: ['ocr_processor', 'metadata_extractor'],
      reason: 'Initial preservation batch',
    })

    expect(result.ok).toBe(true)
    const createCall = mockDb.batches.create.mock.calls[0] as unknown as [{ data: { processing_details: string } }]
    expect(JSON.parse(createCall[0].data.processing_details)).toMatchObject({
      reason: 'Initial preservation batch',
      pipeline: {
        executionMode: 'normal',
        requestedStages: ['ocr_processor', 'metadata_extractor'],
        config: {
          sourceFolderIds: ['folder-1'],
          sourceDocumentIds: ['doc-1'],
        },
      },
    })
  })

  it('creates a file-only draft as normal processing while preserving selected stages', async () => {
    mockDb.batches.findFirst.mockResolvedValue(null)
    mockDb.batches.create.mockResolvedValue({ id: 'draft-file' })

    const result = await createBatchDraft({
      sourceFileIds: ['drive-file-1'],
      name: 'File draft',
      restartStage: 'ocr_processor',
      requestedStages: ['ocr_processor', 'content_dedup', 'metadata_extractor'],
      executionMode: 'reprocess',
      reason: 'Process selected file',
    })

    expect(result.ok).toBe(true)
    const createCall = mockDb.batches.create.mock.calls[0] as unknown as [{ data: { processing_details: string } }]
    expect(JSON.parse(createCall[0].data.processing_details)).toMatchObject({
      pipeline: {
        executionMode: 'normal',
        requestedStages: ['ocr_processor', 'content_dedup', 'metadata_extractor'],
        config: { sourceFolderIds: [], sourceFileIds: ['drive-file-1'], sourceDocumentIds: [] },
      },
    })
  })

  it('stores a proposed collection on the draft and rejects a name already used by a collection', async () => {
    mockDb.batches.findFirst.mockResolvedValue(null)
    mockDb.batches.create.mockResolvedValue({ id: 'draft-proposed' })
    const proposal = {
      name: 'Language Archive',
      notes: 'Draft notes',
      tagNotes: 'Tag notes',
      qualifierNames: ['Education'],
      fedoraNodeId: '50',
    }
    const input = {
      sourceFolderIds: ['folder-1'],
      name: 'Proposed collection draft',
      collectionName: proposal.name,
      collectionProposal: proposal,
      restartStage: 'data_ingester' as const,
      requestedStages: ['metadata_extractor' as const],
      reason: 'Initial preservation batch',
    }

    await expect(createBatchDraft(input)).resolves.toMatchObject({ ok: true })
    const createCall = mockDb.batches.create.mock.calls[0] as unknown as [{ data: { processing_details: string } }]
    expect(JSON.parse(createCall[0].data.processing_details)).toMatchObject({
      collection: { name: 'Language Archive', proposal },
    })
    mockDb.batches.create.mockClear()
    mockDb.tags.findFirst.mockResolvedValue({ collections: { id: 'existing-1' } })

    await expect(createBatchDraft(input)).resolves.toEqual({
      ok: false,
      error: 'Collection "Language Archive" already exists. Choose a unique name.',
    })
    expect(mockDb.batches.create).not.toHaveBeenCalled()
  })

  it('records the previous and new values when a draft is updated', async () => {
    mockDb.batches.findFirst.mockResolvedValueOnce({
      id: 'draft-1',
      name: 'Old name',
      processing_details: JSON.stringify({
        reason: 'Old reason',
        collection: { name: 'Old collection', notes: 'Old notes' },
        pipeline: {
          executionMode: 'reprocess',
          requestedStages: ['ocr_processor', 'content_dedup'],
          config: getReprocessingPipelineConfig('ocr_processor', ['ocr_processor', 'content_dedup']),
        },
      }),
      created_at: new Date('2026-09-03T10:00:00.000Z'),
      updated_at: new Date('2026-09-03T10:00:00.000Z'),
      document_to_batches: [{ document_id: 'doc-1' }],
    })
    mockDb.batches.findFirst.mockResolvedValueOnce(null)

    const result = await updateReprocessingDraft({
      batchId: 'draft-1',
      name: 'New name',
      collectionName: 'New collection',
      collectionNotes: 'New notes',
      restartStage: 'page_rotator',
      requestedStages: ['page_rotator', 'ocr_processor'],
      reason: 'New reason',
      updatedBy: 'editor@example.com',
    })

    expect(result).toEqual({ ok: true, batchId: 'draft-1' })
    expect(mockCreateEditHistoryEntry).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        entityTable: 'batches',
        entityId: 'draft-1',
        previousValue: expect.objectContaining({ name: 'Old name', reason: 'Old reason' }) as unknown as Record<
          string,
          unknown
        >,
        newValue: expect.objectContaining({ name: 'New name', reason: 'New reason' }) as unknown as Record<
          string,
          unknown
        >,
      }),
    )
    expect(mockCreateEditHistoryEntry).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        newValue: expect.objectContaining({
          requestedStages: ['page_rotator', 'ocr_processor'],
        }) as unknown as Record<string, unknown>,
      }),
    )
  })

  it('records a newly added draft membership in edit history', async () => {
    mockDb.batches.findFirst.mockResolvedValue({ id: 'draft-1', processing_details: '{}', document_to_batches: [] })
    mockDb.documents.findUnique.mockResolvedValue({ id: 'doc-1' })
    mockDb.document_to_batches.findFirst.mockResolvedValue(null)
    mockDb.document_to_batches.create.mockResolvedValue({
      id: 'membership-1',
      batch_id: 'draft-1',
      document_id: 'doc-1',
    })

    const result = await addDocumentToReprocessingDraft({ batchId: 'draft-1', documentId: 'doc-1' })

    expect(result).toEqual({ ok: true, batchId: 'draft-1' })
    expect(mockCreateEditHistoryEntry).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        entityTable: 'document_to_batches',
        entityId: 'membership-1',
        previousValue: null,
        newValue: expect.objectContaining({ batch_id: 'draft-1', document_id: 'doc-1' }) as unknown as Record<
          string,
          unknown
        >,
      }),
    )
  })

  it('moves selected documents from another open draft into the target draft', async () => {
    mockDb.batches.findFirst.mockResolvedValue({ id: 'draft-1', processing_details: '{}', document_to_batches: [] })
    mockDb.documents.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve({ id: where.id }),
    )
    mockDb.document_to_batches.findMany.mockResolvedValue([
      { id: 'old-membership', batch_id: 'other-draft', document_id: 'doc-2' },
    ])
    mockDb.document_to_batches.findFirst.mockResolvedValue(null)
    mockDb.document_to_batches.create.mockResolvedValue({ id: 'new-membership', batch_id: 'draft-1' })

    await expect(
      addDocumentsToReprocessingDraft({ batchId: 'draft-1', documentIds: ['doc-1', 'doc-2'] }),
    ).resolves.toEqual({ ok: true, batchId: 'draft-1' })
    expect(mockDb.document_to_batches.delete).toHaveBeenCalledWith({ where: { id: 'old-membership' } })
    expect(mockDb.document_to_batches.create).toHaveBeenCalledTimes(2)
  })

  it('removes only open-draft memberships for selected documents', async () => {
    mockDb.document_to_batches.findMany.mockResolvedValue([
      { id: 'draft-membership', batch_id: 'draft-1', document_id: 'doc-1' },
    ])

    await expect(removeDocumentsFromReprocessingDrafts(['doc-1', 'doc-2'])).resolves.toEqual({
      ok: true,
      removedDocumentIds: ['doc-1'],
    })
    expect(mockDb.document_to_batches.delete).toHaveBeenCalledWith({ where: { id: 'draft-membership' } })
    const membershipQuery = mockDb.document_to_batches.findMany.mock.calls[0]?.[0] as unknown
    expect(membershipQuery).toMatchObject({ where: { batches: { lifecycle_status: 'draft' } } })
  })

  it('returns selected document IDs that belong to an open draft', async () => {
    mockDb.document_to_batches.findMany.mockResolvedValue([{ document_id: 'doc-1' }, { document_id: 'doc-1' }])

    await expect(getOpenDraftDocumentIds(['doc-1', 'doc-2'])).resolves.toEqual(['doc-1'])
  })

  it('records a removed draft membership in edit history', async () => {
    mockDb.batches.findFirst.mockResolvedValue({ id: 'draft-1', processing_details: '{}', document_to_batches: [] })
    mockDb.document_to_batches.findFirst.mockResolvedValue({
      id: 'membership-1',
      batch_id: 'draft-1',
      document_id: 'doc-1',
    })

    const result = await removeDocumentFromReprocessingDraft('draft-1', 'doc-1')

    expect(result).toEqual({ ok: true, batchId: 'draft-1' })
    expect(mockCreateEditHistoryEntry).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        entityTable: 'document_to_batches',
        entityId: 'membership-1',
        previousValue: expect.objectContaining({ batch_id: 'draft-1', document_id: 'doc-1' }) as unknown as Record<
          string,
          unknown
        >,
        newValue: null,
      }),
    )
  })
})
