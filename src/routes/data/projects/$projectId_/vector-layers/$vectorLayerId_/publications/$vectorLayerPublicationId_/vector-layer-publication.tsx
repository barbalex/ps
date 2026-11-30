import { createFileRoute } from '@tanstack/react-router'
import { VectorLayerPublication } from '../../../../../../../../formsAndLists/vectorLayerPublication/index.tsx'
export const Route = createFileRoute('/data/projects/$projectId_/vector-layers/$vectorLayerId_/publications/$vectorLayerPublicationId_/vector-layer-publication')({
  component: () => <VectorLayerPublication />,
  beforeLoad: ({ params }) => {
    if (!params.projectId || params.projectId === 'undefined') {
      throw new Error('Invalid or missing projectId in route parameters')
    }
    if (!params.vectorLayerId || params.vectorLayerId === 'undefined') {
      throw new Error('Invalid or missing vectorLayerId in route parameters')
    }
    if (
      !params.vectorLayerPublicationId ||
      params.vectorLayerPublicationId === 'undefined'
    ) {
      throw new Error(
        'Invalid or missing vectorLayerPublicationId in route parameters',
      )
    }
    return {
      navDataFetcher: 'useVectorLayerPublicationNavData',
    }
  },
})
