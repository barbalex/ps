import * as fluentUiReactComponents from '@fluentui/react-components'
import type { TooltipProps } from '@fluentui/react-components'
import type { ComponentType } from 'react'
import { FormattedMessage, useIntl } from 'react-intl'
import { TbArrowsMaximize, TbArrowsMinimize } from 'react-icons/tb'

import styles from './Menu.module.css'

const { Toolbar, ToolbarButton } = fluentUiReactComponents

// Fluent UI's TooltipProps requires `relationship`, but it is optional at runtime
const Tooltip = fluentUiReactComponents.Tooltip as ComponentType<
  Omit<TooltipProps, 'relationship'> & {
    relationship?: TooltipProps['relationship']
  }
>

const ToolbarToggleButton = fluentUiReactComponents.ToolbarToggleButton

type ToggleClassProps = {
  prevIsActive: boolean
  nextIsActive: boolean
  selfIsActive: boolean
}

const buildToggleClass = ({
  prevIsActive,
  nextIsActive,
  selfIsActive,
}: ToggleClassProps) => {
  if (!selfIsActive) {
    return styles.toggleInactive
  }

  let className = styles.toggleActive

  if (prevIsActive) {
    className += ` ${styles.togglePrevIsActive}`
  }
  if (nextIsActive) {
    className += ` ${styles.toggleNextIsActive}`
  }

  return className
}

type Props = {
  tabs: string[]
  isHome: boolean
  mapIsMaximized: boolean
  onChangeTabs: (_e: unknown, data: { checkedItems: string[] }) => void
  onClickMapView: () => void
}

export const Tabs = ({
  tabs,
  isHome,
  mapIsMaximized,
  onChangeTabs,
  onClickMapView,
}: Props) => {
  const intl = useIntl()
  const treeIsActive = tabs.includes('tree')
  const dataIsActive = tabs.includes('data')
  const mapIsActive = tabs.includes('map')
  const lastPane = tabs.length === 1 ? tabs[0] : undefined
  const maximized = mapIsActive && mapIsMaximized
  const mapSizeLabel = maximized
    ? intl.formatMessage({ defaultMessage: 'Karte verkleinern' })
    : intl.formatMessage({ defaultMessage: 'Karte maximieren' })

  return (
    <Toolbar
      className={styles.toolbar}
      aria-label="active tabs"
      checkedValues={{ tabs }}
      onCheckedValueChange={onChangeTabs}
    >
      {!isHome && (
        <>
          <Tooltip
            content={
              treeIsActive
                ? intl.formatMessage({ defaultMessage: 'Baum ausblenden' })
                : intl.formatMessage({ defaultMessage: 'Baum einblenden' })
            }
          >
            <ToolbarToggleButton
              aria-label={intl.formatMessage({ defaultMessage: 'Baum' })}
              name="tabs"
              value="tree"
              className={buildToggleClass({
                prevIsActive: false,
                nextIsActive: dataIsActive,
                selfIsActive: treeIsActive,
              })}
              disabled={maximized || lastPane === 'tree'}
            >
              <FormattedMessage defaultMessage="Baum" />
            </ToolbarToggleButton>
          </Tooltip>
          <Tooltip
            content={
              dataIsActive
                ? intl.formatMessage({ defaultMessage: 'Daten ausblenden' })
                : intl.formatMessage({ defaultMessage: 'Daten einblenden' })
            }
          >
            <ToolbarToggleButton
              aria-label={intl.formatMessage({ defaultMessage: 'Daten' })}
              name="tabs"
              value="data"
              className={buildToggleClass({
                prevIsActive: treeIsActive,
                nextIsActive: mapIsActive,
                selfIsActive: dataIsActive,
              })}
              disabled={maximized || lastPane === 'data'}
            >
              <FormattedMessage defaultMessage="Daten" />
            </ToolbarToggleButton>
          </Tooltip>
          <Tooltip
            content={
              mapIsActive
                ? intl.formatMessage({ defaultMessage: 'Karte ausblenden' })
                : intl.formatMessage({ defaultMessage: 'Karte einblenden' })
            }
          >
            <ToolbarToggleButton
              disabled={maximized || lastPane === 'map'}
              aria-label={intl.formatMessage({ defaultMessage: 'Karte' })}
              name="tabs"
              value="map"
              className={buildToggleClass({
                prevIsActive: dataIsActive,
                nextIsActive: false,
                selfIsActive: mapIsActive,
              })}
            >
              <FormattedMessage defaultMessage="Karte" />
            </ToolbarToggleButton>
          </Tooltip>
          {mapIsActive && (maximized || !lastPane) && (
            <Tooltip content={mapSizeLabel}>
              <ToolbarButton
                aria-label={mapSizeLabel}
                className={styles.button}
                icon={maximized ? <TbArrowsMinimize /> : <TbArrowsMaximize />}
                onClick={onClickMapView}
              />
            </Tooltip>
          )}
        </>
      )}
    </Toolbar>
  )
}