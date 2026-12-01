import WMSCapabilities from 'wms-capabilities'

import { httpGet } from './httpGet.ts'
import { xmlToJson } from './xmlToJson.ts'
import { setShortTermOnlineFromFetchError } from './setShortTermOnlineFromFetchError.ts'
import { addNotificationAtom, store } from '../store.ts'

export const getCapabilities = async ({
  url,
  service = 'WFS',
  version,
  quiet = false,
}: {
  url: string
  service?: string
  // asked for explicitly, where a server defaults to another one
  version?: string
  // a second request of its own: its failure is not reported, and it does not
  // count as the network being down
  quiet?: boolean
}): Promise<object | undefined> => {
  // Example url to get: https://wms.zh.ch/FnsSVOZHWMS?service=WMS&request=GetCapabilities
  let res
  try {
    res = await httpGet<string>(
      `${url}?service=${service}&request=GetCapabilities${version ? `&VERSION=${version}` : ''}`,
    )
  } catch (error) {
    if (quiet) throw error
    // the request failed on the network level, i.e. net::ERR_NAME_NOT_RESOLVED or being offline
    setShortTermOnlineFromFetchError(error)
    store.set(addNotificationAtom, {
      title: `Error loading capabilities for ${url}`,
      body: (error as Error).message,
      intent: 'error',
      paused: true,
    })
    throw error
  }

  if (!res.ok) {
    // the server responded with a status code that falls out of the range of 2xx
    const error = new Error(`${res.status} ${res.statusText}`)
    if (quiet) throw error
    console.error(
      `request error with status ${res.status} ${res.statusText}:`,
      res.data,
    )
    store.set(addNotificationAtom, {
      title: `Error loading capabilities for ${url}`,
      body: error.message,
      intent: 'error',
      paused: true,
    })
    throw error
  }

  if (!res.data) {
    if (quiet) return undefined
    store.set(addNotificationAtom, {
      title: `Error loading capabilities for ${url}`,
      body: 'No data returned from server',
      intent: 'error',
    })
    return undefined
  }

  if (service === 'WMS')
    return new (
      WMSCapabilities as unknown as new () => WMSCapabilities
    )().parse(res.data)

  // is WFS
  // could WMSCapabilities be used for WFS?: new WMSCapabilities(xmlString).toJSON();
  // see: https://github.com/w8r/wms-capabilities
  const parser = new window.DOMParser()
  return xmlToJson(parser.parseFromString(res.data, 'text/html'))
}

export default getCapabilities
