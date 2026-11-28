import { describe, expect, it, vi } from 'vitest'

vi.mock('@lib/db', () => ({ db: {} }))

import { finalizePipelineBatchReadiness } from '@lib/pipelineReadiness'
import type { PrismaClient } from '@lib/prisma/generated/client'

describe('finalizePipelineBatchReadiness', () => {
  it('loads collection memberships once for all preservation candidates in a batch', async () => {
    const documentIds = Array.from({ length: 173 }, (_, index) => `document-${index + 1}`)
    const candidateIds = new Set(documentIds.slice(0, 9))
    const collectionsFindMany = vi.fn(() =>
      Promise.resolve([
        {
          id: 'collection-1',
          fedora_node_id: '50',
          tags: { id: 'tag-1', name: 'Collection' },
          collection_qualifiers: [],
        },
      ]),
    )
    const qualityUpsert = vi.fn(() => Promise.resolve())
    const transaction = {
      document_to_batches: {
        findMany: () => Promise.resolve(documentIds.map((document_id) => ({ document_id }))),
      },
      document_to_metadata: {
        findMany: (args: { where: { document_id: string | { in: string[] }; metadata?: unknown } }) =>
          Promise.resolve(
            typeof args.where.document_id === 'object' && !args.where.metadata
              ? documentIds.map((document_id) => ({
                  document_id,
                  value: JSON.stringify({ value: candidateIds.has(document_id) }),
                  value_type: 'json',
                  metadata: { name: 'preservation_candidate' },
                }))
              : [],
          ),
        upsert: () => Promise.resolve(),
      },
      document_to_tags: { findMany: () => Promise.resolve([]) },
      document_access: { findMany: () => Promise.resolve([]) },
      document_quality: { findMany: () => Promise.resolve([]), upsert: qualityUpsert },
      state_history: {
        findMany: () => Promise.resolve([]),
        create: () => Promise.resolve({ id: 'new-state' }),
      },
      collections: { findMany: collectionsFindMany },
      metadata: { findFirst: () => Promise.resolve({ id: 'needs-review-metadata' }) },
    }
    const runTransaction = vi.fn((callback: (tx: typeof transaction) => Promise<void>) => callback(transaction))
    const client = {
      ...transaction,
      $transaction: runTransaction,
    } as unknown as PrismaClient

    await finalizePipelineBatchReadiness('batch-1', client)

    expect(collectionsFindMany).toHaveBeenCalledTimes(1)
    expect(qualityUpsert).toHaveBeenCalledTimes(9)
    expect(runTransaction).toHaveBeenCalledWith(expect.any(Function), { timeout: 30_000 })
  })
})
