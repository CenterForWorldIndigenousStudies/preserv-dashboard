import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import Box from '@mui/material/Box'

import { ProcessSelectedSourcesPanel } from '@molecules/ProcessSelectedSourcesPanel'

const meta = {
  title: 'Molecules/ProcessSelectedSourcesPanel',
  component: ProcessSelectedSourcesPanel,
  tags: ['autodocs'],
  parameters: { backgrounds: { default: 'sand' } },
  decorators: [
    (StoryComponent) => (
      <Box sx={{ m: '0 auto', maxWidth: 760 }}>
        <StoryComponent />
      </Box>
    ),
  ],
  args: { folders: [], files: [], onRemoveFolder: () => {}, onRemoveFile: () => {} },
} satisfies Meta<typeof ProcessSelectedSourcesPanel>

export default meta
type Story = StoryObj<typeof meta>

export const Empty: Story = {}
export const MixedSources: Story = {
  args: {
    folders: [{ id: 'drive-folder-1', name: 'Community Oral Histories' }],
    files: [{ id: 'drive-file-1', name: 'Interview.pdf', itemType: 'file', parentId: 'drive-folder-2' }],
  },
}
