// Environment credentials (including desktop bootstrap) never establish an app account.
export function activeAppSession(auth: {
  readonly isLoaded: boolean;
  readonly isSignedIn: boolean | undefined;
  readonly userId: string | null | undefined;
  readonly sessionId: string | null | undefined;
}): string | null {
  return auth.isLoaded && auth.isSignedIn && auth.userId?.trim() && auth.sessionId?.trim()
    ? auth.sessionId
    : null;
}
