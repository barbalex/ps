import type { ReactNode } from 'react'

import styles from './SectionDescription.module.css'

// the text right under a title, a Section's or a form header's: it attaches
// to the title with a negative margin. Below anything else it slides under
// what stands there — a hint below a control goes into that control's hint
type Props = {
  children: ReactNode
}

export const SectionDescription = ({ children }: Props) => (
  <p className={styles.description}>{children}</p>
)
