import { Suspense } from 'react'
import { Stack } from '@mui/material'
import { REVIEW_QUEUE_DEFAULT_VALIDATION_STATUSES } from '@constants/reviewQueue'
import { ReviewQueueTable } from '@organisms/ReviewQueueTable'
import { PageHeader } from '@organisms/PageHeader'
import {
  ACCESS_LEVEL_OPTIONS,
  normalizeAccessLevel,
  normalizeDateFilter,
  normalizeDocumentType,
  normalizeTextFilter,
  parseStatusesParam,
  type FilterOptions,
  type StatusOption,
} from '@lib/search'
import { getNeedsReviewDocuments } from '@lib/queries/reviewQueueQueries'
import { getDistinctCollections } from '@lib/queries/queries'
import type { DocumentsQueryParams } from '@lib/queries/documentQueries'
import { getBatchDrafts } from '@lib/queries/batchDraftQueries'
import { PAGE_LABELS } from '@constants/pageLabels'

import { ReviewQueueWorkspace } from './ReviewQueueWorkspace'
import { ReviewQueueHelp } from './ReviewQueueHelp'

export const dynamic = 'force-dynamic'

const REVIEW_QUEUE_FILTER_OPTIONS: Omit<FilterOptions, 'collections'> = {
  accessLevels: [...ACCESS_LEVEL_OPTIONS],
  statuses: [...REVIEW_QUEUE_DEFAULT_VALIDATION_STATUSES],
}

function normalizeReviewQueueStatuses(statuses: StatusOption[] | undefined): StatusOption[] | undefined {
  const allowedStatuses = new Set<string>(REVIEW_QUEUE_DEFAULT_VALIDATION_STATUSES)
  const filteredStatuses = statuses?.filter((status) => allowedStatuses.has(status)) ?? []

  return filteredStatuses.length > 0 ? filteredStatuses : undefined
}

interface ReviewQueuePageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

function firstSearchParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function parseReviewQueueQueryParams(params: Record<string, string | string[] | undefined>): DocumentsQueryParams {
  const page = Number(firstSearchParam(params.page))
  const pageSize = Number(firstSearchParam(params.pageSize))
  const orderBy = firstSearchParam(params.orderBy) as DocumentsQueryParams['orderBy']
  const sortDirection = firstSearchParam(params.sortDirection) as DocumentsQueryParams['sortDirection']
  const search = normalizeTextFilter(firstSearchParam(params.search))
  const contributor = normalizeTextFilter(firstSearchParam(params.contributor))
  const publisher = normalizeTextFilter(firstSearchParam(params.publisher))
  const tag = normalizeTextFilter(firstSearchParam(params.tag))
  const batch = normalizeTextFilter(firstSearchParam(params.batch))
  const collection = normalizeTextFilter(firstSearchParam(params.collection))
  const createdFrom = normalizeDateFilter(firstSearchParam(params.createdFrom))
  const createdTo = normalizeDateFilter(firstSearchParam(params.createdTo))
  const accessLevel = normalizeAccessLevel(firstSearchParam(params.accessLevel))
  const documentType = normalizeDocumentType(firstSearchParam(params.documentType))
  const statuses = normalizeReviewQueueStatuses(parseStatusesParam(params.statuses))
  const cursorValue = firstSearchParam(params.cursorValue)
  const cursorId = firstSearchParam(params.cursorId)
  const cursorDirection = firstSearchParam(params.cursorDirection) as DocumentsQueryParams['cursorDirection']

  return {
    page: Number.isFinite(page) && page > 0 ? page : 1,
    pageSize: Number.isFinite(pageSize) && pageSize > 0 ? pageSize : 50,
    orderBy,
    sortDirection: sortDirection === 'asc' ? 'asc' : sortDirection === 'desc' ? 'desc' : undefined,
    search,
    contributor: contributor ?? search,
    publisher,
    tag,
    statuses,
    documentType,
    batch,
    createdFrom,
    createdTo,
    collection,
    accessLevel,
    cursorValue: cursorValue?.trim() ? cursorValue : undefined,
    cursorId: cursorId?.trim() ? cursorId : undefined,
    cursorDirection: cursorDirection === 'prev' ? 'prev' : cursorDirection === 'next' ? 'next' : undefined,
  }
}

async function ReviewQueueContent({
  searchParams,
  initialDrafts,
}: ReviewQueuePageProps & { initialDrafts: Awaited<ReturnType<typeof getBatchDrafts>> }) {
  const resolvedSearchParams = await searchParams
  const initialQuery = parseReviewQueueQueryParams(resolvedSearchParams)
  const [initialData, collections] = await Promise.all([
    getNeedsReviewDocuments(initialQuery),
    getDistinctCollections(),
  ])
  const tableKey = JSON.stringify(initialQuery)

  return (
    <ReviewQueueTable
      key={tableKey}
      initialData={initialData}
      initialQuery={initialQuery}
      filterOptions={{ ...REVIEW_QUEUE_FILTER_OPTIONS, collections }}
      initialDrafts={initialDrafts}
    />
  )
}

export default async function ReviewQueuePage({ searchParams }: ReviewQueuePageProps) {
  const drafts = await getBatchDrafts()

  return (
    <Stack spacing={4} sx={{ width: '100%' }}>
      <PageHeader
        eyebrow={PAGE_LABELS.reviewQueue}
        title={'Documents needing review.'}
        description={
          'Use this human judgment workspace to review documents, make deliberate approve or reject decisions, and move approved work to Ready for Library.'
        }
        infoTitle={'Using the Review Queue'}
        infoContent={<ReviewQueueHelp />}
      />
      <Suspense fallback={null}>
        <ReviewQueueWorkspace
          needsReviewPanel={<ReviewQueueContent searchParams={searchParams} initialDrafts={drafts} />}
        />
      </Suspense>
    </Stack>
  )
}
