import { Crumb } from './Crumb/index.tsx'
import type {
  ValidationCounts,
  ValidationMark,
} from '../../../modules/validationAccess.ts'

type NavData = {
  id?: string
  // can be an element (e.g. observations' Absenz badge next to the label)
  label?: React.ReactNode
  validationMark?: ValidationMark
  validationCounts?: ValidationCounts
  ownUrl?: string
}

type Props = {
  navData?: NavData
  // passed on by Breadcrumbs at runtime
  in?: boolean
  // true when this crumb is new (fade in and grow)
  enter?: boolean
}

// pass on Breadcrumbs' props
export const FetcherReturner = ({ navData, ...other }: Props) => {
  // TODO: navData.id does not exist
  if (!navData?.label) return null

  return (
    <Crumb
      key={`${navData?.id ?? navData?.ownUrl}`}
      navData={navData}
      {...(other as { in?: boolean; enter?: boolean })}
    />
  )
}
