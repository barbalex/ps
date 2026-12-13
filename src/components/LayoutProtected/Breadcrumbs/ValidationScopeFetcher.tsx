import {
  useValidationScopeNavData,
  type ValidationScopeParams,
} from '../../../modules/useValidationScopeNavs.ts'
import { FetcherReturner } from './FetcherReturner.tsx'

export const ValidationScopeFetcher = ({
  params,
  ...other
}: {
  params: ValidationScopeParams
}) => {
  const { navData } = useValidationScopeNavData(params)
  return (
    <FetcherReturner
      navData={navData}
      {...other}
    />
  )
}
