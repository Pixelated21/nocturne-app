import { createFileRoute } from "@tanstack/react-router";

import { Page } from "@/components/pages";

export const Route = createFileRoute("/privacy")({ component: Privacy });

const sections: [string, string][] = [
	["What is stored", "Your name, email address and a hash of your password. Your handle, what you watch, genres and region. For each signed-in session: its IP address and browser name."],
	["Your email", "It is not verified, never shown to other people and never used to send mail. There is no password recovery."],
	["Limits on repeated attempts", "Attempt counts are kept for a short time against an IP address or email address, to slow down password guessing."],
	["Cookies", "One sign-in cookie. No advertising or analytics cookies."],
	["Watch parties", "A party's name, members, chat messages, invitations and removals are stored. It ends after 12 hours at the latest and is deleted 7 days after it ends. Browsers in a party connect directly, so other members can learn your IP address. To find that route, your browser also asks Cloudflare's STUN server, which sees your IP address. The shared screen goes from the host to each guest and is never sent to or recorded by Nocturne. Your microphone is used only after you turn voice on. Voice goes directly between members' browsers and is never sent to or recorded by Nocturne."],
	["Deleting your account", "Delete it from your profile, with your password. Your account, sessions, library, reviews, lists, friendships, blocks, notifications, imports and the parties you host are removed at once. Chat messages you sent in other people's parties, and lines saying you joined or left, stay until that party is deleted; the messages carry no author."],
];

function Privacy() {
	return (
		<Page>
			<h1 className="mb-5 text-3xl md:text-5xl">Privacy</h1>
			<div className="max-w-2xl space-y-6 text-sm">
				{sections.map(([heading, text]) => (
					<section key={heading} aria-label={heading}>
						<h2 className="mb-2 text-xl">{heading}</h2>
						<p>{text}</p>
					</section>
				))}
			</div>
		</Page>
	);
}
