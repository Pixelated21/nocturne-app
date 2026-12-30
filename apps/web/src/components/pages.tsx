import { Button, buttonVariants } from "@nocturne/ui/components/button";
import { StateBlock } from "@nocturne/ui/components/states";
import { type ErrorComponentProps, Link, useRouter } from "@tanstack/react-router";

/** Every page without its own layout shares the header's left edge. */
export const Page = ({ children }: { children: React.ReactNode }) => (
	<div className="w-full px-4 pt-6 md:px-12 md:pt-10">{children}</div>
);

const home = (
	<Link to="/" className={buttonVariants({ variant: "secondary" })}>
		Go to the home page
	</Link>
);

export function NotFoundPage() {
	return (
		<Page>
			<StateBlock heading="h1" kind="info" label="404" title="This page does not exist" actions={home}>
				The link may be old or mistyped.
			</StateBlock>
		</Page>
	);
}

export function ErrorPage({ reset }: ErrorComponentProps) {
	const router = useRouter();
	return (
		<Page>
			<StateBlock
				heading="h1"
				kind="error"
				label="Error"
				title="Something went wrong"
				actions={
					<>
						<Button
							onClick={() => {
								reset();
								void router.invalidate();
							}}
						>
							Try again
						</Button>
						{home}
					</>
				}
			>
				This page did not load. Anything you saved before this is kept.
			</StateBlock>
		</Page>
	);
}
