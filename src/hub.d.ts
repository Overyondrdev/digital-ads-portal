// Types for ./hub.js (the Yondr home's hub API).
export const HUB_PREFIX: string;
type Who = { email: string; role: string };
type Visible = (who: any, alias?: string) => string;
export function sameAsVisibleAds(who: Who, alias?: string): string;
export function hubSummary(env: any, who: Who, visible?: Visible): Promise<any>;
export function hubSearch(env: any, who: Who, q: string, visible?: Visible): Promise<any>;
export function hubFetch(request: Request, env: any, identify: (r: Request) => Promise<Who | null>, visible?: Visible): Promise<Response>;
