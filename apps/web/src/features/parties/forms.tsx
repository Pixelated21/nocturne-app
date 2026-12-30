import { Button } from "@nocturne/ui/components/button";
import { Field, SelectField } from "@nocturne/ui/components/field";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { NetworkNotice } from "./network-notice";
import { createPartyMutation, joinPartyMutation } from "./queries";

export const Refusal = ({ error }: { error: Error | null }) =>
	error ? (
		<p role="alert" className="text-sm font-semibold text-destructive">
			{error.message}
		</p>
	) : null;

export const sizes = [2, 3, 4, 5, 6];

export function useOpenParty() {
	const navigate = useNavigate();
	return ({ id }: { id: string }) => void navigate({ to: "/party/$id", params: { id } });
}

export function JoinForm() {
	const join = useMutation(joinPartyMutation(useQueryClient()));
	const open = useOpenParty();
	return (
		<form
			className="space-y-3 rounded-md bg-card p-5"
			onSubmit={(event) => {
				event.preventDefault();
				const code = String(new FormData(event.currentTarget).get("code")).trim();
				if (code) join.mutate({ code }, { onSuccess: open });
			}}
		>
			<h2 className="text-xl">Join with a code</h2>
			<Field id="code" name="code" label="Join code" autoCapitalize="characters" autoComplete="off" maxLength={32} required />
			<Refusal error={join.error} />
			<NetworkNotice />
			<Button type="submit" variant="secondary" disabled={join.isPending}>
				Join
			</Button>
		</form>
	);
}

export function CreateForm() {
	const create = useMutation(createPartyMutation(useQueryClient()));
	const open = useOpenParty();
	return (
		<form
			className="space-y-3 rounded-md bg-card p-5"
			onSubmit={(event) => {
				event.preventDefault();
				const form = new FormData(event.currentTarget);
				create.mutate(
					{
						name: String(form.get("name")),
						visibility: form.get("private") ? "private" : "public",
						maxSize: Number(form.get("size")),
					},
					{ onSuccess: open },
				);
			}}
		>
			<h2 className="text-xl">Start a party</h2>
			<Field id="pname" name="name" label="Name" maxLength={60} autoComplete="off" required />
			<SelectField id="size" name="size" label="Seats, you included" defaultValue="6">
				{sizes.map((size) => (
					<option key={size} value={size}>
						{size}
					</option>
				))}
			</SelectField>
			<label className="flex min-h-11 items-center gap-3 text-sm">
				<input type="checkbox" name="private" className="size-6 accent-pink" />
				Private, join by code
			</label>
			<Refusal error={create.error} />
			<NetworkNotice />
			<Button type="submit" disabled={create.isPending}>
				Create party
			</Button>
		</form>
	);
}
