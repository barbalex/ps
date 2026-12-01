import { ActiveLayers } from './Actives/index.tsx'
import { WmsLayers } from './WMS/index.tsx'
import { TileLayers } from './Tile/index.tsx'
import { VectorLayers } from './Vector/index.tsx'
import { OwnLayers } from './Own/index.tsx'
import { BackgroundLayers } from './Background/index.tsx'
import { OfflineMapsSection } from './OfflineMapsSection.tsx'
import './index.css'

export const Layers = () => {
  return (
    <>
      <ActiveLayers />
      <WmsLayers />
      <TileLayers />
      <VectorLayers />
      <OwnLayers />
      <BackgroundLayers />
      <OfflineMapsSection />
    </>
  )
}
