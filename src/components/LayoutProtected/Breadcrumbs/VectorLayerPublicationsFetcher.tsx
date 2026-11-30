import { useVectorLayerPublicationsNavData } from '../../../modules/useVectorLayerPublicationsNavData.ts'
import { FetcherReturner } from './FetcherReturner.tsx'

type Props = {
  params: {
    projectId: string
    vectorLayerId: string
  }
}

export const VectorLayerPublicationsFetcher = ({ params, ...other }: Props) => {
  const { navData } = useVectorLayerPublicationsNavData(params)

  return (
    <FetcherReturner
      key={`${(navData as { id?: string; ownUrl: string })?.id ?? navData?.ownUrl}`}
      navData={navData}
      {...other}
    />
  )
}
