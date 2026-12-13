import { createFileRoute } from '@tanstack/react-router'

import { ScopedValidationQueue } from '../../../../../../../../../../../formsAndLists/validationQueue.tsx'

export const Route = createFileRoute(
  '/data/projects/$projectId_/subprojects/$subprojectId_/places/$placeId_/places/$placeId2_/validation/$validationScope',
)({
  beforeLoad: () => ({ navDataFetcher: 'useValidationScopeNavData' }),
  component: ScopedValidationQueue,
})
