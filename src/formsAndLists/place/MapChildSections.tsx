import { Outlet, useLocation } from '@tanstack/react-router'
import { Section } from '../../components/shared/Section.tsx'
import { ValidationMarks } from '../../components/shared/ValidationMarks.tsx'
import { usePlaceNavData } from '../../modules/usePlaceNavData.ts'
import styles from './WithFiles.module.css'

export const MapChildSections = (
  params: Parameters<typeof usePlaceNavData>[0],
) => {
  const { navData } = usePlaceNavData(params)
  const { pathname } = useLocation()
  return navData.navs.map((nav) => {
    const { id, label } = nav
    // Inline users are absent from navs. Standalone users open their own route.
    if (['place', 'files'].includes(id)) return null
    const url = `${navData.ownUrl}/${id}`
    const open = pathname === url || pathname.startsWith(`${url}/`)
    return (
      <Section
        key={id}
        title={
          <>
            {label}
            <ValidationMarks counts={nav.validation_counts} />
          </>
        }
        listUrl={url}
        parentUrl={`${navData.ownUrl}/place`}
        isOpen={open}
        titleClassName={styles.sectionTitle}
        childrenClassName={styles.sectionChildren}
      >
        {open && <Outlet />}
      </Section>
    )
  })
}
