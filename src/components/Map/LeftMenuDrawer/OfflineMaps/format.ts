// How the download view and the list say sizes, times and ages.
import type { IntlShape } from 'react-intl'

export const formatBytes = (intl: IntlShape, bytes: number) => {
  const gb = bytes / 1e9
  if (gb >= 1)
    return `${intl.formatNumber(gb, { maximumFractionDigits: 2 })} GB`
  return `${intl.formatNumber(Math.round(bytes / 1e6))} MB`
}

export const formatCount = (intl: IntlShape, count: number) =>
  intl.formatNumber(count)

export const formatDuration = (intl: IntlShape, seconds: number) => {
  if (seconds < 90) {
    return intl.formatMessage(
      { id: 'offlineMapsSeconds', defaultMessage: '{seconds} Sekunden' },
      { seconds: Math.max(1, Math.round(seconds)) },
    )
  }
  const minutes = seconds / 60
  if (minutes < 90) {
    return intl.formatMessage(
      { id: 'offlineMapsMinutes', defaultMessage: '{minutes} Minuten' },
      { minutes: Math.round(minutes) },
    )
  }
  const hours = minutes / 60
  if (hours < 48) {
    return intl.formatMessage(
      { id: 'offlineMapsHours', defaultMessage: '{hours} Stunden' },
      { hours: intl.formatNumber(hours, { maximumFractionDigits: 1 }) },
    )
  }
  return intl.formatMessage(
    { id: 'offlineMapsDays', defaultMessage: '{days} Tagen' },
    { days: Math.round(hours / 24) },
  )
}

const DAY_MS = 86_400_000

// how long ago a moment was, in days
export const formatAge = (intl: IntlShape, at: number, now: number) => {
  const days = Math.max(0, Math.floor((now - at) / DAY_MS))
  if (days === 0) {
    return intl.formatMessage({
      id: 'offlineMapsToday',
      defaultMessage: 'heute',
    })
  }
  if (days === 1) {
    return intl.formatMessage({
      id: 'offlineMapsYesterday',
      defaultMessage: 'gestern',
    })
  }
  return intl.formatMessage(
    { id: 'offlineMapsDaysAgo', defaultMessage: 'vor {days} Tagen' },
    { days: intl.formatNumber(days) },
  )
}
