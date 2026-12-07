import fs from 'node:fs'
import path from 'node:path'
import { type ReactElement } from 'react'
import { Box, Stack } from '@mui/material'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { getProcessBatchStatuses } from '@lib/processBatches'
import { RECENT_BATCH_LIMIT } from '@lib/processDocuments'
import { getBatchDraft, getBatchDrafts } from '@lib/queries/batchDraftQueries'
import { ProcessDocumentsWorkspace } from '@organisms/ProcessDocumentsWorkspace'
import { PageHeader } from '@organisms/PageHeader'
import { PAGE_LABELS } from '@constants/pageLabels'

export const dynamic = 'force-dynamic'

const GUIDE_FILE = 'PROCESS_DOCUMENTS.md'
const DASHBOARD_DOCS_URL =
  'https://github.com/CenterForWorldIndigenousStudies/preserv-pipeline/blob/main/documentation/dashboard/'
const guideComponents: Components = {
  h1: ({ children }) => <h2>{children}</h2>,
  h2: ({ children }) => <h3>{children}</h3>,
  a: ({ href, children }) => (
    <a
      href={
        href?.startsWith('http') || href?.startsWith('/') ? href : href ? `${DASHBOARD_DOCS_URL}${href}` : undefined
      }
    >
      {children}
    </a>
  ),
}

function ProcessDocumentsInfo(): ReactElement {
  let filePath = path.join(process.cwd(), '../../documentation/dashboard', GUIDE_FILE)
  if (!fs.existsSync(filePath)) filePath = path.join(process.cwd(), GUIDE_FILE)
  const guide = fs.readFileSync(filePath, 'utf-8').replace(/^Keywords:.*\r?\n/m, '')
  return (
    <Box
      sx={{
        '& h2, & h3': { color: 'text.primary', mb: 1.5, mt: 2 },
        '& p, & li': { color: 'text.primary', lineHeight: 1.6 },
        '& a': { color: 'primary.main' },
        '& ul': { listStyleType: 'disc', pl: 3 },
        '& ol': { listStyleType: 'decimal', pl: 3 },
        '& li': { mb: 0.75 },
      }}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={guideComponents}>
        {guide}
      </ReactMarkdown>
    </Box>
  )
}

interface ProcessDocumentsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function ProcessDocumentsPage({ searchParams }: ProcessDocumentsPageProps): Promise<ReactElement> {
  const params = await searchParams
  const draftIdValue = params.draftId
  const draftId = (Array.isArray(draftIdValue) ? draftIdValue[0] : draftIdValue)?.trim()
  const [batches, drafts, draft] = await Promise.all([
    getProcessBatchStatuses(RECENT_BATCH_LIMIT),
    getBatchDrafts(),
    draftId ? getBatchDraft(draftId) : Promise.resolve(null),
  ])

  return (
    <Stack spacing={4}>
      <PageHeader
        eyebrow={PAGE_LABELS.process}
        title={'Select Google Drive files and folders for a processing batch.'}
        description={
          'Choose source files and folders, name the batch, then save a draft. Review the draft and select Process batch when ready. Use Batches to monitor a submitted run.'
        }
        infoTitle={'Process workspace guide'}
        infoContent={<ProcessDocumentsInfo />}
      />
      <ProcessDocumentsWorkspace initialBatches={batches} initialDrafts={drafts} initialDraft={draft} />
    </Stack>
  )
}
