import DocViewer, {
  CSVRenderer,
  HTMLRenderer,
  MSDocRenderer,
  VideoRenderer,
} from '@jdominguezg89/react-doc-viewer'
import type { DocViewerProps } from '@jdominguezg89/react-doc-viewer'

import { audioRenderer, markdownRenderer, textRenderer } from './renderers.tsx'

// the list is the whole list: the library adds none of its own renderers to
// it, so every built-in one the preview needs is named here. Office files
// go through Microsoft's online viewer: the library puts the file's public
// url into an iframe of view.officeapps.live.com, and Microsoft fetches the
// file — so an Office file previews online only. config.msdoc.enabled set
// to false in index.tsx makes it a download link again
const pluginRenderers = [
  textRenderer,
  markdownRenderer,
  audioRenderer,
  CSVRenderer,
  HTMLRenderer,
  VideoRenderer,
  MSDocRenderer,
]

// wrapper so the custom renderers (and with them react-markdown) stay in
// the lazy chunk index.tsx loads on demand instead of the main bundle
const ViewerWithPlugins = (props: DocViewerProps) => (
  <DocViewer
    pluginRenderers={pluginRenderers}
    {...props}
  />
)

export default ViewerWithPlugins
