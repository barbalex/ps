// shared between the preview's isReactDocViewable allowlist (index.tsx) and
// the custom renderers' fileTypes (renderers.tsx) — both must list a
// mimetype for it to preview using the uploaded file's recorded type

export const markdownMimetypes = [
  'text/markdown',
  'text/x-markdown',
] as const

export const audioMimetypes = [
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/flac',
  'audio/webm',
] as const

// Office documents, which the viewer does not render itself: it hands their
// url to Microsoft's online service (MSDocRenderer in Viewer.tsx). The
// allowlist names them, and the note above their preview is shown for them
export const officeMimetypes = [
  'application/vnd.oasis.opendocument.text',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const
