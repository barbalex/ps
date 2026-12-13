import { useParams, useNavigate } from '@tanstack/react-router'

import { createSubprojectReport } from '../modules/createRows.ts'
import { useSubprojectReportsNavData } from '../modules/useSubprojectReportsNavData.ts'
import { ListHeader } from '../components/ListHeader.tsx'
import { Row } from '../components/shared/Row.tsx'
import { FilterButton } from '../components/shared/FilterButton.tsx'
import { Loading } from '../components/shared/Loading.tsx'
import { ValidationRecordsBulkButton } from '../components/shared/ValidationBulkButton.tsx'
import type { ValidationMark } from '../modules/validationAccess.ts'
import '../form.css'

export const SubprojectReports = ({ hideHeader = false }) => {
  const { projectId, subprojectId } = useParams({ strict: false })
  const navigate = useNavigate()

  const reportsBaseUrl = `/data/projects/${projectId}/subprojects/${subprojectId}/reports`

  const { loading, navData, isFiltered } = useSubprojectReportsNavData({
    forceRows: true,
    projectId: projectId!,
    subprojectId: subprojectId!,
  })
  const { navs: navsIn, label, nameSingular } = navData
  const navs = navsIn as {
    id: string
    label: string | null
    validation_mark?: ValidationMark
  }[]
  const bulk = (
    <ValidationRecordsBulkButton
      records={navs.map(({ id }) => ({
        table_name: 'subproject_reports',
        row_id: id,
      }))}
    />
  )

  const add = async () => {
    const id = await createSubprojectReport({
      projectId: projectId!,
      subprojectId: subprojectId!,
    })
    if (!id) return
    navigate({ to: `${reportsBaseUrl}/${id}/` })
  }

  return (
    <div className="list-view">
      {!hideHeader && (
        <ListHeader
          label={label}
          nameSingular={nameSingular}
          addRow={add}
          menus={
            <>
              {bulk}
              <FilterButton isFiltered={isFiltered} />
            </>
          }
        />
      )}
      {hideHeader && bulk}
      <div className="list-container">
        {loading ?
          <Loading />
        : navs.map(({ id, label, validation_mark }) => (
            <Row
              key={id}
              to={`${reportsBaseUrl}/${id}/`}
              label={label ?? id}
              validationMark={validation_mark}
            />
          ))
        }
      </div>
    </div>
  )
}
