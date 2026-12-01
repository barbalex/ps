// The add button of the tile layers: an empty layer, or a known provider from
// the catalog — its template (a {key} placeholder where one is needed),
// attribution, last level and offline policy prefilled (offline-maps-proposal,
// "Pre-seeded providers").
import {
  Button,
  Menu,
  MenuGroup,
  MenuGroupHeader,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Tooltip,
} from '@fluentui/react-components'
import { useIntl } from 'react-intl'
import { FaPlus } from 'react-icons/fa'

import { createTileLayer } from '../../../../../modules/createRows.ts'
import { catalog } from '../../../../../modules/offlineMaps/sourcePolicies.ts'
import type TileLayers from '../../../../../models/public/TileLayers.ts'
import layerStyles from '../index.module.css'

type Props = {
  projectId: string
  onCreated: (tileLayerId: string) => void
}

export const AddTileLayerButton = ({ projectId, onCreated }: Props) => {
  const { formatMessage } = useIntl()

  const add = async (fields?: Partial<TileLayers>) => {
    const tileLayerId = await createTileLayer({ projectId, fields })
    onCreated(tileLayerId)
  }

  const addTitle = formatMessage({
    id: 'mapAddTile',
    defaultMessage: 'Kachelebene hinzufügen',
  })

  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <Tooltip
          content={addTitle}
          relationship="label"
        >
          <Button
            size="small"
            icon={<FaPlus />}
            title={addTitle}
            aria-label={addTitle}
            className={layerStyles.addButton}
          />
        </Tooltip>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItem onClick={() => add()}>
            {formatMessage({
              id: 'mapAddTileEmpty',
              defaultMessage: 'Leere Kachelebene',
            })}
          </MenuItem>
          <MenuGroup>
            <MenuGroupHeader>
              {formatMessage({
                id: 'mapAddTileProviders',
                defaultMessage: 'Anbieter',
              })}
            </MenuGroupHeader>
            {catalog.map((entry) => (
              <MenuItem
                key={entry.id}
                onClick={() =>
                  add({
                    label: formatMessage({
                      id: entry.labelId,
                      defaultMessage: entry.label,
                    }),
                    url_template: entry.template,
                    subdomains: entry.subdomains ? [...entry.subdomains] : null,
                    attribution: entry.attribution,
                    max_native_zoom: entry.maxNativeZoom ?? null,
                    offline_allowed: entry.policy.allowed,
                    offline_max_days: entry.policy.maxDays,
                    offline_max_zoom: entry.policy.maxZoom,
                    offline_max_tiles: entry.policy.budget,
                  })
                }
              >
                {formatMessage({
                  id: entry.labelId,
                  defaultMessage: entry.label,
                })}
              </MenuItem>
            ))}
          </MenuGroup>
        </MenuList>
      </MenuPopover>
    </Menu>
  )
}
