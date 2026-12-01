import { useEffect, useRef } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as UC from '@uploadcare/file-uploader'
UC.defineComponents(UC)
import { useSearch } from '@tanstack/react-router'

import { createPostgrestClient } from '../../modules/createPostgrestClient.ts'
import { UploaderContext } from '../../UploaderContext.ts'

import { Main } from './Main.tsx'
import { Breadcrumbs } from './Breadcrumbs/index.tsx'
import { Notifications } from '../Notifications/index.tsx'
import { BackgroundTasks } from '../BackgroundTasks/index.tsx'
import { Header } from './Header/index.tsx'
import { EmailVerificationBanner } from '../EmailVerificationBanner.tsx'
import { PasskeyPrompt } from '../PasskeyPrompt.tsx'
import { SocialLinkResult } from './SocialLinkResult.tsx'
import { InstallPrompt } from '../InstallPrompt.tsx'
import { TableLayersProvider } from '../TableLayersProvider.tsx'
import { OwnVectorLayerPropertiesProvider } from '../Map/OwnVectorLayerPropertiesProvider.tsx'
import { NavDataProvider } from '../NavDataProvider.tsx'
import { ObservationAssignChooser } from '../ObservationAssignChooser/index.tsx'
import { ChooseAccountForProject } from '../ChooseAccountForProject/index.tsx'
import { ConfirmDeleteAccount } from '../ConfirmDeleteAccount/index.tsx'
import { IsDesktopViewSetter } from '../shared/IsDesktopViewSetter.tsx'
import { usePaneVisibility } from './usePaneVisibility.ts'
import { ApiDetector } from '../ApiDetector.tsx'
import { AppAdminDetector } from '../AppAdminDetector.tsx'
import { TreeOpenNodesSetter } from '../TreeOpenNodesSetter.tsx'
import { OperationsObserver } from '../OperationsObserver.tsx'
import { AutoFetchCapabilities } from '../AutoFetchCapabilities.tsx'
import { OfflineFilesManager } from '../OfflineFilesManager.tsx'
import { MapConnectivityTracker } from '../MapConnectivityTracker.tsx'
import { OfflineMapsManager } from '../OfflineMapsManager.tsx'

const tanstackQueryClient = new QueryClient()

// JSX typings for the Uploadcare web components (defined via UC.defineComponents above)
// declaration merging is only possible with namespace syntax
declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'uc-config': DetailedHTMLProps<
        HTMLAttributes<HTMLElement>,
        HTMLElement
      > & {
        'ctx-name'?: string
        'locale-name'?: string
        pubkey?: string
        maxLocalFileSizeBytes?: string
        multiple?: string
        sourceList?: string
        useCloudImageEditor?: string
      }
      'uc-upload-ctx-provider': DetailedHTMLProps<
        HTMLAttributes<HTMLElement>,
        HTMLElement
      > & {
        'ctx-name'?: string
      }
      'uc-file-uploader-regular': DetailedHTMLProps<
        HTMLAttributes<HTMLElement>,
        HTMLElement
      > & {
        'ctx-name'?: string
        'css-src'?: string
      }
      'uc-data-input': DetailedHTMLProps<
        HTMLAttributes<HTMLElement>,
        HTMLElement
      > & {
        'ctx-name'?: string
      }
    }
  }
}

// memoizing this component creates error
export const LayoutProtected = () => {
  // useRef, not createRef: createRef builds a NEW ref object every render,
  // so consumers of UploaderContext re-rendered on every layout change and
  // the web component's ref binding churned. useRef keeps one stable object.
  const uploaderRef = useRef<HTMLElement | null>(null)
  // breadcrumbs only make sense with the nav tree or data pane on screen;
  // with the map alone (maximized or as the single pane, e.g. on mobile)
  // they are hidden
  const { treeVisible, dataVisible } = usePaneVisibility()

  useEffect(() => {
    createPostgrestClient()
  }, [])

  // onlyForm is a query parameter that allows the user to view a form without the rest of the app
  // used for popups inside the map
  const { onlyForm } = useSearch({ strict: false })

  // Breadcrumbs are not protected because:
  // - they are not (very) sensitive
  // - ui remains more consistent when logging in
  return (
    <QueryClientProvider client={tanstackQueryClient}>
      {/* shared nav-data rollups: one live query per table for all tree
          nodes and breadcrumbs instead of one count battery per node */}
      <NavDataProvider>
        {/* the context carries the ref object itself; UploaderContext is typed as the element */}
        <UploaderContext.Provider value={uploaderRef as unknown as HTMLElement}>
          <uc-config
            ctx-name="uploadcare-uploader"
            pubkey="db67c21b6d9964e195b8"
            maxLocalFileSizeBytes="100000000"
            multiple="false"
            sourceList="local, camera, dropbox, gdrive, gphotos"
            useCloudImageEditor="true"
          ></uc-config>
          <uc-upload-ctx-provider
            id="uploaderctx"
            ctx-name="uploadcare-uploader"
            ref={uploaderRef}
          ></uc-upload-ctx-provider>
          {onlyForm !== true && (
            <>
              <Header />
              <EmailVerificationBanner />
              <PasskeyPrompt />
              <SocialLinkResult />
              <InstallPrompt />
              {(treeVisible || dataVisible) && <Breadcrumbs />}
              <Notifications />
            </>
          )}
          <TableLayersProvider />
          <OwnVectorLayerPropertiesProvider />
          <ObservationAssignChooser />
          <ChooseAccountForProject />
          <ConfirmDeleteAccount />
          <IsDesktopViewSetter />
          <ApiDetector />
          <MapConnectivityTracker />
          <OfflineMapsManager />
          <AppAdminDetector />
          <AutoFetchCapabilities />
          <OperationsObserver />
          <OfflineFilesManager />
          <Main />
          {/* TreeOpenNodesSetter must come after Main: jotai's useAtomValueRaw
            subscribes in an effect and misses store writes that happen between
            a component's first render and its subscribe. If this component's
            effect (which adds the url path to treeOpenNodesAtom) ran before
            the tree inside Main subscribed, the tree would never learn the
            nodes were opened and render collapsed */}
          <TreeOpenNodesSetter />
          <BackgroundTasks />
        </UploaderContext.Provider>
      </NavDataProvider>
    </QueryClientProvider>
  )
}
