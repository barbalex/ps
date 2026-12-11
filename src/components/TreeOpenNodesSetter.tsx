import { useEffect } from 'react'
import { useTreePathname } from '../modules/tree/useTreePathname.ts'

import { addOpenNodes } from '../modules/tree/addOpenNodes.ts'

// ensure all parts of urlPath are included in openNodes
export const TreeOpenNodesSetter = () => {
  const pathname = useTreePathname()

  // this component ensures that when navigating the node corresponding to the url and it's parents are opened
  // closing of nodes happens when the tree button is clicked
  useEffect(() => {
    const urlPath = pathname.split('/').filter(Boolean)
    // create a list of arrays composed of all parts of urlPath
    const nodes = urlPath.reduce((acc, _, i) => {
      const node = urlPath.slice(0, i + 1)
      return [...acc, node]
    }, [] as string[][])

    // addOpenNodes ensures only missing nodes are added
    addOpenNodes({ nodes })
  }, [pathname])

  return null
}
