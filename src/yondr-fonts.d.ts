// Types for ./yondr-fonts.js (copied from overyondr-website-v1/scripts/shared/fonts.js).
export const YONDR_FONT_FILES: readonly string[];
export function isYondrFont(pathname: string): boolean;
export function serveFont(request: Request, env: object, opts?: { signedIn?: boolean; binding?: string }): Promise<Response | null>;
