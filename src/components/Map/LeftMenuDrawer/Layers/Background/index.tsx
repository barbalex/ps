import { useIntl } from 'react-intl'
import { BsCheckSquareFill, BsSquare } from 'react-icons/bs'

import { ErrorBoundary } from '../../../../shared/ErrorBoundary.tsx'
import { Button } from '@fluentui/react-components'
import { usePickBackground } from './usePickBackground.ts'
import {
  backgroundLayerIds,
  backgroundLabels as labels,
  backgroundLayers,
} from '../../../layers/backgroundLayers.ts'
import { matchProvider } from '../../../../../modules/offlineMaps/sourcePolicies.ts'
import layerStyles from '../index.module.css'
import styles from './index.module.css'

export const BackgroundLayers = () => {
  const { formatMessage } = useIntl()
  const { currentId, pick, tileBackgrounds } = usePickBackground()

  return (
    <ErrorBoundary>
      <section>
        <h2 className={layerStyles.title}>
          {formatMessage({
            id: 'mapBackgroundLayersTitle',
            defaultMessage: 'Hintergrundkarte',
          })}
        </h2>
        <div className={styles.list}>
          {backgroundLayerIds.map((id) => (
            <Button
              key={id}
              appearance="transparent"
              className={styles.row}
              // what shows where: swisstopo's map in Switzerland, the other
              // source outside it
              title={
                backgroundLayers[id].cover ?
                  formatMessage(
                    {
                      id: 'mapBackgroundOutsideSource',
                      defaultMessage:
                        'In der Schweiz: swisstopo. Ausserhalb: {provider}.',
                    },
                    { provider: matchProvider(backgroundLayers[id].url).label },
                  )
                : undefined
              }
              icon={
                id === currentId ?
                  <BsCheckSquareFill
                    className={layerStyles.checkedToggleIcon}
                  />
                : <BsSquare className={layerStyles.headerToggleIcon} />
              }
              onClick={() => pick(id)}
            >
              <span className={layerStyles.headerLabel}>
                {formatMessage(labels[id])}
              </span>
            </Button>
          ))}
          {tileBackgrounds.map((tb) => (
            <Button
              key={tb.layer_presentation_id}
              appearance="transparent"
              className={styles.row}
              icon={
                tb.layer_presentation_id === currentId ?
                  <BsCheckSquareFill
                    className={layerStyles.checkedToggleIcon}
                  />
                : <BsSquare className={layerStyles.headerToggleIcon} />
              }
              onClick={() => pick(tb.layer_presentation_id)}
            >
              <span className={layerStyles.headerLabel}>
                {tb.label ||
                  formatMessage({
                    id: 'tileLayerNoName',
                    defaultMessage: 'Tile-Layer ohne Name',
                  })}
              </span>
            </Button>
          ))}
        </div>
      </section>
    </ErrorBoundary>
  )
}
