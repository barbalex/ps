import type { IntlShape } from 'react-intl'
import type { Config } from '@puckeditor/core'

/**
 * The report designs' own settings: Puck's root fields, shown in the props
 * panel while no block is selected. "Validated records only" lives in the
 * design (`root.props.validatedOnly`, read by designValidatedOnly), so that
 * every report printed from it follows the design. No default props: Puck
 * would write them into designs that never set them.
 */
export const validatedOnlyRoot = (
  formatMessage: IntlShape['formatMessage'],
): Config['root'] =>
  ({
    label: formatMessage({
      id: 'reportDesign.settings',
      defaultMessage: 'Einstellungen des Designs',
    }),
    fields: {
      validatedOnly: {
        type: 'checkbox',
        label: formatMessage({
          id: 'reportDesign.validatedOnly',
          defaultMessage: 'Nur validierte Datensätze',
        }),
      },
    },
  }) as Config['root']
