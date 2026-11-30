import { useVectorLayerPublicationNavData } from '../../../modules/useVectorLayerPublicationNavData.ts'
import { FetcherReturner } from './FetcherReturner.tsx'

type Props = {
  params: {
    projectId: string
    vectorLayerId: string
    vectorLayerPublicationId: string
  }
}

export const VectorLayerPublicationFetcher = ({ params, ...other }: Props) => {
  const { navData } = useVectorLayerPublicationNavData(params)

  return (
    <FetcherReturner
      key={`${(navData as { id?: string; ownUrl: string })?.id ?? navData?.ownUrl}`}
      navData={navData}
      {...other}
    />
  )
}
