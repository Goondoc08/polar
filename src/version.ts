/** The number of the GitHub release this copy was built for. Only the publish workflow sets it. */
export function appVersion(): string {
  return import.meta.env.VITE_APP_VERSION || 'local build';
}
