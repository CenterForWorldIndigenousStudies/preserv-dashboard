import type { ReactElement, ReactNode } from 'react'
import { Box, Checkbox, FormControlLabel, Paper, Stack, Typography } from '@mui/material'

interface DriveSourceSectionHeadingProps {
  eyebrow: string
  title: string
  description?: string
}

export function DriveSourceSectionHeading({
  eyebrow,
  title,
  description,
}: DriveSourceSectionHeadingProps): ReactElement {
  return (
    <Stack spacing={0.25} sx={{ minWidth: 0 }}>
      <Typography
        variant={'caption'}
        sx={{ color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.16em' }}
      >
        {eyebrow}
      </Typography>
      <Typography component={'span'} variant={'h5'} sx={{ mt: 0.5 }}>
        {title}
      </Typography>
      {description ? (
        <Typography component={'span'} variant={'body2'} sx={{ color: 'text.secondary' }}>
          {description}
        </Typography>
      ) : null}
    </Stack>
  )
}

export function DriveSourceCard({ children }: { children: ReactNode }): ReactElement {
  return (
    <Paper elevation={0} sx={{ p: 2, borderRadius: 3, bgcolor: 'background.default' }}>
      {children}
    </Paper>
  )
}

interface DriveSourceSelectionRowProps {
  name: string
  caption: string
  checked: boolean
  disabled?: boolean
  onToggle: () => void
  leadingAction?: ReactNode
  ariaLabel?: string
  helperText?: string
}

export function DriveSourceSelectionRow({
  name,
  caption,
  checked,
  disabled = false,
  onToggle,
  leadingAction,
  ariaLabel,
  helperText,
}: DriveSourceSelectionRowProps): ReactElement {
  return (
    <Box>
      <Stack direction={'row'} sx={{ alignItems: 'center' }} spacing={1}>
        {leadingAction}
        <FormControlLabel
          control={
            <Checkbox
              checked={checked}
              disabled={disabled}
              onChange={onToggle}
              size={'small'}
              slotProps={ariaLabel ? { input: { 'aria-label': ariaLabel } } : undefined}
            />
          }
          label={
            <Typography variant={'body2'} sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
              {name}
            </Typography>
          }
          sx={{ m: 0, minWidth: 0 }}
        />
      </Stack>
      <Typography variant={'caption'} sx={{ display: 'block', color: 'text.secondary', wordBreak: 'break-all' }}>
        {caption}
      </Typography>
      {helperText ? (
        <Typography variant={'caption'} sx={{ display: 'block' }}>
          {helperText}
        </Typography>
      ) : null}
    </Box>
  )
}
