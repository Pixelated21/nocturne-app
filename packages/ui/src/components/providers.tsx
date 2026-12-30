import { buttonVariants } from "@nocturne/ui/components/button";

export type Provider = { kind: "Stream" | "Rent" | "Buy"; name: string };

/** Provider names with the required JustWatch credit beside them. Links go to the TMDB watch page. */
export function ProviderPanel({ region, providers, href }: { region: string; providers: Provider[]; href: string | null }) {
  return (
    <section aria-labelledby="where" className="rounded-md bg-card p-5">
      <h2 id="where" className="text-xl">
        Where to watch
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">Region: {region}</p>
      {providers.length ? (
        <>
          <dl className="my-4 space-y-2 text-sm">
            {providers.map((p) => (
              <div key={p.kind + p.name} className="flex justify-between gap-4 border-b border-line pb-2">
                <dt className="text-muted-foreground">{p.kind}</dt>
                <dd className="font-bold">{p.name}</dd>
              </div>
            ))}
          </dl>
          {href ? (
            <a href={href} rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
              See options on TMDB
            </a>
          ) : null}
        </>
      ) : (
        <p className="my-4 text-sm">No providers listed for this region.</p>
      )}
      <p className="mt-3 text-xs text-muted-foreground">Streaming data by JustWatch</p>
    </section>
  );
}
