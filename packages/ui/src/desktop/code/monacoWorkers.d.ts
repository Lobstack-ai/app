/** The address of one of Monaco's workers (vite.config.ts says which file it is). */
declare module 'monaco-worker/*' {
  const address: string;
  export default address;
}
