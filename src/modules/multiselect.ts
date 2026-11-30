// Shared with the auth server: the logic lives in rowFilterSql.mjs.
export type ListCode = import('./rowFilterSql.mjs').ListCode
export type MatchMode = import('./rowFilterSql.mjs').MatchMode
export { isCodeArray, selectionFilter } from './rowFilterSql.mjs'
