import { createFileRoute } from '@tanstack/react-router'

import { ValidationQueue } from '../../../../../../formsAndLists/validationQueue.tsx'

export const Route = createFileRoute(
  '/data/projects/$projectId_/subprojects/$subprojectId_/validation',
)({
  component: ValidationQueue,
})
