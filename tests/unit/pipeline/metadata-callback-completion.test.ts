import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  queryRaw: vi.fn(),
  findBatch: vi.fn(),
  findQueueItem: vi.fn(),
  updateBatch: vi.fn(),
  recordCompletion: vi.fn(),
  markReceived: vi.fn(),
  getStatus: vi.fn(),
  finalizeReadiness: vi.fn(),
}))

vi.mock('@lib/db', () => ({ db: { $transaction: mocks.transaction } }))
vi.mock('@lib/pipelineTriggers', () => ({ finalizePipelineReadinessIfDue: mocks.finalizeReadiness }))
vi.mock('@lib/processBatches', () => ({
  getProcessBatchStatus: mocks.getStatus,
  markProcessStageCallbackReceived: mocks.markReceived,
  recordMetadataExtractorCompletion: mocks.recordCompletion,
}))

import { applyMetadataCallbackCompletion } from '@lib/metadataCallbackCompletion'

const callbackBody = {
  batch_id: 'batch-1',
  request_id: 'request-1',
  operation_id: 'operation-1',
  queue_item_id: 'queue-1',
  stage: 'metadata_extractor',
  status: 'completed',
  processed_count: 2,
  extracted_count: 2,
  failed_count: 0,
}

describe('applyMetadataCallbackCompletion', () => {
  let processingDetails: string

  beforeEach(() => {
    vi.clearAllMocks()
    processingDetails = JSON.stringify({
      metadataExtractor: { requestId: 'request-1', operationId: 'operation-1', startedAt: 'original-start' },
    })
    const transactionClient = {
      $queryRaw: mocks.queryRaw,
      batches: {
        findUnique: mocks.findBatch,
        update: mocks.updateBatch,
      },
      pipeline_queue_items: { findUnique: mocks.findQueueItem },
    }
    mocks.transaction.mockImplementation((callback: (tx: unknown) => unknown) =>
      Promise.resolve(callback(transactionClient)),
    )
    mocks.findBatch.mockImplementation(() => Promise.resolve({ id: 'batch-1', processing_details: processingDetails }))
    mocks.findQueueItem.mockResolvedValue({
      id: 'queue-1',
      batch_id: 'batch-1',
      stage: 'metadata_extractor',
      payload: { initiated_at: 'original-start' },
      callback_delivery: {
        schema_version: 1,
        identity: {
          batch_id: 'batch-1',
          stage: 'metadata_extractor',
          queue_item_id: 'queue-1',
          request_id: 'request-1',
          operation_id: 'operation-1',
        },
        body: callbackBody,
      },
    })
    mocks.updateBatch.mockImplementation(({ data }: { data: { processing_details: string } }) => {
      processingDetails = data.processing_details
      return Promise.resolve(undefined)
    })
    mocks.getStatus.mockResolvedValue({ batchId: 'batch-1' })
    mocks.recordCompletion.mockResolvedValue(undefined)
    mocks.markReceived.mockResolvedValue(undefined)
    mocks.finalizeReadiness.mockResolvedValue(undefined)
  })

  it('applies once and acknowledges an exact duplicate without rewriting completion', async () => {
    const args = {
      body: callbackBody,
      parsed: {
        batchId: 'batch-1',
        requestId: 'request-1',
        operationId: 'operation-1',
        queueItemId: 'queue-1',
        stage: 'metadata_extractor',
        status: 'completed',
        errorMessage: '',
        idempotencyKey: 'idempotency-1',
        executionMode: 'normal',
      },
    }

    expect(await applyMetadataCallbackCompletion(args)).toBe('applied')
    const saved = JSON.parse(processingDetails) as {
      metadataExtractor: { callback: { completedReceipts: Record<string, unknown> } }
    }
    expect(Object.keys(saved.metadataExtractor.callback.completedReceipts)).toHaveLength(1)
    expect(await applyMetadataCallbackCompletion(args)).toBe('duplicate')
    expect(mocks.recordCompletion).toHaveBeenCalledTimes(1)
    expect(mocks.markReceived).toHaveBeenCalledTimes(1)
    expect(mocks.finalizeReadiness).toHaveBeenCalledTimes(1)
    expect(mocks.updateBatch).toHaveBeenCalledTimes(1)
  })

  it('does not mark the initial OpenAI submission callback as extraction completion', async () => {
    processingDetails = JSON.stringify({
      pipeline: { config: { metadataExtraction: { mode: 'openai_batch' } } },
      metadataExtractor: { requestId: 'request-1', operationId: 'operation-1' },
    })

    await applyMetadataCallbackCompletion({
      body: callbackBody,
      parsed: {
        batchId: 'batch-1',
        requestId: 'request-1',
        operationId: 'operation-1',
        queueItemId: 'queue-1',
        stage: 'metadata_extractor',
        status: 'completed',
        errorMessage: '',
        idempotencyKey: 'idempotency-1',
        executionMode: 'normal',
      },
    })

    expect(mocks.recordCompletion).not.toHaveBeenCalled()
    expect(mocks.markReceived).toHaveBeenCalledTimes(1)
    expect(mocks.finalizeReadiness).toHaveBeenCalledTimes(1)
  })

  it('records OpenAI poll receipts without completing extraction or advancing readiness', async () => {
    processingDetails = JSON.stringify({
      metadataExtractor: { requestId: 'original-request', operationId: 'operation-1' },
    })
    mocks.getStatus.mockResolvedValue({
      batchId: 'batch-1',
      metadataExtractor: { openaiBatchWave1: { status: 'in_progress' } },
    })
    mocks.findQueueItem.mockResolvedValue({
      id: 'queue-1',
      batch_id: 'batch-1',
      stage: 'metadata_extractor_openai_batch_status',
      payload: { initiated_at: 'original-start' },
      callback_delivery: {
        schema_version: 1,
        identity: {
          batch_id: 'batch-1',
          stage: 'metadata_extractor_openai_batch_status',
          queue_item_id: 'queue-1',
          request_id: 'request-1',
          operation_id: 'operation-1',
        },
        body: callbackBody,
      },
    })

    await applyMetadataCallbackCompletion({
      body: callbackBody,
      parsed: {
        batchId: 'batch-1',
        requestId: 'request-1',
        operationId: 'operation-1',
        queueItemId: 'queue-1',
        stage: 'metadata_extractor',
        status: 'completed',
        errorMessage: '',
        idempotencyKey: 'idempotency-1',
        executionMode: 'normal',
      },
    })

    expect(mocks.recordCompletion).not.toHaveBeenCalled()
    expect(mocks.markReceived).not.toHaveBeenCalled()
    expect(mocks.finalizeReadiness).not.toHaveBeenCalled()
    expect(mocks.updateBatch).toHaveBeenCalledTimes(1)
  })

  it('advances the callback after OpenAI polling has persisted completion', async () => {
    processingDetails = JSON.stringify({
      metadataExtractor: { requestId: 'original-request', operationId: 'operation-1' },
    })
    mocks.getStatus.mockResolvedValue({
      batchId: 'batch-1',
      metadataExtractor: { openaiBatchWave1: { status: 'completed' } },
    })
    mocks.findQueueItem.mockResolvedValue({
      id: 'queue-1',
      batch_id: 'batch-1',
      stage: 'metadata_extractor_openai_batch_status',
      payload: { initiated_at: 'original-start' },
      callback_delivery: {
        schema_version: 1,
        identity: {
          batch_id: 'batch-1',
          stage: 'metadata_extractor_openai_batch_status',
          queue_item_id: 'queue-1',
          request_id: 'request-1',
          operation_id: 'operation-1',
        },
        body: callbackBody,
      },
    })

    await applyMetadataCallbackCompletion({
      body: callbackBody,
      parsed: {
        batchId: 'batch-1',
        requestId: 'request-1',
        operationId: 'operation-1',
        queueItemId: 'queue-1',
        stage: 'metadata_extractor',
        status: 'completed',
        errorMessage: '',
        idempotencyKey: 'idempotency-1',
        executionMode: 'normal',
      },
    })

    expect(mocks.recordCompletion).not.toHaveBeenCalled()
    expect(mocks.markReceived).toHaveBeenCalledTimes(1)
    expect(mocks.finalizeReadiness).toHaveBeenCalledTimes(1)
  })

  it('ignores callbacks from older OpenAI action requests in the same operation', async () => {
    processingDetails = JSON.stringify({
      metadataExtractor: {
        requestId: 'original-request',
        operationId: 'operation-1',
        callback: { latestRequestIds: { metadata_extractor_openai_batch_status: 'newer-request' } },
      },
    })
    mocks.findQueueItem.mockResolvedValue({
      id: 'queue-1',
      batch_id: 'batch-1',
      stage: 'metadata_extractor_openai_batch_status',
      payload: {},
      callback_delivery: {
        schema_version: 1,
        identity: {
          batch_id: 'batch-1',
          stage: 'metadata_extractor_openai_batch_status',
          queue_item_id: 'queue-1',
          request_id: 'request-1',
          operation_id: 'operation-1',
        },
        body: callbackBody,
      },
    })

    const result = await applyMetadataCallbackCompletion({
      body: callbackBody,
      parsed: {
        batchId: 'batch-1',
        requestId: 'request-1',
        operationId: 'operation-1',
        queueItemId: 'queue-1',
        stage: 'metadata_extractor',
        status: 'completed',
        errorMessage: '',
        idempotencyKey: 'idempotency-1',
        executionMode: 'normal',
      },
    })

    expect(result).toBe('stale')
    expect(mocks.recordCompletion).not.toHaveBeenCalled()
    expect(mocks.markReceived).not.toHaveBeenCalled()
    expect(mocks.finalizeReadiness).not.toHaveBeenCalled()
    expect(mocks.updateBatch).not.toHaveBeenCalled()
  })
})
