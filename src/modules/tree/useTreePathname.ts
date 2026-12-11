import { useLocation } from '@tanstack/react-router'
import { useNavRollups } from '../navRollupsContext.ts'

// Keep member URLs bookmarkable in either configuration. When Users is a
// section, the place form (not the member URL) is the corresponding tree row.
export const useTreePathname = () => {
  const { pathname } = useLocation()
  const { placeLevel } = useNavRollups()
  const users = /^(\/data\/projects\/([^/]+)\/subprojects\/[^/]+\/places\/[^/]+(\/places\/[^/]+)?)\/users(?:\/|$)/.exec(pathname)
  if (!users) return pathname
  const [, placePath, projectId, nestedPlace] = users
  const level = placeLevel(projectId, nestedPlace ? 2 : 1)
  return level?.place_roles_in_place === false ? pathname : `${placePath}/place`
}
