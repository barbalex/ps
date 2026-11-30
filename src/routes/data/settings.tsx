import { createFileRoute } from '@tanstack/react-router'

import { Settings } from '../../formsAndLists/settings/index.tsx'
import { NotFound } from '../../components/NotFound.tsx'

export const Route = createFileRoute('/data/settings')({
  component: Settings,
  notFoundComponent: NotFound,
})
