/**
 * The window's stylesheet is imported for what it does, not what it says
 * (main.tsx). A script file, not a module: a wildcard declaration is ambient
 * only outside one.
 */
declare module '*.css'
