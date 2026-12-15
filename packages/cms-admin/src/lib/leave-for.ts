/**
 * Sends the browser to another site's page, such as a service's sign-in, and leaves the editor.
 * Its own module, so tests can see where it would have gone.
 */
export function leaveFor(url: string): void {
  window.location.assign(url);
}
