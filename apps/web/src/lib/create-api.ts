import { treaty } from "@elysiajs/eden";

type Target = Parameters<typeof treaty>[0];
type Config = Parameters<typeof treaty>[1];

/** Every Treaty client goes through here: dates stay strings, never `Date` objects. */
export const createApi = <App extends Exclude<Target, string>>(
	domain: string | App,
	config?: Config,
) => treaty<App>(domain as string, { ...config, parseDate: false });
