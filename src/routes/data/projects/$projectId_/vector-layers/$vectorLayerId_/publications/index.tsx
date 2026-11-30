import { createFileRoute } from '@tanstack/react-router'
import { VectorLayerPublications } from '../../../../../../../formsAndLists/vectorLayerPublications.tsx'
import { NotFound } from '../../../../../../../components/NotFound.tsx'
export const Route = createFileRoute('/data/projects/$projectId_/vector-layers/$vectorLayerId_/publications/')({
  component: () => <VectorLayerPublications />,
  notFoundComponent: NotFound,
})
