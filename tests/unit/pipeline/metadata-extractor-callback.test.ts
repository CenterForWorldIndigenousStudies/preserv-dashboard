import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const {
  mockGetProcessBatchStatus,
  mockRecordMetadataExtractorCompletion,
  mockMarkProcessStageCallbackReceived,
  mockFinalizePipelineReadinessIfDue,
  mockApplyMetadataCallbackCompletion,
  MockCallbackIdentityConflict,
  mockLogEvent,
} = vi.hoisted(() => ({
  mockGetProcessBatchStatus: vi.fn(),
  mockRecordMetadataExtractorCompletion: vi.fn(),
  mockMarkProcessStageCallbackReceived: vi.fn(),
  mockFinalizePipelineReadinessIfDue: vi.fn(),
  mockApplyMetadataCallbackCompletion: vi.fn(),
  MockCallbackIdentityConflict: class extends Error {},
  mockLogEvent: vi.fn(),
}))

vi.mock('@lib/processBatches', () => ({
  getProcessBatchStatus: mockGetProcessBatchStatus,
  recordMetadataExtractorCompletion: mockRecordMetadataExtractorCompletion,
  markProcessStageCallbackReceived: mockMarkProcessStageCallbackReceived,
}))

vi.mock('@lib/pipelineTriggers', () => ({
  getPipelineContinuationContext: () => undefined,
  finalizePipelineReadinessIfDue: mockFinalizePipelineReadinessIfDue,
}))

vi.mock('@lib/metadataCallbackCompletion', () => ({
  applyMetadataCallbackCompletion: mockApplyMetadataCallbackCompletion,
  CallbackIdentityConflict: MockCallbackIdentityConflict,
}))

vi.mock('@lib/observability', () => ({
  logEvent: mockLogEvent,
}))

import { POST } from '@api/pipeline/metadata-extractor/callback/route'
import { METADATA_EXTRACTOR_CALLBACK_PATH } from '@constants/paths'

describe('metadata-extractor callback route', () => {
  beforeEach(() => {
    process.env.PIPELINE_CALLBACK_TOKEN = 'metadata-extractor-token'
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('records callback receipt and finalizes readiness after extraction', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-02T21:00:00.000Z'))
    mockRecordMetadataExtractorCompletion.mockResolvedValue(undefined)
    mockMarkProcessStageCallbackReceived.mockResolvedValue(undefined)
    mockGetProcessBatchStatus.mockResolvedValue({
      batchId: 'batch-1',
      batchName: 'Batch 1',
      startedBy: 'archivist@example.org',
    })

    const request = new NextRequest(`http://localhost${METADATA_EXTRACTOR_CALLBACK_PATH}`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer metadata-extractor-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        batch_id: 'batch-1',
        request_id: 'request-1',
        status: 'completed',
        processed_count: 4,
        extracted_count: 3,
        failed_count: 1,
      }),
    })

    const response = await POST(request)

    expect(response.status).toBe(204)
    expect(mockRecordMetadataExtractorCompletion).toHaveBeenCalledWith('batch-1', {
      requestId: 'request-1',
      initiatedAt: '2026-07-02T21:00:00.000Z',
      completedAt: '2026-07-02T21:00:00.000Z',
      processedCount: 4,
      extractedCount: 3,
      failedCount: 1,
    })
    expect(mockMarkProcessStageCallbackReceived).toHaveBeenCalledWith('batch-1', 'metadata_extractor', 1783026000)
    expect(mockFinalizePipelineReadinessIfDue).toHaveBeenCalledWith(
      expect.objectContaining({ batchId: 'batch-1' }),
    )
    vi.useRealTimers()
  })

  it('uses the durable transaction path for worker callbacks', async () => {
    mockApplyMetadataCallbackCompletion.mockResolvedValue('applied')
    mockGetProcessBatchStatus.mockResolvedValue({
      batchId: 'batch-1',
      metadataExtractor: { mode: 'direct' },
    })

    const response = await POST(new NextRequest(`http://localhost${METADATA_EXTRACTOR_CALLBACK_PATH}`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer metadata-extractor-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        batch_id: 'batch-1',
        request_id: 'request-1',
        operation_id: 'operation-1',
        queue_item_id: 'queue-1',
        stage: 'metadata_extractor',
        status: 'completed',
        processed_count: 1,
        extracted_count: 1,
        failed_count: 0,
      }),
    }))

    expect(response.status).toBe(204)
    expect(mockApplyMetadataCallbackCompletion.mock.calls[0]?.[0]).toMatchObject({
      body: { queue_item_id: 'queue-1' },
      parsed: { queueItemId: 'queue-1', requestId: 'request-1' },
    })
    expect(mockRecordMetadataExtractorCompletion).not.toHaveBeenCalled()
  })

  it('returns a conflict when a callback identity is reused with different content', async () => {
    mockApplyMetadataCallbackCompletion.mockRejectedValue(
      new MockCallbackIdentityConflict('Callback body does not match the saved delivery envelope.'),
    )

    const response = await POST(new NextRequest(`http://localhost${METADATA_EXTRACTOR_CALLBACK_PATH}`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer metadata-extractor-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        batch_id: 'batch-1',
        request_id: 'request-1',
        operation_id: 'operation-1',
        queue_item_id: 'queue-1',
        stage: 'metadata_extractor',
        status: 'completed',
      }),
    }))

    expect(response.status).toBe(409)
  })
})
